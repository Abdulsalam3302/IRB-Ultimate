#!/usr/bin/env python3
"""Synthetic host inventory tests. No real CLI, sockets or host inventory."""

import contextlib
import importlib.util
import io
from pathlib import Path
import stat
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("inventory", Path(__file__).with_name("host-preflight.py"))
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


class HostTest(unittest.TestCase):
    def setUp(self):
        self.files = {
            "/proc/meminfo": "MemTotal:   25165824 kB\nMemAvailable:  20971520 kB\n",
            "/proc/net/tcp": "sl local_address rem_address st\n",
            "/proc/net/tcp6": "sl local_address remote_address st\n",
        }
        self.disk = SimpleNamespace(total=300_000_000_000, free=200_000_000_000)
        self.socket = SimpleNamespace(st_mode=stat.S_IFSOCK | 0o660)
        self.answers = {
            "docker --version": b"Docker version",
            "docker buildx version": b"buildx",
            "docker compose version --short": b"v2.32.1",
            "docker compose up --help": b"--wait-timeout int\n --wait ",
            "docker compose config --help": b"--format string",
            "restic backup --help": b"--stdin-from-command --json",
            "restic dump --help": b"Usage dump",
        }

        def mock(obj, name, **kwargs):
            p = patch.object(obj, name, **kwargs)
            self.addCleanup(p.stop)
            return p.start()

        mock(host.platform, "system", return_value="Linux")
        mock(host.platform, "machine", return_value="x86_64")
        mock(host.os, "sched_getaffinity", create=True, return_value=range(8))
        mock(host.os, "access", return_value=True)
        mock(host.shutil, "disk_usage", return_value=self.disk)
        mock(host.shutil, "which", return_value="found")
        mock(Path, "stat", return_value=self.socket)
        mock(Path, "is_dir", return_value=True)
        mock(Path, "exists", return_value=True)
        mock(Path, "read_text", new=lambda path, **kw: self.files[str(path)])
        self.run_cli = mock(host.subprocess, "run", side_effect=self.cli)

    def cli(self, command, **kwargs):
        key = " ".join(command)
        self.assertIn(key, self.answers)
        self.assertEqual(kwargs["cwd"], "/")
        self.assertEqual(kwargs["env"], host.PROBE_ENV)
        self.assertTrue(kwargs["env"]["DOCKER_HOST"].startswith("unix:///proc/self/"))
        self.assertNotIn("RESTIC_PASSWORD", kwargs["env"])
        self.assertNotIn("DATABASE_URL", kwargs["env"])
        return SimpleNamespace(returncode=0, stdout=self.answers[key])

    def check(self, *args, code=0):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(host.main(args), code)
        self.assertNotIn("FAKE_SECRET", out.getvalue())
        return out.getvalue()

    def test_no_override_or_secret_inheritance(self):
        with patch.dict(host.os.environ, DOCKER_HOST="ssh://FAKE_SECRET",
                        DATABASE_URL="FAKE_SECRET", RESTIC_PASSWORD="FAKE_SECRET"):
            self.assertIn("0 blockers and 0 warnings", self.check())
        self.assertEqual(self.run_cli.call_count, len(self.answers))

    def test_ipv4_ipv6_and_pilot(self):
        self.files["/proc/net/tcp"] += "0: 00000000:0050 00000000:0000 0A\n"
        self.files["/proc/net/tcp6"] += "0: 00000000000000000000000000000000:01BB 0:0 0A\n"
        self.files["/proc/net/tcp"] += "1: 0100007F:46A0 0100007F:0050 01\n"
        self.assertIn("2 blockers", self.check(code=1))
        self.assertIn("0 blockers", self.check("--pilot"))
        self.files["/proc/net/tcp6"] += "1: 0:480B 0:0 0A\n"
        self.assertIn("TCP 18443 has a listener", self.check("--pilot", code=1))

    def test_incomplete_inventory(self):
        self.files["/proc/net/tcp"] = "FAKE_SECRET"
        self.files["/proc/meminfo"] = ""
        self.socket.st_mode |= stat.S_IWOTH
        self.assertIn("4 blockers", self.check("--data-path", "FAKE_SECRET", code=1))

    def test_advisory_capacity_and_pilot(self):
        self.files["/proc/meminfo"] = "MemTotal: 4194304 kB\nMemAvailable: 1048576 kB\n"
        self.disk.free = 19_000_000_000
        self.answers["restic backup --help"] = b"FAKE_SECRET --json"
        self.assertIn("1 blocker and 2 warnings", self.check(code=1))
        self.assertIn("0 blockers and 3 warnings", self.check("--pilot"))

    def test_compose_wait_timeout_alone_insufficient(self):
        self.answers["docker compose up --help"] = b"--wait-timeout int FAKE_SECRET"
        self.assertIn("docker compose up --help", self.check(code=1))

    def test_unavailable_tools_no_cli_output(self):
        self.run_cli.side_effect = FileNotFoundError("FAKE_SECRET")
        self.assertIn("Install restic", self.check(code=1))

    def test_nonlinux_stops_before_cli(self):
        host.platform.system.return_value = "Darwin"
        self.assertIn("Linux VPS", self.check(code=1))
        self.run_cli.assert_not_called()


if __name__ == "__main__":
    unittest.main()
