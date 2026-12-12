# Linux VPS backup and recovery

Use this workflow **only with the bundled MariaDB** in [compose.yaml](compose.yaml). A deployment using an external `DATABASE_URL` needs a separate tested provider backup, point-in-time recovery and export plan. The bundled backup checks the running app’s database hostname and schema through Docker to avoid backing up an unused local database. It requires one running app and one database per project. Review this check before introducing multiple replicas.

## What it protects

`backup.sh` checks for the expected IRB tables, requires InnoDB, and streams one [transaction-consistent MariaDB dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump) through [restic’s command-reader mode](https://restic.readthedocs.io/en/stable/040_backup.html#reading-data-from-stdin). It includes schema, data, triggers, routines and events. Avoid migrations and other DDL during a backup. The script checks the dump process exit status, the repository identity, the snapshot receipt and a full uncached readback. It records a digest of the table names for comparison at recovery. No plaintext SQL archive is written to disk. Readback incurs provider bandwidth and request costs. A failed readback must be investigated even if a snapshot exists.

`restore-check.sh` accepts only a full snapshot ID or `latest`. It verifies the project and tag and requires a recent snapshot for `latest`. It imports into a new, isolated MariaDB container with no network or host mounts, in-memory database files, no application processes and disabled scheduled SQL events. It runs table checks and compares the complete restored table inventory with the backup manifest. It removes the test container even on import failure. No live restore target is accepted. If abruptly interrupted, verify that no container bearing `irb.restore-check=1` remains. Investigate a failed job before treating a snapshot as recoverable.

Neither workflow copies the object bucket, database grants, host configuration, certificates held outside MariaDB, provider accounts or encryption keys. A successful table check cannot establish that every expected row, attachment, delivery or legal record is recoverable.

## Prepare the deployment

1. Use a trusted Linux host, a root-owned release at `/opt/irb`, local Docker Engine with its Unix socket, Python 3.10+, `flock`, and a supported restic with `--stdin-from-command` and JSON backup summaries. The synthetic drill was tested with restic 0.20.0. Verify the pinned MariaDB image is already present on the restore host. The script refuses to pull an image during a drill. Docker access carries host-wide privilege. Keep the scripts and unit files protected against changes by application processes and untrusted users.
2. Choose a separate approved off-host account and [S3-compatible HTTPS repository](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html#amazon-s3). Use an exclusive bucket and a single prefix, TLS verification and restricted credentials independent from application storage. Validate the actual region and fault domain. URL checks alone cannot establish independence. Enforce protected versions or immutable copies outside the writer’s control, allowing the lock operations restic needs. Test those permissions. Never expire individual repository files using a blanket bucket lifecycle rule.
3. Copy `recovery.env.example` to `/etc/irb/recovery.env`. Keep the directory root-owned with mode 0700 and the file mode 0600. Supply a separate random restic password of at least 32 characters in `/etc/irb/restic-password`, root-owned mode 0600. Back it up offline in the approved recovery vault before use. Do not load the application's environment file into backup jobs. Do not print secrets, save SQL to terminal output or use shell tracing.
4. Under a dedicated administrative session with only the backup settings injected, initialize **only a new, empty repository** using `restic init`. Existing repositories must be verified and reused. Pin the expected ID in `IRB_REPOSITORY_ID` after independent confirmation. To obtain only the ID, run `restic cat config | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])'`. The jobs never initialize, prune or delete snapshots. Establish retention and legal holds independently. Schedule supervised consistency checks and maintenance with a separate authorized identity.
5. Keep `IRB_COMPOSE_PROJECT` equal to the deployed project. For a drill, allow memory for the restored data, indexes, intermediate import operations and MariaDB. With `IRB_CHECK_MEMORY_GIB=2`, the database tmpfs is capped at 1 GiB. Increase it only with verified host headroom. For large datasets or limited production resources, run the exercise on a dedicated recovery machine with protected storage and the same approved image. Encrypt swap or disable it and protect host crash dumps.
6. Preserve the original `MAIL_ENCRYPTION_KEY`, `STAFF_TOTP_ENCRYPTION_KEY` and any key versions, identity mappings, private object bindings, session key rotation plan, recovery factors, DNS and provider access, and trusted database CA material in an independently recoverable vault. Keep a protected copy of signed decisions, actual approved attachments and required institutional records. A database dump alone cannot recover encrypted mail or staff factors.

## Run and schedule

Run the first two commands once with only the protected backup environment injected. Confirm the snapshot ID in both receipts and check off-site availability from the recovery host.

```sh
/opt/irb/infra/vps/backup.sh
/opt/irb/infra/vps/restore-check.sh latest
```

The optional systemd examples request a backup every six hours and a weekly isolated validation. They use a shared lock. A lock timeout should trigger investigation. Adjust the schedule, external alerts and recovery objectives to the institution’s policy. Neither timer is installed by the application. On the designated Linux host, after a successful manual exercise and confirmation of resources, run as the authorized administrator.

```sh
cd /opt/irb/infra/vps
install -m 0644 recovery-irb-*.service recovery-irb-*.timer /etc/systemd/system/
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/recovery-irb-*.service /etc/systemd/system/recovery-irb-*.timer
systemctl start recovery-irb-backup.service
systemctl start recovery-irb-restore-check.service
systemctl enable --now recovery-irb-backup.timer recovery-irb-restore-check.timer
systemctl list-timers 'recovery-irb-*'
```

Alert off-host on nonzero exits, missing receipts, old snapshots, insufficient capacity and restore failures. For example, monitor backup age against the six-hour schedule with an agreed grace period. The `latest` drill also rejects snapshots older than 30 hours and timestamps over five minutes in the future. Keep a log of verified snapshot IDs, release revisions, exercise duration, unresolved exceptions and operator review. A timer on the source host cannot report the loss of that host by itself.

## Object storage and full recovery

1. Enable provider-appropriate private object protection and a separately controlled encrypted copy of active uploads and decision files. Use bucket versioning or an approved periodic export, a protected inventory of object keys, versions, hashes and storage bindings, and a documented deletion and legal-hold process. Test restoring individual objects and an entire case to a **new private bucket**. Supabase and S3 object recovery are independent from SQL recovery. Never assume a local certificate cache contains authoritative files.
2. In an incident, freeze intake and outbound jobs. Capture an independent snapshot of the current state if possible. Identify the last known-good release, SQL snapshot, key versions, approved object restore point and pending external operations. Restore into a **new isolated database and storage namespace** under a reviewed incident plan. Never feed a dump into the live database. The disposable validation script intentionally has no promotion command.
3. Compare record counts and case histories against independently retained evidence. Check audit continuity, conflicts, file bindings, checksums, malware verdicts, signed versions, revoked decisions and effective permissions. Reconcile deletions and withdrawals since the snapshot, plus outgoing email, queued AI work, notifications and pending uploads. Prevent replay of already sent messages or paid model calls. Invalidate stale sessions and reset tokens. Never start a normal application worker against an unreconciled copy.
4. Confirm staff access, sensitive-data controls and recovery procedures with synthetic tests. Validate that the restored copy can meet the approved recovery objectives. Obtain operational approval before switching traffic. Preserve the previous environment and evidence under the retention policy until the incident is closed.

## Synthetic tests

Run `python3 infra/vps/recovery-test.py` for checks without provider or application access. For an optional full local exercise, preload the pinned MariaDB image and build `irb-vps-app:review`. Install restic in the test host's path. Run `IRB_RECOVERY_FIXTURES=1 python3 infra/vps/recovery-test.py` on a dedicated test host with local Docker. This creates uniquely named synthetic containers, a temporary local encrypted repository and a disposable restore database. No production secrets or off-site storage credentials are needed. The test intentionally verifies only the local components. Rehearse the configured off-site destination and complete application recovery before launch.
