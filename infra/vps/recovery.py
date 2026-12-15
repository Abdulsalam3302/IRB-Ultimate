"""Encrypted, off-host logical backups and isolated restore drills for bundled MariaDB."""
import datetime as dt
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import subprocess as sp
import sys
import time
from urllib.parse import urlsplit

# Use the same tested engine as compose.yaml. Never pull during a drill.
IMAGE = "mariadb:11.8.9@sha256:e1d5495f445654134f226f55a41ce0da227116f6f27f283101f405c794d841fc"
TABLES = {"__drizzle_migrations", "users", "applications", "application_versions", "file_uploads", "audit_log",
          "email_outbox", "committee_members", "review_assignments", "application_appeals",
          "native_staff_totp", "application_screening_jobs", "account_directory"}
TAG = "irb-mariadb-v1"
FILENAME = "irb.sql"
HEX = re.compile(r"[a-f0-9]{64}")
DOCKER = ["docker"]
APP_CHECK = """
const u = new URL(process.env.DATABASE_URL);
if (u.protocol !== 'mysql:' || u.hostname !== 'db' || (u.port && u.port !== '3306'))
  process.exit(1);
process.stdout.write(u.pathname.slice(1));
"""
# Resolve credentials inside the DB container, never on the command line.
SOURCE = r'''
set -eu
[ "$MARIADB_DATABASE" = "$1" ]
export MYSQL_PWD="$MARIADB_PASSWORD"
command=$2
shift 2
exec "$command" --no-defaults --protocol=socket --user="$MARIADB_USER" "$@" "$MARIADB_DATABASE"
'''
DRILL = r'''
set -eu
# The entrypoint starts a temporary server first. Only import once the
# final PID 1 server is listening through its private Unix socket.
test "$(cat /run/mysqld/mysqld.pid)" = 1
export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"
exec mariadb --no-defaults --protocol=socket --user=root --local-infile=0 --binary-mode irb_validation "$@"
'''
INVENTORY = """SELECT TABLE_NAME, ENGINE FROM information_schema.tables
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME"""


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(cmd, message, *, env=None, discard=False, timeout=180):
    # Never echo command lines, SQL errors, repository locations or environment values.
    try:
        result = sp.run(cmd, stdin=sp.DEVNULL, stdout=sp.DEVNULL if discard else sp.PIPE,
                        stderr=sp.DEVNULL, env=env, timeout=timeout)
    except (OSError, sp.TimeoutExpired):
        raise RuntimeError(message) from None
    require(result.returncode == 0, message)
    return "" if discard else result.stdout.decode().strip()


def valid_repo(repo):
    dest = urlsplit(repo.removeprefix("s3:"))
    host = (dest.hostname or "").strip(".")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        if ip.is_loopback or ip.is_unspecified:
            return False
    return bool(repo.startswith("s3:https://") and host and host != "localhost"
                and not host.endswith(".localhost") and dest.username is None
                and dest.password is None and not dest.query and not dest.fragment
                and re.fullmatch(r"/[a-z0-9][a-z0-9.-]{2,62}/[A-Za-z0-9_-]+", dest.path))


