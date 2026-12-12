#!/usr/bin/env python3
"""Local-only synthetic IRB pilot. Never point this utility at live data."""

import argparse
import base64
import hmac
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit


HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
HOST = "irb-stage.test"
STORAGE = "https://storage.invalid"
SERVICES = ("app", "db", "caddy", "clamav")
LABEL = "org.irb-sa.pilot"
# Strip shell overrides including DATABASE_URL, COMPOSE_*, DOCKER_*, proxies and AI credentials.
CLEAN = {k: os.environ[k] for k in ("PATH", "HOME")}


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, timeout=45):
    # Never relay expanded configuration, keys or unauthenticated HTML.
    result = subprocess.run(args, cwd=HERE, env=CLEAN, capture_output=True,
                            stdin=subprocess.DEVNULL, timeout=timeout)
    step = next((word for word in ("build", "up", "down", "config", "exec", "inspect")
                 if word in args), "operation")
    require(result.returncode == 0, f"{Path(args[0]).name} {step} failed")
    return result.stdout.decode()


def directory(name):
    path = Path(name)
    require(path.is_absolute() and not path.is_symlink(), "Use an absolute, non-symlink directory")
    path = path.resolve()
    require(path != REPO and REPO not in path.parents and not re.search(r"[\x00-\x1f$'\\]", str(path)),
            "Use a simple absolute path outside the repository")
    return path


def private(path, directory=False):
    info = path.lstat()
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    require(kind(info.st_mode) and info.st_uid == os.geteuid() and not info.st_mode & 0o077,
            "Expected private owner-only pilot material")


def initialize(path):
    path.mkdir(mode=0o700, exist_ok=False)
    run(str(HERE / "stack-db-tls.sh"), str(path / "db-tls"))
    with (path / "pilot.seed").open("xb") as f:
        os.fchmod(f.fileno(), 0o600)
        f.write(secrets.token_bytes(32))
    print("Isolated pilot initialized. Keep this directory private.")


def settings(path):
    private(path, directory=True)
    seedfile = path / "pilot.seed"
    private(seedfile)
    certs = path / "db-tls"
    private(certs, directory=True)
    private(certs / "db.key")
    for name in ("ca.crt", "db.crt"):
        require(stat.S_ISREG((certs / name).lstat().st_mode), "Expected regular certificate files")
    seed = seedfile.read_bytes()
    require(len(seed) == 32, "Invalid pilot seed")

    def key(label):
        return hmac.digest(seed, f"{path}:{label}".encode(), "sha256")

    marker = key("marker").hex()
    project = "irb-pilot-" + marker[:16]
    revision = run("git", "rev-parse", "--verify", "HEAD").strip()
    require(re.fullmatch(r"[0-9a-f]{40,64}", revision), "Cannot identify checkout revision")
    # Start from the checked-in template. No shell parsing and no private env files.
    config = dict(line.split("=", 1) for line in (HERE / "env.example").read_text().splitlines()
                  if line.strip() and not line.startswith("#"))
    config.update({
        "SITE_HOST": HOST, "SITE_TLS": "internal", "BIND_IP": "127.0.0.1",
        "HTTP_PORT": "18080", "HTTPS_PORT": "18443", "RELEASE": revision,
        "VITE_APP_ID": project, "VITE_PUBLIC_ANALYTICS_ENABLED": "0",
        "APP_IMAGE": project + "-app:local", "CLAMAV_IMAGE": project + "-clamav:local",
        "MARIADB_DATABASE": "irb_pilot_test", "MARIADB_USER": "irb",
        "MARIADB_PASSWORD": key("db").hex(), "MARIADB_ROOT_PASSWORD": key("root").hex(),
        "DATABASE_URL": "", "DB_TLS_DIR": str(certs), "JWT_SECRET": key("jwt").hex(),
        "STAFF_TOTP_ENCRYPTION_KEY": base64.b64encode(key("totp")).decode(),
        "OWNER_OPEN_ID": "local:synthetic-" + marker[:16],
        "STORAGE_PROVIDER": "supabase", "SUPABASE_URL": STORAGE,
        "SUPABASE_STORAGE_BUCKET": "synthetic-unreachable",
        "SUPABASE_SECRET_KEY": "sb_secret_" + key("placeholder").hex(),
        "ALLOWED_EGRESS_HOSTS": "storage.invalid", "UPLOAD_SCANNER_MODE": "clamav",
        "AI_ENABLED": "0", "MAIL_PROVIDER": "disabled",
    })
    return project, marker, config


