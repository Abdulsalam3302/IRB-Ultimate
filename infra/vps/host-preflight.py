#!/usr/bin/env python3
"""Read-only inventory for a fresh Linux VPS with the bundled MariaDB."""

import argparse
import os
from pathlib import Path
import platform
import shutil
import stat
import subprocess
import sys


# No inherited host, plugins under the user's home, provider keys or repository.
# CLI help/version probes have no usable Docker endpoint, even if a plugin tries.
PROBE_ENV = {
    "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "HOME": "/proc/self/irb-no-home",
    "LC_ALL": "C",
    "DOCKER_HOST": "unix:///proc/self/irb-no-engine.sock",
}
SOCKET = Path("/var/run/docker.sock")
GIB = 1024**3


def supports(command, *flags):
    try:
        result = subprocess.run(command.split(), cwd="/", env=PROBE_ENV, timeout=8,
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return (result.returncode == 0 and bool(result.stdout.strip())
            and all(flag.encode() in result.stdout.split() for flag in flags))


def listeners():
    """Read the current network namespace only. Never open or bind a port."""
    ports = set()
    for table in ("tcp", "tcp6"):
        try:
            lines = Path("/proc/net", table).read_text(encoding="ascii").splitlines()
        except FileNotFoundError:
            if table == "tcp6" and not Path("/proc/net/if_inet6").exists():
                continue
            raise
        if not lines or "local_address" not in lines[0]:
            raise ValueError()
        for line in lines[1:]:
            fields = line.split()
            if len(fields) < 4:
                raise ValueError()
            if fields[3] == "0A":
                ports.add(int(fields[1].split(":")[-1], 16))
    return ports


def capacity(report, data_path):
    try:
        cpus = len(os.sched_getaffinity(0))
    except (AttributeError, OSError):
        cpus = os.cpu_count() or 0
    report("PASS" if cpus >= 8 else "WARN", f"{cpus} CPUs visible. Plan for 8 vCPUs.")
    try:
        fields = {line.split(":")[0]: int(line.split()[1]) * 1024
                  for line in Path("/proc/meminfo").read_text(encoding="ascii").splitlines()
                  if line.startswith(("MemAvailable:", "MemTotal:"))}
        total, available = fields["MemTotal"], fields["MemAvailable"]
        # The kernel reserves some physical memory. Size guidance is advisory.
        report("PASS" if total >= 23 * 10**9 and available >= 12 * GIB else "WARN",
               f"{total/GIB:.1f} GiB RAM, {available/GIB:.1f} GiB available. Plan for 24 GB "
               "and reserve at least 2 GiB for the default restore drill.")
    except (OSError, ValueError, IndexError, KeyError):
        report("BLOCK", "Cannot measure memory. Check access to /proc/meminfo.")
    try:
        if data_path is None:
            data_path = Path("/var/lib/docker")
            if not data_path.exists():
                data_path = Path("/")
                report("WARN", "Using the root filesystem. Supply --data-path for a separate Docker mount.")
        if not data_path.is_absolute() or not data_path.is_dir():
            raise ValueError()
        usage = shutil.disk_usage(data_path)
        level = "PASS" if usage.total >= 285 * 10**9 and usage.free >= usage.total * 0.2 else "WARN"
        report("BLOCK" if not usage.free else level,
               f"{usage.total/1e9:.1f} GB disk, {usage.free/1e9:.1f} GB free. Plan for 300 GB "
               "and monitor free space before builds and imports.")
    except (OSError, ValueError):
        report("BLOCK", "Use --data-path with an existing absolute Docker data directory.")


def inspect_host(report, pilot, data_path):
    if platform.system() != "Linux":
        report("BLOCK", "Run on the Linux VPS itself before starting the stack.")
        return
    if sys.version_info < (3, 10):
        report("BLOCK", "Use Python 3.10 or newer.")
    else:
        report("PASS", "Linux and Python 3.10+ detected.")
    if platform.machine() != "x86_64":
        report("WARN", "Verify pinned images and browser dependencies on this architecture.")
    capacity(report, data_path)
    ports = (18080, 18443) if pilot else (80, 443)
    try:
        busy = listeners()
        for port in ports:
            if port in busy:
                report("BLOCK", f"TCP {port} has a listener. Check existing bindings before starting Caddy.")
            else:
                report("PASS", f"No TCP listener observed on port {port}.")
    except (OSError, ValueError):
        report("BLOCK", "Cannot check local TCP listeners. Verify /proc/net/tcp and tcp6 access.")
    try:
        mode = SOCKET.stat().st_mode
        socket_ok = (stat.S_ISSOCK(mode) and not mode & stat.S_IWOTH
                     and os.access(SOCKET, os.R_OK | os.W_OK))
    except OSError:
        socket_ok = False
    if socket_ok:
        report("PASS", "Local Docker socket accessible. Engine response untested.")
    else:
        report("BLOCK", "Check local Docker Engine and restricted access to /var/run/docker.sock. "
               "Do not make the socket world-writable.")
    missing = [name for name in ("git", "curl", "openssl")
               if not shutil.which(name, path=PROBE_ENV["PATH"])]
    if missing:
        report("BLOCK", f"Install {', '.join(missing)} on the system path.")
    else:
        report("PASS", "Git, curl and OpenSSL found.")
    docker_ok = True
    for command, flags in (("docker --version", ()), ("docker buildx version", ()),
                           ("docker compose version --short", ()),
                           ("docker compose up --help", ("--wait", "--wait-timeout")),
                           ("docker compose config --help", ("--format",))):
        if not supports(command, *flags):
            docker_ok = False
            report("BLOCK", f"Install current Docker CLI, Buildx and Compose plugins. Check {command}.")
    if docker_ok:
        report("PASS", "Docker CLI, Buildx and Compose wait and config options detected.")
    recovery = "WARN" if pilot else "BLOCK"
    if not (supports("restic backup --help", "--stdin-from-command", "--json")
            and supports("restic dump --help")):
        report(recovery, "Install restic supporting command input, JSON summaries and dump.")
    else:
        report("PASS", "Restic backup options and dump command detected.")
    if not os.access("/usr/bin/flock", os.X_OK):
        report(recovery, "Install /usr/bin/flock for the recovery timers.")
    if not Path("/run/systemd/system").is_dir():
        report("WARN", "No active systemd detected. Arrange backup and restore scheduling.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", action="store_true",
                        help="Check 18080/18443 instead of 80/443 and make recovery tools advisory.")
    parser.add_argument("--data-path", type=Path, help="Existing local Docker filesystem directory.")
    args = parser.parse_args(argv)
    counts = {"PASS": 0, "BLOCK": 0, "WARN": 0}

    def report(level, message):
        counts[level] += 1
        print(f"[{level}] {message}")

    inspect_host(report, args.pilot, args.data_path)
    print(f"Host inventory found {counts['BLOCK']} blocker{'s' if counts['BLOCK'] != 1 else ''} "
          f"and {counts['WARN']} warning{'s' if counts['WARN'] != 1 else ''}.")
    print("Run the isolated pilot and recovery drill separately. No daemon, network, "
          "provider, backup or live application was tested.")
    return int(counts["BLOCK"] > 0)


if __name__ == "__main__":
    sys.exit(main())