def settings():
    project = os.getenv("IRB_COMPOSE_PROJECT", "irb-vps")
    require(re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", project), "Invalid Compose project.")
    repo = os.getenv("RESTIC_REPOSITORY", "")
    require(valid_repo(repo), "Require a dedicated s3:https://host/bucket/prefix destination.")
    require(not os.getenv("DOCKER_HOST") and not os.getenv("DOCKER_CONTEXT"),
            "Only the default local Docker engine is supported.")
    endpoint = run([*DOCKER, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
                   "Docker endpoint unavailable.")
    require(endpoint.startswith("unix:///"), "Recovery requires a local Unix Docker socket.")
    password = Path(os.environ.get("RESTIC_PASSWORD_FILE", ""))
    require(password.is_absolute() and not password.is_symlink() and password.is_file()
            and password.stat().st_uid == os.geteuid() and not stat.S_IMODE(password.stat().st_mode) & 0o077
            and 32 <= len(password.read_bytes().strip()) <= 1024,
            "Set RESTIC_PASSWORD_FILE to a private owner-only key file.")
    # Keep app credentials, SQL client defaults, repository overrides and tracing out.
    keep = ("PATH", "HOME", "RESTIC_REPOSITORY", "RESTIC_PASSWORD_FILE",
            "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_DEFAULT_REGION")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    require(env.get("AWS_ACCESS_KEY_ID") and env.get("AWS_SECRET_ACCESS_KEY"),
            "Dedicated backup credentials are required.")
    expected = os.getenv("IRB_REPOSITORY_ID", "")
    require(HEX.fullmatch(expected), "Pin the full restic repository ID.")
    config = json.loads(run(["restic", "--no-cache", "cat", "config"],
                            "Cannot decrypt the backup repository.", env=env))
    require(config.get("id") == expected, "Wrong backup repository.")
    return project, env


def running(project, service):
    cid = run([*DOCKER, "ps", "--no-trunc", "-q", "-f", f"label=com.docker.compose.project={project}",
               "-f", f"label=com.docker.compose.service={service}"], "Cannot query Compose containers.")
    require(HEX.fullmatch(cid), f"Need exactly one running {service} container.")
    return cid


def inventory(client):
    data = run([*client, "-BN", "-e", INVENTORY], "Cannot check table inventory.")
    tables = dict(line.split("\t") for line in data.splitlines())
    require(TABLES <= tables.keys() and set(tables.values()) == {"InnoDB"},
            "Missing IRB tables or non-transactional data. Check the target and migrations.")
    names = "\n".join(sorted(tables)).encode()
    return len(tables), "tables-" + hashlib.sha256(names).hexdigest()


def snapshot(project, env, selected):
    require(selected == "latest" or HEX.fullmatch(selected), "Use a full snapshot ID or latest.")
    args = ["--host", project, "--tag", TAG, "--latest", "1"] if selected == "latest" else [selected]
    rows = json.loads(run(["restic", "--no-cache", "snapshots", "--json", *args], "Cannot read backup metadata.", env=env))
    require(len(rows) == 1, "Expected exactly one matching database snapshot.")
    row = rows[0]
    sid = row["id"]
    require(HEX.fullmatch(sid) and (selected == "latest" or sid == selected)
            and row["paths"] == ["/" + FILENAME] and row["hostname"] == project and TAG in row["tags"],
            "Snapshot does not belong to this project or backup type.")
    if selected == "latest":
        created = dt.datetime.fromisoformat(row["time"].replace("Z", "+00:00"))
        age = dt.datetime.now(dt.timezone.utc) - created
        require(dt.timedelta(minutes=-5) <= age <= dt.timedelta(hours=30),
                "Latest snapshot is stale or future-dated.")
    manifests = [tag for tag in row["tags"] if re.fullmatch(r"tables-[0-9a-f]{64}", tag)]
    require(len(manifests) == 1, "Missing or ambiguous table inventory.")
    return sid, manifests[0]


def readback(sid):
    return ["restic", "--no-cache", "dump", sid, "/" + FILENAME]


def backup(project, env):
    app, db = running(project, "app"), running(project, "db")
    schema = run([*DOCKER, "exec", app, "node", "-e", APP_CHECK],
                 "App is unavailable or uses an external database. No bundled DB backup taken.")
    require(re.fullmatch(r"[A-Za-z0-9_]{1,64}", schema), "Unsupported database name.")
    source = [*DOCKER, "exec", db, "sh", "-c", SOURCE, "irb-backup", schema]
    count, manifest = inventory([*source, "mariadb"])
    # restic discards a failed producer when --stdin-from-command is used.
    # A plain pipe to --stdin can publish a truncated database as a valid snapshot.
    cmd = ["restic", "--no-cache", "backup", "--json", "--host", project, "--tag", TAG,
           "--tag", manifest, "--stdin-filename", FILENAME, "--stdin-from-command", "--", *source, "mariadb-dump",
           "--single-transaction", "--quick", "--hex-blob", "--skip-lock-tables", "--routines",
           "--events", "--triggers", "--default-character-set=utf8mb4"]
    result = run(cmd, "Database dump or encrypted upload failed.", env=env, timeout=5400)
    summary = json.loads(result.splitlines()[-1])
    require(summary["message_type"] == "summary" and summary["total_bytes_processed"] > 0,
            "No complete backup receipt.")
    sid, recorded = snapshot(project, env, summary["snapshot_id"])
    require(recorded == manifest, "Backup table inventory mismatch.")
    run(readback(sid), "Encrypted backup readback failed.", env=env, discard=True, timeout=5400)
    print(f"Verified encrypted database snapshot {sid} ({count} tables).")


def check(project, env, selected):
    sid, expected = snapshot(project, env, selected)
    size = int(os.getenv("IRB_CHECK_MEMORY_GIB", "2"))
    require(2 <= size <= 64, "Set IRB_CHECK_MEMORY_GIB between 2 and 64.")
    def compare(client):
        count, restored = inventory(client)
        require(restored == expected, "Restored table inventory mismatch.")
        return count
    count = verify_isolated_database(readback(sid), env, size, compare)
    print(f"Isolated restore verified {sid} ({count} tables).")


def verify_isolated_database(source_command, env, size, compare):
    # Create an independent empty server. No caller-supplied target, volumes, host
    # paths, network, inbound listeners, application services or saved DB credentials.
    create = [*DOCKER, "run", "--detach", "--rm", "--pull=never", "--network=none", "--read-only",
              "--user=mysql", "--security-opt=no-new-privileges", "--cap-drop=ALL", "--pids-limit=160",
              "--cpus=1", f"--memory={size}g", f"--memory-swap={size}g", "--ulimit=core=0",
              "--log-driver=none", "--label=irb.restore-check=1",
              "--tmpfs", f"/var/lib/mysql:rw,noexec,nodev,nosuid,size={size - 1}g,mode=1777",
              "--tmpfs", "/run/mysqld:rw,noexec,nodev,nosuid,size=8m,mode=1777",
              "--tmpfs", "/tmp:rw,noexec,nodev,nosuid,size=128m,mode=1777",
              "-e", "MARIADB_DATABASE=irb_validation", "-e", "MARIADB_ROOT_PASSWORD", IMAGE,
              "--skip-networking", "--event-scheduler=DISABLED", "--local-infile=0"]
    private = {k: os.environ[k] for k in ("HOME", "PATH") if k in os.environ}
    private["MARIADB_ROOT_PASSWORD"] = secrets.token_hex(32)
    cid = run(create, "Cannot start isolated verification database. Check image and capacity.", env=private)
    require(HEX.fullmatch(cid), "Missing isolated container ID.")
    try:
        client = [*DOCKER, "exec", "-i", cid, "sh", "-c", DRILL, "irb-restore"]
        for _ in range(60):
            if sp.run([*client, "-BN", "-e", "SELECT 1"],
                      stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL, timeout=8).returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Isolated database failed to become ready.")
        with sp.Popen(source_command, stdout=sp.PIPE, stderr=sp.DEVNULL, env=env) as reader:
            try:
                result = sp.run(client, stdin=reader.stdout, stdout=sp.DEVNULL,
                                stderr=sp.DEVNULL, timeout=5400)
                require(result.returncode == 0 and reader.wait(timeout=30) == 0,
                        "Snapshot readback or isolated import failed.")
            finally:
                if reader.poll() is None:
                    reader.kill()
        count = compare(client)
        run([*DOCKER, "exec", cid, "sh", "-ec",
             'export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; exec mariadb-check --no-defaults '
             '--protocol=socket -u root --check irb_validation'],
            "Restored tables failed integrity check.", discard=True, timeout=1200)
    finally:
        run([*DOCKER, "rm", "--force", cid], "Check isolated restore container cleanup.")
    return count


def main():
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    if sys.argv[1:] == ["backup"]:
        backup(*settings())
    elif len(sys.argv) == 3 and sys.argv[1] == "check":
        check(*settings(), sys.argv[2])
    else:
        raise RuntimeError("Use backup.sh or restore-check.sh <full-snapshot-id|latest>.")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as exc:
        sys.exit(str(exc))
    except Exception:
        sys.exit("Backup or recovery validation failed. Inspect protected service status.")
