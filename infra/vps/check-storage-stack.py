#!/usr/bin/env python3
"""Check the self-hosted Storage overlay with official example settings only.

No Docker service starts, image pulls, real credentials or network requests.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

BASE = Path(__file__).resolve().parent
# supabase/supabase self-hosted/v0.8.6, d65dacdb74d173f73839c98c09d74ddcc88a6502
PIN = "b788d1f620869598cf9559d948b6822e6a230e6b8d8f2baf619cc1c0c131e2e2"


def require(test, message):
    if not test:
        raise RuntimeError(message)


def check(data):
    services = data["services"]
    require(set(services) == {"api-gw", "auth", "db", "functions", "imgproxy", "meta", "realtime",
                              "rest", "storage", "studio", "supavisor"}, "Review changed upstream services")
    for name, item in services.items():
        require(not item.get("ports") and not item.get("network_mode") and not item.get("privileged"),
                "Unexpected host exposure")
        expected = {"default", "ingress"} if name == "api-gw" else {"default"}
        require(set(item["networks"]) == expected, "Unexpected network attachment")
    edge = data["networks"]["ingress"]
    require(edge.get("external") and edge["name"] == "irb-vps-file-ingress" and
            "irb-file-gateway" in services["api-gw"]["networks"]["ingress"]["aliases"],
            "Invalid Caddy link")
    require(services["storage"]["environment"]["FILE_SIZE_LIMIT"] == str(15 * 1024**2),
            "Unexpected file size limit")
    auth = services["auth"]["environment"]
    require(auth["GOTRUE_DISABLE_SIGNUP"] == "true" and
            auth["GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED"] == "false", "Unintended second login system")
    for name in ("auth", "api-gw", "storage"):
        require(services[name]["logging"]["driver"] == "none", "Check URL and token log policy")


def main():
    require(len(sys.argv) == 2, "Supply the docker directory of the reviewed upstream release")
    src = Path(sys.argv[1]).resolve()
    raw = (src / "docker-compose.yml").read_bytes()
    require(hashlib.sha256(raw).hexdigest() == PIN, "Wrong upstream Compose revision")
    example = (src / ".env.example").read_bytes()
    require(hashlib.sha256(example).hexdigest() ==
            "e9cec36e56ed2083ef2d30bb2b882a562f5b909f06986b87b4e6b89bdb9f7d7c", "Wrong upstream example file")
    # Copy only pinned public samples. Even an existing Supabase installation
    # cannot cause its actual env file to load.
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        (root / "docker-compose.yml").write_bytes(raw)
        (root / "example").write_bytes(example)
        cmd = ["docker", "compose", "-p", "irb-files", "--env-file", "example",
               "-f", "docker-compose.yml", "-f", str(BASE / "supabase.private.yaml"),
               "config", "--format", "json"]
        result = subprocess.run(cmd, env={k: os.environ[k] for k in ("HOME", "PATH")},
                                cwd=root, capture_output=True, check=False, timeout=30)
        require(result.returncode == 0, "Compose must support !reset")
        check(json.loads(result.stdout))
    print("Verified the 11-service layout with sample settings. No ports published. No runtime tested.")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        sys.exit(str(error))
    except (OSError, KeyError, ValueError, subprocess.TimeoutExpired):
        sys.exit("Cannot validate the pinned self-hosted Storage layout.")
