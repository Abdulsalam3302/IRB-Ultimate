# Linux deployment plan for irb-sa.org

**Review candidate · 12 December 2026.** No purchase, DNS change or production migration is implied by this directory. The current public service stays on its existing hosts until owner approval and a verified handover. The owner handles NCBE registration. This deployment holds issuance and public registry publication off. An AI result cannot grant or refuse ethics approval.

For the shared host, follow the [private SSH-only pilot](tenant.md). The commands below describe the separate standalone deployment.

## What to order

For a single initial site, ask for a monthly Saudi-hosted Linux VPS with **8 vCPUs, 24 GB RAM and 300 GB NVMe** or more. Use a clean Ubuntu Server 24.04 LTS x86-64 image, a dedicated public IPv4, provider firewall, SSH public-key support, emergency console and a documented upgrade path. Check backup and support locations, bandwidth overage, renewals and cancellation in writing. Allow extra RAM for a second scanner and a full Supabase installation. At 24 GB keep builds, restores and heavy processing apart and measure peak memory before enabling the standby. For the full stack under concurrent workloads, start at 32–48 GB or isolate storage on another host after benchmarking.

The [Saudi Cloud-Core SA offer](https://exahost.sa/en/ksa-vps-offers/) is a sizing reference at SAR 620 monthly before VAT with a 500 GB bandwidth allowance. Obtain a binding quote and confirm the physical region and handling of data and keys. At the price shown by the owner, the [Contabo Cloud VPS 16](https://contabo.com/en/vps/cloud-vps-core-16/) is well sized for a temporary synthetic pilot. The selected EU region leaves a transfer decision open. Use monthly terms, included 500 GB SSD and the clean Linux image if rehearsing there. A production region decision should cover uploads, metadata, DNS and support logs, backups, AI processing, mail and subprocessors. See [SDAIA transfer regulation, including Article 7](https://dgp.sdaia.gov.sa/wps/portal/pdp/knowledgecenter/details/RegulationonPersonalDataTransferOutsidetheKingdom). Local hosting alone cannot establish compliance. Obtain the controller's assessment of applicable research, health and institutional rules before moving personal data.

## Service ownership

| Component | First configuration | Expansion trigger |
| --- | --- | --- |
| Edge | Caddy terminates HTTPS, redirects www, sets one trusted proxy hop, limits request size and compresses fingerprinted assets | Add a reviewed upstream proxy only after configuring trusted address ranges and testing real client IPs |
| Frontend and API | Single Node 24 service including built React application, authentication, jobs and bounded Chromium PDF generation | Separate resource-heavy jobs behind leases and shared concurrency controls before adding replicas |
| Records | Private MariaDB 11.8, verified TLS, durable volume and fixed credentials | Move to a separately managed, backed-up database when CPU, I/O or availability requires it |
| Files | Private Supabase Storage over HTTPS with origin and bucket recorded on each upload | Optional [self-hosted Storage](#separate-supabase-storage) after integrity and recovery checks |
| Scanning | Private ClamAV with update checks, signature freshness and an optional second engine | Use a second failure domain when host-level resilience is required |
| AI | Disabled in staging. Owner can run an explicit synthetic check. Set provider, model, daily budgets, concurrency and provider spend cap before activation | Budget or latency alerts, no automatic transfer to another processor |
| Mail | Disabled in rehearsal. Keep Google MX for inbound mail, Resend for approved notifications, existing encrypted outbox and authenticated webhooks | Increase limits only after measuring demand, failures and retry delays |
| Recovery | Encrypted off-host restic database copies every six hours and weekly isolated restore tests when timers are installed | Add continuous logs or managed point-in-time recovery if the accepted data-loss window is shorter |
| Operations | GitHub review and CI, a manually selected revision, external readiness monitor, host and backup alerts | Add an independent second node and documented failover when recovery objectives require them |

Use Docker Compose and one Caddy instance for the first release. [Coolify](https://coolify.io/docs/get-started/installation) is optional. If a team needs its GUI, test it first on a separate management host, restrict access to a private administrative network and assign a single service responsibility for web ports, routing and TLS. Never give a public dashboard or untrusted PR runner the production Docker socket. Keep only one deployment controller per workload.

## Reproducible synthetic pilot

Use a clean checkout of the exact reviewed commit. Use a local Docker Engine with current Compose, OpenSSL, Git, Python 3.10+ and curl. The pilot generates random private material outside the checkout and uses an isolated DB, a local CA and an unreachable test bucket. It binds only to 127.0.0.1. It never changes the system trust store. The ClamAV container downloads signatures on first startup.

```sh
pilot="$HOME/irb-synthetic-pilot"
python3 -I infra/vps/stack-check.py
python3 -I infra/vps/pilot-check.py
python3 -I infra/vps/pilot.py init "$pilot"
python3 -I infra/vps/pilot.py up "$pilot"
python3 -I infra/vps/pilot.py check "$pilot"
python3 -I infra/vps/pilot.py down "$pilot"
```

The check expects HTTP 200 for the home page, sign-in page, health and database. It also requires HTTP 503 for the deliberately missing storage dependency and 404 for the disabled local file route. Only the synthetic pilot expects those first storage checks to fail. A public launch requires HTTP 200 and `{"ready":true}` for `/api/uploads/ready`, a clean upload/readback/deletion, third-party denial and a harmless antivirus test. Down stops only this pilot and retains its labeled volumes. Keep the private directory for reuse. Never run an indiscriminate Docker prune.

## Host preparation and release

On a fresh Linux VM, run `python3 -IB infra/vps/host-preflight.py --pilot` before the private drill. Repeat without `--pilot` before public deployment. Add `--data-path /existing/docker/mount` for a separate Docker filesystem. This is a read-only inventory of capacity, listeners, local CLI support and recovery tooling. Check the actual engine, firewall, DNS, backups and health separately. Provision missing software before retrying.

1. Confirm the provider account has MFA and recovery access. Install a dedicated SSH public key, verify the server host fingerprint through the provider console, test a second key-only session, then restrict SSH to the operator network. Set the provider firewall and host forwarding rules. Permit only 80/443 publicly. Verify IPv6 as well. Enable security updates, time sync and reboot notifications. Encrypt volumes and secure swap. Keep private backups outside the VM account.
2. Install the [Docker Engine and Compose plugin](https://docs.docker.com/engine/install/ubuntu/). Use a trusted root-owned checkout under `/opt/irb`. Check GitHub CI, the owner's approved commit and a clean tree. Retain the previous image and recovery point. Do not automatically pull code from a branch on boot.
3. Create `/etc/irb` mode 0700. Copy `env.example` to `/etc/irb/irb.env` mode 0600. Run `infra/vps/stack-db-tls.sh /etc/irb/db-tls-v1` once and set `DB_TLS_DIR`. Keep keys out of Git and build variables. Reissue into a new directory, test trust and recreate DB and app together before the one-year leaf certificate expires. Alert 45 and 15 days ahead.
4. Preserve the existing application ID, verified owner subject, authenticators, staff encryption key, outbox encryption key, user IDs, identity issuers and session policy. Use separate random URL-safe DB passwords. Never substitute a new encryption key for an encrypted production database. Use separate tagged images for every release. Set `RELEASE` to the exact full Git commit. Confirm `DATABASE_URL` is empty for the bundled database. An external URL redirects **automatic migrations at startup** and needs a different recovery plan.
5. Keep the rehearsal private. Run `config -q` with a minimal environment. Expanded configuration and Docker inspection can contain credentials. Use the same files, project name and optional profiles throughout each operation. The example below only validates and builds.

```sh
cd /opt/irb
irb_compose() {
  env -i PATH="$PATH" HOME=/root docker --host unix:///var/run/docker.sock compose \
    --project-name irb-vps --env-file /etc/irb/irb.env -f infra/vps/compose.yaml "$@"
}
irb_compose config -q
irb_compose build app clamav
```

6. Start only `db clamav` with `irb_compose up -d --no-build --wait db clamav`. Restore an approved consistent database copy into the intended database **before** starting the app. Verify schema history, counts, foreign keys, IDs, file bindings, erasure jobs and audit continuity. Use synthetic data until processing approval. Never start an old and a new app against independent writable copies. Even a private app can run background jobs. Keep live storage keys and outbound credentials off any rehearsal copy.
7. For optional standby use `--profile standby` before the Compose command, set `CLAMAV_FALLBACK_HOST=clamav-fallback` and allow time for both signature databases. Verify engine freshness and test a primary outage. Both engines share the physical host. Never disable scanning to clear a warning.
8. Start the approved rehearsal with `irb_compose up -d --no-build --wait --wait-timeout 960`. Verify health, session privacy, proxy headers and the file lifecycle. Before any public switch, rehearse [recovery](recovery.md), including the independent storage copy. Exercise English and Arabic sign-in, forms, structured AI, human review, conflicts, appeals, documents and mail using approved test addresses. Verify receipt in the destination inbox, reset link use, signed webhooks, failures, duplicate suppression and delivery after restart. Review the email contents and attachment policy with the controller.
9. Exercise the actual server using synthetic sessions over expected peaks, uploads, worker restarts and bounded bursts. Record p50/p95/p99 latency, non-rate-limit failures, saturation, DB queue, disk latency, PDF queue, signature age and mail/AI queue age. Set service targets ahead of the run. Reserve at least 25% measured memory and disk headroom and alert on disk, CPU saturation, outbox and certificate problems. Keep builds and backups separate from load tests. A single node has downtime during failure and some upgrades.
10. Only after owner approval, isolate writers, settle in-flight work and complete the final backed-up sync. Recheck object checksums, row counts, migration state and open jobs. Set `SITE_HOST=irb-sa.org`, `SITE_TLS` to the certificate contact email for public ACME, `BIND_IP=0.0.0.0`, ports 80/443, and rebuild with the final origin. Switch just the approved web DNS records, including www and any applicable AAAA records. Preserve Google MX, SPF, both DKIM selectors, DMARC, Resend return path and verification records. Verify TLS from outside and confirm the exact revision and host. Enable one mail sender only, ensure `/api/email/webhook/resend` verifies signed events and recheck inbox placement. Run an owner AI check and a synthetic stage and upload before incremental admission. Keep restricted institutional features disabled.
11. Set GitHub repository variable `IRB_DEPLOY_TARGET=vps` before merging the transition when retiring the legacy pipeline. Pause concurrent releases and provider-native auto-deploys during the cutover. The value skips the Render/Vercel workflow and selects public VPS health checks. This does **not** install code on a VPS. A blank value or `render-vercel` keeps the existing workflow. Verify provider settings, scheduled monitor and external alerts after the handover. Retain the previous host in maintenance until the recovery window closes.
12. On failure, freeze writes and outgoing jobs, collect safe diagnostics and check which database owns the last confirmed write. Roll back to the previous image only for a compatible schema. If any new writes occurred, reconcile them and all file, decision, email and deletion events before redirecting traffic. Verify recovery with an independent operator. DNS reversal alone cannot reconcile data.

## Separate Supabase Storage

The portal uses MySQL-compatible SQL, Drizzle migrations and MariaDB transactions. Supabase PostgreSQL holds its own Storage metadata. Never import portal SQL into PostgreSQL. Preserve existing Supabase Auth explicitly while staging private files on a separate project.

- Review the [official Docker instructions](https://supabase.com/docs/guides/self-hosting/docker) and [server key guidance](https://supabase.com/docs/guides/self-hosting/self-hosted-auth-keys). The optional overlay was checked with [self-hosted/v0.8.6](https://github.com/supabase/supabase/tree/d65dacdb74d173f73839c98c09d74ddcc88a6502/docker). Obtain that commit outside the portal checkout. Check the full release, including images, for security updates before installation. Pin reviewed image digests. For a new upstream version review the diff and update the sample hashes intentionally.
- Run `python3 -I infra/vps/check-storage-stack.py /path/to/supabase/docker` on the unmodified official release files. This tests Compose layout only. Use encrypted Linux storage, private environment files and independently generated secrets. Use the official bootstrap for **configuration only**, with public origin `https://files.irb-sa.org`, Auth endpoint ending in `/auth/v1` and all signups disabled. Do not start upstream defaults, expose the dashboard or print secrets. Keep the upstream project private and independent.
- Create an internal Docker network named `irb-vps-file-ingress`. Add `-f /opt/irb/infra/vps/supabase.private.yaml` after upstream `docker-compose.yml` in every files project command. Use project `irb-files`. Check effective ports, volume permissions, logs, required external calls, health and resource limits. The portal override `-f infra/vps/storage-edge.yaml` joins just Caddy to that network. Caddy allows the Storage route family and two GET-only Auth checks used by the probe. Dashboard, database ports and general Auth routes stay private. Validate TLS, normalized paths, redacted logs and path restrictions externally before enabling this hostname. Public signed downloads must resolve to a trusted HTTPS address. Confirm outbound DNS and routing from the app, including public-IP hairpin support. Retain the egress guard.
- Follow the [private bucket procedure](../../docs/supabase-storage-activation.md) with an independent project and no public or user object policies. Keep `SUPABASE_URL` and `SUPABASE_SECRET_KEY` bound to original identities. Set `SUPABASE_STORAGE_URL` and a distinct `SUPABASE_STORAGE_SECRET_KEY` together. Inject `SUPABASE_STORAGE_PUBLISHABLE_KEY` only into the independent operator probe. Never give a privileged key to a browser. Use an isolated synthetic identity from the storage project to validate RLS. Test unsigned and cross-user refusal directly at the gateway as well as at the edge. A proxy denial alone does not verify RLS.
- Preserve the old store. Inventory both bound and legacy rows, unreferenced objects, deletion holds, outstanding jobs, certificates and any local fallback files. Freeze writes and reconcile pending deletion jobs. Copy verified objects with the same keys, compare byte lengths and SHA-256, reconcile each database binding in a reviewed migration and validate a full rollback mapping. The VPS refuses to sign a mismatched or missing binding. No automatic rebinding or object deletion is performed. Account deletion retains its original Auth issuer.
- Coordinate consistent backups of Supabase PostgreSQL, object contents, keys, Caddy state and the application database. Independently restore each and verify their associations and deletion history. Backup timers in this directory only protect the bundled MariaDB. Test attribution, retention, erase requests and signed-link expiry before moving any real data.

## Existing services while evaluating

The hosted frontend stays in service until the approved cutover. The candidate uses [short-lived Vercel access via GitHub OIDC](https://vercel.com/docs/oidc/policies). Restrict the deploy command to the IRB project, repository and owner IDs, the exact `deploy.yml` workflow on `refs/heads/main` and the two release events. The repository needs the Vercel team and project IDs. The candidate ignores personal tokens and their expiry date. The older rotation helper applies only to the pre-OIDC release. A manual run defaults to checking both providers without a rollout. Automatic deployment requires successful push CI for the current main commit. Review the draft before merging. After the first supervised release, retire the unused GitHub token and expiry variable. At VPS cutover set `IRB_DEPLOY_TARGET=vps` and retire the Vercel policy after the rollback window.

Confirm the AI key type before payment. MiniMax subscription access and standard pay-as-you-go balance are separate. Use a dedicated server-side key with a budget, then run the explicit synthetic check. Keep sensitive documents out of unapproved external providers. No production credential or customer data belongs in the pilot.
