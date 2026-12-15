#!/usr/bin/env python3
"""Validate the VPS layout with synthetic inputs. Never build, start or alter services."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parent
TEST_ENV = {
    "HOME": os.environ["HOME"],
    "PATH": os.environ["PATH"],
    "DB_TLS_DIR": "/tmp/synthetic-irb-ca",
    "MARIADB_PASSWORD": "synthetic-db",
    "MARIADB_ROOT_PASSWORD": "synthetic-root",
    "JWT_SECRET": "synthetic-session",
    "STAFF_TOTP_ENCRYPTION_KEY": "synthetic-totp",
    "OWNER_OPEN_ID": "local:synthetic",
    "SITE_HOST": "irb-stage.test",
    "STORAGE_PROVIDER": "supabase",
    "SUPABASE_SECRET_KEY": "synthetic-private",
    "RELEASE": "test",
}


def render(*options, **overrides):
    # Do not inherit production shell variables, the project's .env, or profiles.
    return subprocess.run(
        ["docker", "compose", "-p", "irb-layout-test", "--env-file", os.devnull,
         "-f", str(ROOT / "compose.yaml"), *options, "config", "--format", "json"],
        cwd=ROOT, env={**TEST_ENV, **overrides}, capture_output=True,
        text=True, check=False, timeout=30,
    )


class StackChecks(unittest.TestCase):
    def config(self, *options, **overrides):
        result = render(*options, **overrides)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_missing_inputs_rejected(self):
        for key in ("JWT_SECRET", "OWNER_OPEN_ID", "STAFF_TOTP_ENCRYPTION_KEY",
                    "MARIADB_PASSWORD", "MARIADB_ROOT_PASSWORD", "DB_TLS_DIR", "RELEASE"):
            with self.subTest(key=key):
                self.assertNotEqual(render(**{key: ""}).returncode, 0)

    def test_private_by_default(self):
        config = self.config()
        services = config["services"]
        self.assertEqual(set(services), {"app", "caddy", "db", "clamav"})
        self.assertEqual(set(services["db"]["networks"]), {"data"})
        self.assertEqual(set(services["caddy"]["networks"]), {"application", "public"})
        for network in ("data", "scanning", "application"):
            self.assertTrue(config["networks"][network]["internal"])
        for name, service in services.items():
            with self.subTest(service=name):
                self.assertIn("no-new-privileges:true", service["security_opt"])
                self.assertIn("mem_limit", service)
                self.assertIn("pids_limit", service)
                self.assertFalse(service.get("privileged"))
                if name != "db":
                    self.assertTrue(service["read_only"])
                if name != "caddy":
                    self.assertFalse(service.get("ports"))
        for name in ("app", "clamav"):
            self.assertEqual(services[name]["pull_policy"], "never")
        for name in ("caddy", "db"):
            self.assertIn("@sha256:", services[name]["image"])
        edge = services["caddy"]
        self.assertEqual(edge["environment"]["SITE_TLS"], "internal")
        self.assertEqual({port["target"] for port in edge["ports"]}, {80, 443})
        self.assertEqual({port["host_ip"] for port in edge["ports"]}, {"127.0.0.1"})

    def test_private_tenant_has_no_host_ports_or_inherited_production_connections(self):
        data = self.config("-f", str(ROOT / "tenant.yaml"), "--profile", "standby",
                           IRB_PRIVATE_DIR="/private/fixture", MAIL_PROVIDER="resend",
                           LLM_API_KEY="example-foreign", RESEND_API_KEY="example-foreign",
                           DATABASE_URL="mysql://external.example:3306/production",
                           SITE_HOST="foreign.example", STORAGE_PROVIDER="supabase",
                           VITE_SUPABASE_ANON_KEY="example-foreign", SUPABASE_URL="https://foreign.example")
        services = data["services"]
        self.assertEqual(set(services), {"app", "caddy", "db", "clamav", "clamav-fallback"})
        for service in services.values():
            self.assertFalse(service.get("ports") or service.get("privileged") or service.get("network_mode"))
            self.assertNotIn("example-foreign", json.dumps(service))
            self.assertNotIn("foreign.example", json.dumps(service))
        self.assertEqual(set(services["caddy"]["networks"]), {"application"})
        self.assertTrue(data["networks"]["application"]["internal"])
        app = services["app"]
        env = app["environment"]
        self.assertEqual(env["MAIL_PROVIDER"], "disabled")
        self.assertEqual(env["DATABASE_URL"], "mysql://irb:synthetic-db@db:3306/irb")
        self.assertEqual(env["STORAGE_PROVIDER"], "vps-private")
        self.assertEqual(env["IRB_SYNTHETIC_PILOT"], "true")
        self.assertEqual(env["LLM_API_KEY"], "")
        self.assertEqual(env["LLM_GLOBAL_DAILY_LIMIT"], "12")
        mounts = {v["target"]: v for v in app["volumes"]}
        self.assertTrue(mounts["/run/secrets/irb-minimax"]["read_only"])
        self.assertFalse(mounts["/app/private-objects"]["bind"].get("create_host_path", False))
        self.assertEqual(mounts["/app/private-objects"]["source"], "/srv/irb-private/objects")

    def test_storage_gateway_is_only_available_to_caddy(self):
        data = self.config("-f", str(ROOT / "storage-edge.yaml"))
        edge = data["networks"]["ingress"]
        self.assertTrue(edge["external"])
        self.assertEqual(edge["name"], "irb-vps-file-ingress")
        self.assertEqual([key for key, item in data["services"].items()
                          if "ingress" in item.get("networks", {})], ["caddy"])
        caddy = data["services"]["caddy"]
        self.assertEqual(set(caddy["networks"]), {"application", "public", "ingress"})
        self.assertTrue(any(v["target"] == "/etc/caddy/irb-optional/storage.caddy" and v["read_only"]
                            for v in caddy["volumes"]))

    def test_production_guards(self):
        services = self.config(DEV_LOGIN_ENABLED="1", PILOT_LOGIN_ENABLED="1",
                               UPLOAD_SCAN_REQUIRED="false", IRB_ISSUANCE_ENABLED="true",
                               PUBLIC_REGISTRY_ENABLED="true", ALLOW_LOCAL_STORAGE="true")["services"]
        app = services["app"]
        env = app["environment"]
        for key, value in {
            "DEV_LOGIN_ENABLED": "0", "PILOT_LOGIN_ENABLED": "0", "AI_ENABLED": "0",
            "UPLOAD_SCAN_REQUIRED": "true", "IRB_ISSUANCE_ENABLED": "false",
            "PUBLIC_REGISTRY_ENABLED": "false", "ALLOW_LOCAL_STORAGE": "false",
            "STAFF_MFA_REQUIRED": "true", "MAIL_PROVIDER": "disabled",
            "UPLOAD_SCANNER_MODE": "clamav", "CLAMAV_HOST": "clamav",
            "PUBLIC_APP_URL": "https://irb-stage.test", "TRUST_PROXY_HOPS": "1",
            "DATABASE_URL": "mysql://irb:synthetic-db@db:3306/irb",
            "NODE_EXTRA_CA_CERTS": "/run/irb-db-ca.crt",
        }.items():
            self.assertEqual(env[key], value)
        self.assertIn("--require-secure-transport=ON", services["db"]["command"])
        self.assertNotIn("MARIADB_ROOT_PASSWORD", env)
        self.assertNotIn("synthetic-private", json.dumps(app["build"]))
        for name in ("db", "caddy", "clamav"):
            self.assertNotIn("synthetic-session", json.dumps(services[name]))
            self.assertNotIn("synthetic-private", json.dumps(services[name]))

    def test_explicit_standby_and_external_database(self):
        url = "mysql://example:placeholder@db.example.invalid:3306/synthetic"
        services = self.config("--profile", "standby", CLAMAV_FALLBACK_HOST="clamav-fallback",
                               DATABASE_URL=url)["services"]
        backup = services["clamav-fallback"]
        self.assertFalse(backup.get("ports"))
        self.assertNotEqual(backup["volumes"], services["clamav"]["volumes"])
        env = services["app"]["environment"]
        self.assertEqual(env["CLAMAV_FALLBACK_HOST"], "clamav-fallback")
        self.assertEqual(env["DATABASE_URL"], url)

    def test_private_database_certificates(self):
        with tempfile.TemporaryDirectory() as tmp:
            certs = Path(tmp) / "ssl"
            command = [str(ROOT / "stack-db-tls.sh"), str(certs)]
            subprocess.run(command, check=True, capture_output=True, timeout=45)
            self.assertEqual({p.name for p in certs.iterdir()}, {"db.crt", "db.key", "ca.crt"})
            self.assertEqual(certs.stat().st_mode & 0o777, 0o700)
            self.assertEqual((certs / "db.key").stat().st_mode & 0o777, 0o400)
            public = (certs / "db.crt").read_bytes()
            self.assertNotEqual(subprocess.run(command, capture_output=True, timeout=5).returncode, 0)
            self.assertEqual(public, (certs / "db.crt").read_bytes())
            check = subprocess.check_output(
                ["openssl", "x509", "-in", str(certs / "db.crt"), "-noout", "-text"], timeout=5,
            )
            self.assertIn(b"DNS:db", check)


if __name__ == "__main__":
    unittest.main()
