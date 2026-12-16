"""Render only synthetic values. Never load the deployment's secret file."""
import json
import os
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent
env = dict(PATH=os.environ["PATH"], RELEASE="e"*40, IRB_ORIGIN="fixture.invalid",
           IRB_LIVE="/fixture", DATABASE_URL="untrusted", JWT_SECRET="untrusted")
cfg = json.loads(subprocess.check_output([
    "docker", "compose", "-p", "irb-live", "--env-file", os.devnull, "-f",
    str(root / "hybrid.yaml"), "config", "--format", "json",
], env=env, cwd=root, timeout=25))
services = cfg["services"]
assert set(services) == {"app", "caddy", "clamav", "clamav-fallback"}
assert all(network.get("name", "").startswith("irb-live_")
           and not network.get("external") for network in cfg["networks"].values())
for key in ("application", "scanning"):
    assert cfg["networks"][key]["internal"]
for name, svc in services.items():
    assert not any(svc.get(k) for k in ("privileged", "ports", "network_mode", "devices"))
    assert svc["read_only"] and svc["mem_limit"] and svc["cpus"] and svc["pids_limit"]
    assert all(m.get("source") != "/var/run/docker.sock" for m in svc["volumes"])
    assert ("application" in svc["networks"]) == (name in ("app", "caddy"))
    assert ("scanning" in svc["networks"]) == (name != "caddy")
app = services["app"]
assert "untrusted" not in json.dumps(cfg)
assert any(m["target"] == "/run/irb.env" and m["read_only"] and
           not m["bind"].get("create_host_path") for m in app["volumes"])
assert services["clamav"]["volumes"] != services["clamav-fallback"]["volumes"]
for key, val in dict(IRB_HOST="vps", IRB_SYNTHETIC_PILOT="false", STAFF_MFA_REQUIRED="true",
                     IRB_INTAKE_MODE="preparation", UPLOAD_SCAN_REQUIRED="true", STORAGE_PROVIDER="supabase",
                     ALLOW_LOCAL_STORAGE="false", IRB_ISSUANCE_ENABLED="false",
                     SUPABASE_AUTH_DISABLED="true", PUBLIC_REGISTRY_ENABLED="false", TRUST_PROXY_HOPS="1").items():
    assert app["environment"][key] == val, key
print("Production isolation, storage, resource limits and intake safeguards passed")