def overlay(marker):
    # Explicit /28s also work where Docker Desktop has exhausted its default pools.
    octet = 32 + int(marker[:4], 16) % 192
    block = int(marker[4:6], 16)
    label = {"labels": {LABEL: marker}}
    nets = ("public", "application", "data", "scanning", "api-egress", "updates")
    volumes = ("database", "signatures", "certificate-cache", "certificates", "caddy-config")
    return {
        "services": {name: {**label, "restart": "no"} for name in SERVICES},
        "networks": {name: {**label, "ipam": {"config": [
            {"subnet": f"10.{octet}.{block}.{i * 16}/28"}]}} for i, name in enumerate(nets)},
        "volumes": {name: label for name in volumes},
    }


def validate(config, project, marker):
    services = config["services"]
    require(config["name"] == project and set(services) == set(SERVICES), "Wrong pilot services")
    for name, service in services.items():
        require(service["labels"].get(LABEL) == marker and not service.get("privileged")
                and not service.get("network_mode") and not service.get("container_name"),
                "Unsafe pilot configuration")
        require(name == "caddy" or not service.get("ports"), "Private service requested host ports")
    ports = services["caddy"]["ports"]
    require(len(ports) == 2 and {(p["host_ip"], str(p["published"]), p["target"]) for p in ports} ==
            {("127.0.0.1", "18080", 80), ("127.0.0.1", "18443", 443)}, "Wrong pilot bindings")
    env = services["app"]["environment"]
    db = urlsplit(env["DATABASE_URL"])
    require(db.scheme == "mysql" and db.hostname == "db" and db.port == 3306
            and db.path == "/irb_pilot_test" and not db.query and not db.fragment, "Wrong database")
    require(env["SUPABASE_URL"] == STORAGE and env["STORAGE_PROVIDER"] == "supabase"
            and env["MAIL_PROVIDER"] == "disabled" and env["AI_ENABLED"] == "0"
            and env["PUBLIC_APP_URL"] == "https://" + HOST
            and env["IRB_ISSUANCE_ENABLED"] == "false"
            and all(not env.get(key) for key in ("LLM_API_KEY", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY",
                                                 "SUPABASE_STORAGE_URL", "SUPABASE_STORAGE_SECRET_KEY",
                                                 "SMTP_PASSWORD", "RESEND_API_KEY", "SCANNER_WORKER_TOKENS"))
            and services["caddy"]["environment"]["SITE_TLS"] == "internal",
            "Unsafe pilot integration")
    for kind in ("networks", "volumes"):
        for item in config[kind].values():
            require(not item.get("external") and item["name"].startswith(project + "_")
                    and item.get("labels", {}).get(LABEL) == marker, "Unexpected resource binding")


def local_docker():
    endpoint = run("docker", "context", "inspect", "--format",
                   '{{(index .Endpoints "docker").Host}}').strip()
    require(endpoint.startswith("unix:///"), "Select a local Unix-socket Docker context")
    return ["docker", "--host", endpoint]


def resources(docker, project, marker, action, config=None):
    # Validate ownership of the selected project's containers, networks and volumes
    # before any operation, especially teardown. Never pass --volumes or --rmi.
    for kind in ("container", "network", "volume"):
        options = ["--all"] if kind == "container" else []
        query = ["--filter", "label=com.docker.compose.project=" + project]
        found = run(*docker, kind, "ls", *options, *query, "-q").split()
        owned = run(*docker, kind, "ls", *options, *query, "--filter", f"label={LABEL}={marker}", "-q").split()
        require(set(found) == set(owned), "Foreign resources in the pilot project")
        if kind == "volume" and config is not None:
            # An existing unlabelled volume must never become staging data.
            expected = {item["name"] for item in config["volumes"].values()}
            actual = set(run(*docker, "volume", "ls", "-q", "--filter", "name=" + project).split())
            require(expected & actual == set(owned), "Pilot volume name already in use")
        if kind == "container":
            if action == "up":
                require(not found, "Pilot containers already exist. Check or stop them first")
            if action == "check":
                require(len(found) == len(SERVICES), "Pilot is incomplete")
            for cid in found:
                ports = json.loads(run(*docker, "inspect", "--format",
                                       "{{json .HostConfig.PortBindings}}", cid))
                service = run(*docker, "inspect", "--format",
                              '{{index .Config.Labels "com.docker.compose.service"}}', cid).strip()
                require(service in SERVICES, "Unexpected service in pilot")
                expected = {"80/tcp": [{"HostIp": "127.0.0.1", "HostPort": "18080"}],
                            "443/tcp": [{"HostIp": "127.0.0.1", "HostPort": "18443"}]}
                require((ports or {}) == (expected if service == "caddy" else {}), "Unexpected published ports")
                if action == "check":
                    result = run(*docker, "inspect", "--format", "{{.State.Health.Status}}", cid)
                    require(result.strip() == "healthy", f"{service} is not healthy")


