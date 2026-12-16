# Public IRB preparation workspace

As of 16 December 2026 the public domain uses the Vercel gateway in
[infra/vps/gateway](../infra/vps/gateway/) and a TLS origin on the VPS.
The application serves the frontend and API. TiDB holds the existing records.
Supabase stores private files. The app scans uploads with two independently
updated ClamAV containers. Native sign-in, Resend, Google Workspace and hosted
MiniMax remain external dependencies. Render is suspended.

## Boundaries

* Use non-confidential, de-identified drafts only. Set both IRB_INTAKE_MODE
  and VITE_IRB_INTAKE_MODE to `preparation`. A private PREP reference records
  a draft version only. A separate private ADVR reference records a request
  for feedback on a complete version. Editing the draft invalidates both.
  Prior drafts and receipts never initiate model processing. Keep certificate
  issuance and registry publication off. An advisory
  result cannot authorize research. Require documented institutional authority,
  committee appointment, privacy and transfer review, tested recovery and
  capacity sign-off before considering a change.
* After migration 0029, check the public health response for
  `advisorySubmission=true`, `formalSubmission=false` and
  `certificateIssuance=false`. Setting both intake modes to `draft`
  pauses advisory intake and processing. Existing drafts remain saved.
* In either application flow, complete both stages, open review options and
  acknowledge the non-confidential scope. Local checks run for every request.
  Submission requires explicit consent for two MiniMax assessments of the protocol
  text. Exclude contacts, chat transcripts and files. Do not send draft
  titles to literature providers. Without consent, keep the draft or register a PREP receipt.
  Privacy blocks, unavailable results and interrupted work need owner attention.
  Never retry a potentially billed panel blindly or interpret an outage as a
  rejection. The owner can open AI Swarm Review and share private feedback
  once per current version. The applicant receives an in-app notification.
  The owner cannot review their own request.
* Keep the native-only login setting and build without Supabase browser
  credentials when the project is used only for private storage. Keep the
  active IRB_CERTIFICATE_VOLUME value in the private deployment environment.
  Do not bind a previous deployment’s certificate cache to a fresh database.
  The daily encrypted backup follows the active sealed configuration.
* The IRB account runs rootless Docker. Keep the public and pilot Compose
  projects, credentials, networks and volumes separate. The only public
  origin entry is the scoped TLS socket. Never publish a container port,
  join a shared Docker network, install a host-wide proxy or prune the host.
  Root, kernel, network and power failures remain common across this machine.
* Keep Resend's signed endpoint at
  `https://irb-sa.org/api/email/webhook/resend`. Key access is for sending
  from this domain. The receiver verifies raw bytes and checks the configured
  sender before persisting event IDs. Separate provider teams are preferable
  before sensitive use. Filtering at a receiver cannot prevent a provider
  from dispatching webhooks to another endpoint on the same account.
* Never include protocol text or decisions in service checks. Do not
  substitute a personal token for an approved production AI agreement.
* The forms split files larger than 2 MiB into sequential requests. The app
  binds pending chunks to a user, application and upload ID for five minutes.
  A maximum of 60 MiB is reserved per process. Nothing reaches storage until
  the complete file passes the ordinary checks. The maximum file is 15 MiB.
  Restart interrupted uploads after a deploy. Before adding API replicas,
  provide upload affinity or a protected shared staging area and repeat
  the boundary tests. A single large base64 request can exceed edge limits.

## Release and monitoring

1. Check the release commit, CI, dependency audit, current encrypted backup
   and a restore in an isolated test database. Review schema compatibility
   with both versions. Keep the previous image and edge deployment available.
2. Use a tracked source archive and only public build variables. Mount the
   runtime file read-only for the unprivileged app. Deploy
   [hybrid.yaml](../infra/vps/hybrid.yaml) as project `irb-live` through the
   IRB account's rootless socket. Pin RELEASE to the full tested commit.
   The public gateway is built from its small directory alone. Only that
   deployment receives the private IRB_ORIGIN and IRB_EDGE_TOKEN.
3. Keep repository variable IRB_DEPLOY_TARGET set to `vps`. CI verifies
   main. The previous Render release workflow is disabled for this target.
   VPS releases are operator controlled. Deploying the repository root to
   the public Vercel project would replace the gateway.
4. Install the two irb-live-check user units from infra/vps plus live-check.sh
   under the IRB account. Check `systemctl --user status irb-live-check.timer`
   and the last service result. Every five minutes verify the rootless
   engine, service health, network boundaries, private mount capacity,
   credentials and socket modes, TLS, release, database and uploads.
   GitHub's Runtime readiness monitor independently checks the public route.
5. Confirm the apex, www redirect, static resources, API, preparation boundary,
   synthetic sign-in, reset, AI, private uploads and signed mail events.
   Erase test accounts and check storage deletion completion. During mail
   incidents replay only matching signed events, never the application mail.
6. Check daily encrypted backups independently. The operator Mac must be
   available and logged in. The current bounded copy stops on pending
   deletion, unexpected storage, more than 1,000 files or over 1 GiB.
   Inspect last success and test restoration. Arrange separately controlled,
   always-on backup storage and independent key recovery before real intake.

## Rollback

Use the last verified draft-mode VPS image on the same compatible schema
and restore its RELEASE setting. Recheck public and private readiness. Roll
the gateway back only to a compatible gateway build. Keep signed callbacks
on the canonical domain. The former Render deployment predates the intake
guard. Do not reactivate it as a shortcut. Never roll back live tables over
new writes or use the synthetic pilot as a production database.


## Release checks for 2.8

* Build the public image with VITE_PUBLIC_ANALYTICS_ENABLED=1. Verify a public
  page view, the DNT/GPC exclusions and no events on private or verification
  routes. Visits represent in-memory page sessions. They can include reloads.
* Open the owner overview and compare the waiting queue with applications.
  Legacy decisions missing provenance have a separate count. Check both
  promotion and removal against isolated accounts only. Verify reviewer
  access ends on removal. Keep the admin and owner accounts protected.
* Filter support tickets for institutional participation requests. No request
  confers appointment, endorsement, access to applications or review authority.
* Exercise both drafting routes, the duplicate receipt path, authentication,
  private downloads, deletion and the public verifier with synthetic records.
  For formal workflows use an isolated database. Check local screening on
  submission, separate model opt-in, owner-only details and human decisions.
* Decode the test documents using scripts/verify-qr.py with the output
  directory from scripts/verify-document-generation.ts. Requires pdftoppm,
  Pillow and zxing-cpp. Rejection links require authentication.
