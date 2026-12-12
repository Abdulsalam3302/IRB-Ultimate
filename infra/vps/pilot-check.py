#!/usr/bin/env python3
"""Offline pilot guard tests. Only Docker Compose's config command is executed."""

import contextlib
import copy
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("irb_pilot", Path(__file__).with_name("pilot.py"))
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)


class PilotChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name).resolve()
        cls.private = cls.root / "isolated test"
        with contextlib.redirect_stdout(io.StringIO()):
            pilot.initialize(cls.private)
        cls.project, cls.marker, cls.env = pilot.settings(cls.private)
        envfile = cls.root / "pilot.env"
        envfile.write_text("".join(f"{k}='{v}'\n" for k, v in cls.env.items()))
        override = cls.root / "pilot.json"
        override.write_text(json.dumps(pilot.overlay(cls.marker)))
        # Run Compose's renderer without contacting any Docker engine.
        with patch.dict(os.environ, {"COMPOSE_PROFILES": "standby", "DATABASE_URL": "mysql://remote",
                                     "BIND_IP": "0.0.0.0", "DOCKER_HOST": "ssh://prod",
                                     "MAIL_PROVIDER": "resend", "AI_ENABLED": "1"}):
            cls.config = json.loads(pilot.run("docker", "compose", "-p", cls.project, "--env-file",
                                             str(envfile), "-f", str(pilot.HERE / "compose.yaml"),
                                             "-f", str(override), "config", "--format", "json"))

    def test_ignores_external_state(self):
        pilot.validate(self.config, self.project, self.marker)
        self.assertEqual(set(pilot.CLEAN), {"HOME", "PATH"})
        self.assertRegex(self.project, r"^irb-pilot-[a-f0-9]{16}$")
        self.assertEqual(self.env["DATABASE_URL"], "")
        self.assertEqual(self.env["SUPABASE_URL"], "https://storage.invalid")
        self.assertEqual(self.env["LLM_API_KEY"], "")
        self.assertEqual(self.env["RESEND_API_KEY"], "")

    def test_unsafe_bindings_fail_closed(self):
        changes = [
            ("app", "DATABASE_URL", "mysql://foreign:3306/irb_pilot_test"),
            ("app", "SUPABASE_URL", "https://production.invalid"),
            ("app", "AI_ENABLED", "1"),
            ("app", "MAIL_PROVIDER", "resend"),
            ("app", "IRB_ISSUANCE_ENABLED", "true"),
            ("caddy", "SITE_TLS", "force_automate"),
        ]
        for service, key, value in changes:
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                cfg = copy.deepcopy(self.config)
                cfg["services"][service]["environment"][key] = value
                pilot.validate(cfg, self.project, self.marker)
        cfg = copy.deepcopy(self.config)
        cfg["services"]["caddy"]["ports"][0]["host_ip"] = "0.0.0.0"
        with self.assertRaises(RuntimeError):
            pilot.validate(cfg, self.project, self.marker)

    def test_refuses_existing_or_shared_state(self):
        with self.assertRaises(FileExistsError):
            pilot.initialize(self.private)
        with self.assertRaises(RuntimeError):
            pilot.directory("relative")
        with self.assertRaises(RuntimeError):
            pilot.directory(str(pilot.REPO / "local-pilot"))
        alias = self.root / "alias"
        alias.symlink_to(self.private)
        with self.assertRaises(RuntimeError):
            pilot.directory(str(alias))
        self.private.chmod(0o755)
        try:
            with self.assertRaises(RuntimeError):
                pilot.settings(self.private)
        finally:
            self.private.chmod(0o700)

    def test_rejects_docker_overrides_and_foreign_project(self):
        with patch.object(pilot, "run", return_value="ssh://remote"):
            with self.assertRaises(RuntimeError):
                pilot.local_docker()
        with patch.object(pilot, "run", side_effect=["foreign", ""]):
            with self.assertRaises(RuntimeError):
                pilot.resources(["docker"], self.project, self.marker, "down")

    def test_smoke_requires_validated_tls_and_private_paths(self):
        def fake(*cmd, **_kwargs):
            if cmd[0] == "compose":
                self.assertIn("/data/caddy/pki/authorities/local/root.crt", cmd)
                return "-----BEGIN CERTIFICATE-----\n"
            self.assertEqual(cmd[:4], ("curl", "-q", "--noproxy", "*"))
            self.assertEqual(cmd[cmd.index("--connect-to") + 1], "irb-stage.test:443:127.0.0.1:18443")
            self.assertIn("--cacert", cmd)
            self.assertNotIn("--insecure", cmd)
            route = cmd[-1].removeprefix("https://irb-stage.test")
            data = {
                "/api/health": {"ok": True, "host": "vps", "version": "expected"},
                "/api/ready": {"ok": True},
                "/api/uploads/ready": {"ready": False},
            }
            headers = ("Content-Security-Policy: default-src 'self'\nX-Content-Type-Options: nosniff\n"
                       "Cache-Control: private, no-store\nX-Robots-Tag: noindex\nContent-Type: text/html\n")
            Path(cmd[cmd.index("--dump-header") + 1]).write_text(headers)
            body = json.dumps(data[route]) if route in data else '<div id="root"></div>'
            Path(cmd[cmd.index("--output") + 1]).write_text(body)
            return {"/api/uploads/ready": "503", "/uploads/123/test.txt": "404"}.get(route, "200")

        with patch.object(pilot, "run", side_effect=fake), contextlib.redirect_stdout(io.StringIO()):
            pilot.smoke(["compose"], self.root, "expected")
            with self.assertRaises(RuntimeError):
                pilot.smoke(["compose"], self.root, "unrelated")


if __name__ == "__main__":
    unittest.main()