def smoke(compose, folder, release):
    cert = folder / "edge.crt"
    pem = run(*compose, "exec", "-T", "caddy", "cat", "/data/caddy/pki/authorities/local/root.crt")
    require(pem.startswith("-----BEGIN CERTIFICATE-----"), "Missing pilot CA")
    cert.write_text(pem)
    checks = [("/", 200), ("/auth", 200), ("/api/health", 200), ("/api/ready", 200),
              ("/api/uploads/ready", 503), ("/uploads/123/test.txt", 404)]
    for path, expected in checks:
        headers, body = folder / "headers", folder / "body"
        code = run("curl", "-q", "--noproxy", "*", "--connect-to", f"{HOST}:443:127.0.0.1:18443",
                   "--cacert", str(cert), "--silent", "--max-time", "15", "--max-filesize", "1048576",
                   "--dump-header", str(headers), "--output", str(body), "--write-out", "%{http_code}",
                   f"https://{HOST}{path}")
        require(code == str(expected), f"{path} returned {code}, expected {expected}")
        meta = headers.read_text().lower()
        require("content-security-policy:" in meta and "x-content-type-options: nosniff" in meta,
                f"Missing security headers on {path}")
        if path in ("/", "/auth"):
            require("text/html" in meta and 'id="root"' in body.read_text(), f"Invalid HTML on {path}")
        if path == "/auth":
            require("x-robots-tag: noindex" in meta, "Sign-in must not be indexed")
        if path in ("/auth", "/uploads/123/test.txt"):
            require("cache-control: private, no-store" in meta, "Missing private cache controls")
        if path == "/api/health":
            result = json.loads(body.read_text())
            require(result.get("ok") is True and result["host"] == "vps" and result["version"] == release,
                    "Revision or host mismatch")
        if path == "/api/ready":
            require(json.loads(body.read_text()).get("ok") is True, "Database unavailable")
        if path == "/api/uploads/ready":
            require(json.loads(body.read_text()) == {"ready": False}, "Unexpected storage access")
        print(path, code)
    print("Pilot checks passed. External mail, AI and private object storage remain untested.")


def operate(action, path):
    private(path, directory=True)
    private(path / "pilot.seed")
    with (path / "pilot.seed").open("rb") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Pilot operation already in progress") from None
        start(action, path)


def start(action, path):
    project, marker, env = settings(path)
    docker = local_docker()
    with tempfile.TemporaryDirectory(dir=path) as d:
        folder = Path(d)
        overrides, settings_file = folder / "pilot.json", folder / "pilot.env"
        overrides.write_text(json.dumps(overlay(marker)))
        settings_file.write_text("".join(f"{key}='{value}'\n" for key, value in env.items()))
        compose = [*docker, "compose", "--project-name", project, "--env-file", str(settings_file),
                   "-f", str(HERE / "compose.yaml"), "-f", str(overrides)]
        config = json.loads(run(*compose, "config", "--format", "json"))
        validate(config, project, marker)
        resources(docker, project, marker, action, config)
        if action == "check":
            smoke(compose, folder, env["RELEASE"])
        elif action == "up":
            print(f"Building {project} with synthetic data, local ports 18080 and 18443", flush=True)
            run(*compose, "build", "app", "clamav", timeout=2400)
            run(*compose, "up", "--no-build", "-d", "--wait", "--wait-timeout", "960", timeout=1500)
            print("Pilot ready. Run check to verify the HTTPS endpoints.")
        elif action == "down":
            run(*compose, "down", "--timeout", "90", timeout=240)
            print("Pilot stopped. Private pilot volumes and images retained.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["init", "up", "check", "down"])
    parser.add_argument("directory")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        path = directory(args.directory)
        if args.action == "init":
            initialize(path)
        else:
            operate(args.action, path)
    except RuntimeError as exc:
        sys.exit(str(exc))
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
        sys.exit("Pilot operation failed. Check the private path, configuration and local Docker availability.")


if __name__ == "__main__":
    main()
