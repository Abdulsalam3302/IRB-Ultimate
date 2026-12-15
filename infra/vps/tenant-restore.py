#!/usr/bin/env python3
"""Verify a copied synthetic tenant snapshot on the operator's local Unix Docker engine."""
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import stat
import subprocess as sp
import sys
import tarfile
import uuid

spec = importlib.util.spec_from_file_location("recovery", Path(__file__).with_name("recovery.py"))
rec = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rec)
require = rec.require


def verify_objects(snapshot, identity, drill):
    cmd = ["age", "-d", "-i", str(identity), str(snapshot / "objects.tar.age")]
    names, marker = {}, None
    with sp.Popen(cmd, stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.DEVNULL) as reader:
        try:
            # Inspect only, never extract paths from the archive.
            with tarfile.open(fileobj=reader.stdout, mode="r|") as archive:
                for member in archive:
                    if member.isdir() and member.name == ".":
                        continue
                    name = member.name.removeprefix("./")
                    require(member.isfile() and member.mode == 0o600 and member.uid == 1000,
                            "Invalid private object metadata.")
                    if name == ".volume-id":
                        require(marker is None and member.size == 36, "Invalid marker.")
                        marker = str(uuid.UUID(archive.extractfile(member).read().decode()))
                    else:
                        require(rec.HEX.fullmatch(name) and name not in names and
                                0 < member.size <= 15 * 1024**2, "Invalid object entry.")
                        if drill:
                            require(archive.extractfile(member).read() == b"IRB synthetic restore exercise\n",
                                    "Synthetic attachment mismatch.")
                        names[name] = member.size
            while reader.stdout.read(65536):
                pass
            require(reader.wait(timeout=20) == 0 and marker, "Incomplete encrypted archive.")
        finally:
            if reader.poll() is None:
                reader.kill()
    require(not drill or len(names) == 1, "Expected one synthetic attachment.")
    return marker, names


def main(stamp):
    require(re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", stamp), "Use a UTC snapshot timestamp.")
    root = Path.home() / ".config/irb-sa"
    snap, identity = root / "snapshots" / stamp, root / "tenant-x.agekey"
    for path in (root, snap.parent, snap, identity):
        require(not path.is_symlink() and path.stat().st_uid == os.getuid() and
                stat.S_IMODE(path.stat().st_mode) & 0o077 == 0, "Check private file permissions.")
    manifest = (snap / "SHA256SUMS").read_text().splitlines()
    require(len(manifest) == 2, "Unexpected snapshot manifest.")
    for name in ("db.sql.age", "objects.tar.age"):
        path = snap / name
        require(path.is_file() and not path.is_symlink(), "Missing encrypted data.")
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        require(digest + "  " + name in manifest, "Snapshot digest mismatch.")
    marker, expected = verify_objects(snap, identity, "--fixture" in sys.argv[2:])
    require(not os.getenv("DOCKER_HOST") and not os.getenv("DOCKER_CONTEXT") and
            rec.run(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
                    "Docker unavailable.").startswith("unix:///"), "Use the operator's local engine.")
    reader = ["age", "-d", "-i", str(identity), str(snap / "db.sql.age")]
    def compare(client):
        count, _ = rec.inventory(client)
        rows = rec.run([*client, "-BN", "-e",
                        "SELECT SHA2(fileKey,256),fileSize,storageBucket,storageProvider FROM file_uploads"],
                       "Cannot check file references.")
        files = {}
        for line in rows.splitlines():
            key, size, binding, provider = line.split("\t")
            require(provider == "vps-private" and binding == marker and key not in files, "Invalid binding.")
            files[key] = int(size)
        require(files == expected, "Object manifest and restored database disagree.")
        return count
    count = rec.verify_isolated_database(reader, os.environ.copy(), 2, compare)
    print(f"Private restore verified {count} tables, the volume identity and {len(expected)} files.")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except RuntimeError as exc:
        sys.exit(str(exc))
    except Exception:
        sys.exit("Private restore failed. Inspect the protected services.")
