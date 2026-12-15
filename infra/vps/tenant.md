# Private IRB pilot on a shared Linux host

This profile is for synthetic records. No public port is opened. The only HTTPS entrance is a mode 0600 Unix socket behind two private directories. The portal, application database, upload store, primary scanner and standby are dedicated to IRB. This gives service and account separation on a shared kernel. Host administrators retain control. CPU, hardware, network uplink, disk latency and a host outage remain shared risks.

## Installation record

- Provide a dedicated deploy-irb account with no sudo or shared Docker group, home mode 0700, unique subordinate UID and GID ranges, uidmap, slirp4netns and a lingering systemd user manager. Verify no overlap before allocating subordinate ranges.
- Use verified Docker packages for the Ubuntu release. The IRB-only runtime lives under /opt/irb/docker, root owned and traversable only by root and the deployment group. It contains the CLI, engine, containerd, rootless extras, Buildx and Compose. Link the CLI plugins into the deployment user's private Docker directory. Load a scoped AppArmor userns profile for that root-owned rootlesskit binary only. Keep system Docker and global kernel settings unchanged. Recheck package signatures and refresh these extracted packages during planned maintenance.
- The user manager starts after the private mount. The dedicated ext4 filesystem at /srv/irb-private limits engine data and snapshots to 40 GiB. Mount with nodev,nosuid,noatime. The parent and snapshots directory must be deployment-owned mode 0700. The objects directory must be mode 0700 owned by container UID and GID 1000. Translate these IDs using the actual user namespace. With one contiguous subordinate range, those IDs are the start of each range plus 999.
- Apply limits to the IRB user's slice only. The pilot uses four CPU equivalents, memory high at 12 GiB and maximum at 16 GiB, with at most 4096 tasks. Restrict egress to the host's own global addresses and sensitive internal destinations using manager-specific deny rules. Refresh address rules when networking changes. Retain rootless loopback isolation. No shared reverse proxy, firewall rule or privileged Docker socket is required.
- Enable irb-engine.service in the deployment user's systemd manager. Use a versioned Git archive below ~/releases. Keep the archive parent private. Ensure source directories are traversable and nonsecret build files are readable in the image. ~/current points to the active release.
- Keep ~/private and its edge and keys subdirectories mode 0700. Use a separate private stage.env, database CA and TLS material from stack-db-tls.sh. Generate independent random secrets, a synthetic owner subject and no external database, mail, storage or identity credentials. Set SITE_HOST=irb-stage.test, VITE_APP_ID=irb-private-test, STORAGE_PROVIDER=vps-private and IRB_PRIVATE_DIR to the absolute private directory. The model key is a read-only bind from keys/minimax, container UID 1000 mode 0400, outside Git and build context. Set AI_ENABLED=1 only for approved synthetic work. For offline testing mount an empty file with AI_ENABLED=0. Recreate the app after rotating the file.
- The only supported tenant Compose invocation uses project irb-private, the explicit private environment, compose.yaml followed by tenant.yaml, and profile standby. Never launch another project using this dedicated mount. Build from the reviewed checkout, validate with config -q, then start with --no-build. Fetch the pinned Node test image separately. Export Caddy's public local root certificate from /data/caddy/pki/authorities/local/root.crt to ~/private/edge.crt without installing it system-wide.

## Verification and operations

Run from an SSH session as deploy-irb. The scripts select the user socket and verify their deployment scope.

```sh
cd ~/current/infra/vps
bash tenant-check.sh
bash tenant-flow.sh
# Optional single billable synthetic field suggestion
IRB_PILOT_TEST_AI=1 bash tenant-flow.sh
systemctl --user list-timers 'irb-tenant-*'
journalctl --user -u irb-tenant-check -u irb-tenant-snapshot --since today
```

Enable both tenant timers and install the matching user services. The local journal records failures. No email or external paging service is connected. Do not overlap health verification with the disposable test client. Allow the deletion queue to finish before backup. Never clear authentication limits between tests.

## Backup and restore

The snapshot job uses /opt/irb/age/usr/bin/age and the operator's public recipient at ~/private/snapshot-x.pub. The private identity stays on the operator's workstation outside Git. Keep it in a separate, protected recovery location. The nightly job retains seven encrypted database and object pairs on the IRB filesystem. This local rotation cannot withstand loss of the entire server. The database and files are captured sequentially. Keep the pilot idle during capture. File inventory changes or pending cleanup abort the job.

For a full drill, run tenant-flow.sh with IRB_PILOT_SNAPSHOT_WINDOW=1. When SYNTHETIC_SNAPSHOT_WINDOW appears, start the snapshot service in a second session. Allow the first session to finish cleanup. Copy only the two .age files and SHA256SUMS from the completed timestamp directory to the matching private directory under ~/.config/irb-sa/snapshots on the operator's workstation. Use mode 0700 for directories, 0600 for files. With age, Python 3.11+, the pinned MariaDB image and a local Docker engine, run the following command from the repository.

```sh
python3 -IB infra/vps/tenant-restore.py "$stamp" --fixture
```

Omit --fixture for an ordinary snapshot. The drill decrypts streams into a disposable network-free database, checks database integrity, and verifies object membership, sizes and the hidden .volume-id binding. Fixture mode also compares the recovered attachment bytes. No running database is overwritten. Runtime secrets, private keys and system configuration are outside this data backup.

## Before production

Keep public routing unchanged pending owner approval. Review jurisdiction, hosting and model processing before any real data is placed on this host. Provision independent off-host backup storage, external alert delivery and a production storage policy. Verify restore and failover, validate the live identity and mail providers, rehearse data reconciliation and rollback, and obtain operational approval before routing traffic. The pilot disables issuance, publication, outbound email and external user identities. A standby scanner on the same machine covers engine loss only.
