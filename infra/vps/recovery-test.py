#!/usr/bin/env python3
"""Run from this directory. Set IRB_RECOVERY_FIXTURES=1 for a local Docker and restic drill."""
from contextlib import ExitStack
import datetime as dt
import json
import os
from pathlib import Path
import secrets
import subprocess as sp
import tempfile
import unittest
from unittest.mock import patch

import importlib.util

spec = importlib.util.spec_from_file_location("recovery", Path(__file__).with_name("recovery.py"))
rec = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rec)

ID = "1" * 64
PROJECT = "irb-drill-" + secrets.token_hex(8)


class Guardrails(unittest.TestCase):
    def test_fixed_engine_matches_stack(self):
        self.assertIn("image: " + rec.IMAGE, Path(__file__).with_name("compose.yaml").read_text())

    def test_rejects_insecure_destinations(self):
        self.assertTrue(rec.valid_repo("s3:https://storage.example.invalid/backup/irb"))
        for bad in ("/tmp/backups", "s3:http://host/bucket/irb", "s3:https://localhost/bucket/sql",
                    "s3:https://127.0.0.2/bucket/sql", "s3:https://[::1]/bucket/sql",
                    "s3:https://host/bucket", "s3:https://user:pwd@host/bucket/sql",
                    "s3:https://host/bucket/sql?token=abc"):
            self.assertFalse(rec.valid_repo(bad), bad)

    def test_no_ambiguous_database_or_nontransactional_table(self):
        with patch.object(rec, "run", return_value=f"{ID}\n{ID}"):
            with self.assertRaises(RuntimeError):
                rec.running(PROJECT, "db")
        tables = "\n".join(f"{t}\tInnoDB" for t in sorted(rec.TABLES))
        with patch.object(rec, "run", return_value=tables + "\nextra\tMyISAM"):
            with self.assertRaises(RuntimeError):
                rec.inventory([])
        with patch.object(rec, "run", return_value="users\tInnoDB"):
            with self.assertRaises(RuntimeError):
                rec.inventory([])

    def test_explicit_selection_and_freshness(self):
        stale = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=2)
        row = dict(id=ID, tags=[rec.TAG, "tables-" + ID], hostname=PROJECT, time=stale.isoformat(),
                   paths=["/irb.sql"])
        with patch.object(rec, "run", return_value=json.dumps([row])):
            self.assertEqual(rec.snapshot(PROJECT, {}, ID)[0], ID)
            for project, selector in [(PROJECT, "latest"), ("wrong-site", ID), (PROJECT, "--help"),
                                      (PROJECT, ID[:10]), (PROJECT, "2" * 64)]:
                with self.assertRaises(RuntimeError):
                    rec.snapshot(project, {}, selector)

    def test_instance_mismatch_stops_before_dump(self):
        with patch.object(rec, "running", return_value=ID), \
             patch.object(rec, "run", side_effect=RuntimeError("external")), \
             patch.object(rec, "inventory") as inventory:
            with self.assertRaises(RuntimeError):
                rec.backup(PROJECT, {})
            inventory.assert_not_called()


@unittest.skipUnless(os.getenv("IRB_RECOVERY_FIXTURES") == "1", "optional synthetic integration")
class SyntheticDrill(unittest.TestCase):
    def test_round_trip(self):
        with ExitStack() as stack:
            tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
            # Separate local encrypted fixture. The production wrappers refuse local repositories.
            env = {k: os.environ[k] for k in ("PATH", "HOME")}
            stack.enter_context(patch.dict(os.environ, env, clear=True))
            endpoint = rec.run(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
                               "Missing Docker engine")
            self.assertTrue(endpoint.startswith("unix:///"))
            repo = {**env, "RESTIC_REPOSITORY": str(tmp / "repo"), "RESTIC_PASSWORD": secrets.token_hex(32)}
            rec.run(["restic", "init"], "Cannot initialize local synthetic repo", env=repo)

            def fixture(service, options):
                cid = rec.run(["docker", "run", "--detach", "--rm", "--network=none", "--pull=never",
                               "--label", f"com.docker.compose.project={PROJECT}",
                               "--label", f"com.docker.compose.service={service}", *options],
                              "Preload pinned MariaDB and the local irb-vps-app:review image first")
                self.assertRegex(cid, rec.HEX)
                stack.callback(rec.run, ["docker", "rm", "--force", cid], "Fixture cleanup failed")
                self.assertEqual(rec.running(PROJECT, service), cid)
                return cid

            db = fixture("db", ["--tmpfs", "/var/lib/mysql", "-e", "MARIADB_DATABASE=irb",
                                "-e", "MARIADB_USER=irb", "-e", "MARIADB_PASSWORD=synthetic",
                                "-e", "MARIADB_ROOT_PASSWORD=fixture-root", rec.IMAGE])
            app = fixture("app", ["-e", "DATABASE_URL=mysql://irb:synthetic@db:3306/irb",
                                  "--entrypoint=sleep", "irb-vps-app:review", "1800"])
            rec.run(["docker", "exec", db, "sh", "-ec",
                     'until test "$(cat /run/mysqld/mysqld.pid 2>/dev/null)" = 1 && '
                     'healthcheck.sh --connect --innodb_initialized; do sleep 1; done'],
                    "Database fixture did not initialize", timeout=60)
            with self.assertRaises(RuntimeError):
                rec.run(["docker", "exec", "-e", "DATABASE_URL=mysql://other-host/irb",
                         app, "node", "-e", rec.APP_CHECK], "External DB blocked")
            source = ["docker", "exec", db, "sh", "-c", rec.SOURCE, "test", "irb", "mariadb"]
            # Apply every checked-in SQL migration in journal order inside this
            # disposable fixture. No app can connect to its Unix socket.
            directory = Path(__file__).resolve().parents[2] / "drizzle"
            entries = json.loads((directory / "meta/_journal.json").read_text())["entries"]
            script = ["CREATE TABLE __drizzle_migrations (id serial primary key, "
                      "hash text not null, created_at bigint);"]
            for entry in entries:
                migration = (directory / (entry["tag"] + ".sql")).read_text()
                script.append(migration.replace("--> statement-breakpoint", "\n"))
                script.append(f"INSERT INTO __drizzle_migrations (hash,created_at) "
                              f"VALUES ('fixture',{entry['when']});")
            script.append("INSERT INTO users (id, openId) VALUES (8,'fixture');")
            generated = sp.run(["docker", "exec", "-i", *source[2:]], input="\n".join(script),
                               text=True, capture_output=True, timeout=120)
            self.assertEqual(generated.returncode, 0, generated.stderr[:300])
            count, _ = rec.inventory(source)
            self.assertGreater(count, len(rec.TABLES))
            rec.backup(PROJECT, repo)
            sid, _ = rec.snapshot(PROJECT, repo, "latest")
            self.assertEqual(rec.snapshot(PROJECT, repo, sid)[0], sid)
            # A row created after the snapshot must stay out of the restore.
            rec.run([*source, "-e", "INSERT INTO users (id, openId) VALUES (9,'later')"], "Fixture update")
            query = ["-BN", "-e", "SELECT id FROM users ORDER BY id"]
            inventory = rec.inventory

            def verify_import(client):
                self.assertEqual(rec.run([*client, *query], "Restore query failed"), "8")
                return inventory(client)

            with patch.object(rec, "inventory", side_effect=verify_import) as verified:
                rec.check(PROJECT, repo, sid)
                verified.assert_called_once()
            self.assertEqual(rec.run([*source, *query], "Source lost"), "8\n9")
            self.assertEqual(rec.inventory(source)[0], count)


if __name__ == "__main__":
    unittest.main()
