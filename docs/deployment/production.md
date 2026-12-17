# WorkspaceHub Docker and EC2 deployment

Commands run from the repository root unless stated otherwise. Three Ubuntu 24.04
x86_64 EC2 instances share a VPC in Singapore. GitHub builds images and sends only the
configuration and scripts from the release commit through SCP. EC2 pulls images;
it needs neither a Git checkout nor application build tools.

| Host | Runtime directory | Services |
| --- | --- | --- |
| APP | `/opt/workspacehub/app` | Caddy (HTTPS), web, Kong, user, project, communication, document, calendar, notification, notebook-api, notebook-jobs, rag-worker, speech-worker, notebook-qdrant |
| REALTIME | `/opt/workspacehub/realtime` | Caddy (WSS), LiveKit, Egress |
| INFRA | `/opt/workspacehub/infra` | PostgreSQL, Redis, Kafka, topic initializer (Private VPC via APP SSH ProxyJump) |

Notebook AI (`notebook-api`, `notebook-jobs`, `rag-worker`, `speech-worker`, `notebook-qdrant`) is integrated into the 17-image APP release catalog and runs on APP with `ai_internal` network isolation. Database provisioning (`notebook-db-bootstrap`) and schema migrations (`ai-service-migration`) run automatically in the `migration` profile before rolling out AI containers. Keep real env files outside Git.

## Local development

Web and the business applications run on the host; infrastructure, Kong, LiveKit/Egress and all AI processes use backend/docker/compose.yml. Follow [local setup](../development/local-setup.md). Local component env files are separate from production secrets. A full Docker local application setup is deferred.

## Images and GitHub configuration

Production publishes eleven runtime/worker repositories (`workspacehub-web`,
`workspacehub-kong`, `workspacehub-{user,project,communication,document,calendar,notification}-service`,
`workspacehub-ai-service`, `workspacehub-rag-worker`, `workspacehub-speech-worker`)
and six `workspacehub-<service>-migration` repositories (17 repositories total).
`notebook-api`, `notebook-jobs`, and `ai-service-migration` share `workspacehub-ai-service`.
Caddy (`2.10.0-alpine`) and Qdrant (`v1.19.2`) use pinned upstream digests.
Each image uses `sha-<full Git commit SHA>` for its own last build. Unchanged images
retain their previous tags, so one APP release can contain different SHA tags.
Enable immutable SHA tags in Docker Hub;
existing images are reused on retries. Browser `NEXT_PUBLIC_*` values are fixed at
build time, so changing them requires a new commit and build.

Infrastructure and base images retain explicit version/digest pins in source:
PostgreSQL 15.18, Redis 7.4.8, Kafka 4.3.1, Kong 3.9.1, LiveKit 1.13.5, Egress 1.14.1,
Node 22.22.0, Maven 3.9.9 production builder, and Java 21 runtime.

Create the GitHub **production** environment and restrict deployment branches to
`main`. Configure these secrets and variables there:

| Type | Name | Value |
| --- | --- | --- |
| Secret | `DOCKERHUB_TOKEN` | token with image push permission |
| Secret | `SSH_PRIVATE_KEY` | deploy private key accepted by all three EC2 hosts |
| Variable | `DOCKERHUB_USERNAME` | image namespace; must match APP env |
| Variable | `APP_SSH_HOST` | APP public IPv4 or DNS |
| Variable | `INFRA_SSH_HOST` | INFRA public IPv4 or DNS |
| Variable | `REALTIME_SSH_HOST` | REALTIME public IPv4 or DNS |
| Variable | `SSH_USER` | default `ubuntu` |
| Variable | `SSH_PORT` | default `22` |
| Variable | `SSH_KNOWN_HOSTS` | verified OpenSSH known_hosts entries for all three hosts |
| Variable | `NEXT_PUBLIC_API_URL` | browser API base URL, without `/api` |
| Variable | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | public Google browser client ID |
| Variable | `NEXT_PUBLIC_NOMINATIM_URL` | geocoding URL |
| Variable | `NEXT_PUBLIC_ASSET_HOST` | optional asset hostname, without scheme |
| Variable | `SITE_URL` | optional public HTTPS frontend origin; leave unset until a production domain exists |
| Variable | `SITE_INDEXABLE` | `false` by default; enable only for the public production domain |

SEO is currently disabled because no production domain is configured. Leave
`SITE_URL` unset and `SITE_INDEXABLE=false`. Every page remains `noindex` and the
sitemap is empty. See [SEO metadata configuration](../frontend/seo-metadata.md) before enabling
indexing. These two values are embedded in both the web build and the resulting
image environment; changing them requires a new web image/commit. Do not override
them only at container startup or promote a production-indexable image to a preview
host. Trial image builds always leave `SITE_URL` empty and indexing disabled.

Expose public build values at repository level too if PR builds should use them.
Remove obsolete workflow settings `AWS_ROLE_ARN`, `DEPLOY_ARTIFACT_BUCKET`,
`APP_EC2_INSTANCE_ID`, `INFRA_EC2_INSTANCE_ID`, `REALTIME_EC2_INSTANCE_ID`,
`DOCKERHUB_PRIVATE_REPOSITORIES`, and GitHub variable `AWS_REGION`.
The application's `AWS_REGION` remains required. No GitHub OIDC role, SSM command,
artifact bucket, or Parameter Store lookup participates in deployment.

PRs targeting main run lint and trial builds for affected components;
configuration checks always run. Test suites have been removed. PRs never publish or
deploy. Push/merge to main invokes one production coordinator: it reads non-secret
release metadata over SSH, runs selective CI, builds changed images and deploys
only affected hosts in INFRA → REALTIME → APP order. A failed required host blocks
later hosts. Image builds can run alongside INFRA deployment after CI succeeds.
Pushes that only change `docs/**` or Markdown files skip the release; the next code
push still includes them because planning diffs against each host's deployed baseline.

**Release production** on main accepts `services=auto`, `all`, or comma-separated
Compose names, such as `calendar-service,frontend-web`. `auto` reconciles pending
APP changes, `all` builds all 14 APP images (eight runtime and six migration images), and an explicit list rebuilds those
runtime images plus affected migration images. **Deploy infra** and **Deploy realtime**
remain available for manual redeployment of operator env changes. All entrypoints
share one production concurrency group. Normal APP code changes do not deploy
INFRA or REALTIME; their tracked configuration/init-file changes do.
Within those hosts, resolved configuration selects changed containers. LiveKit/Egress
runtime file hashes also trigger recreation of the matching container. Kafka topic
initializer changes rerun the initializer without restarting unchanged databases.

Selection compares each image's last successful source commit, and each host's
configuration commit, against the requested commit. Failed or manually omitted
changes remain pending for the next automatic release. Missing Git history expands
the affected scope rather than silently skipping changes. SSH failures or corrupt
metadata fail planning. Production preflight requires SSH access to all three hosts.
Rerunning an older workflow cannot downgrade a newer deployed commit; use the
latest main workflow, or the explicit APP rollback command when rollback is intended.
The first release on a host bootstraps that host; a legacy single-tag APP release
is converted automatically and its existing image references are checked first.

## Host preparation and SSH

Install Docker from its official Ubuntu repository, Compose v2, Python and tools
on each host using an administrative SSH session:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl python3 python3-venv util-linux openssh-server
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo 'deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable' | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker ssh
sudo install -d -m 700 /opt/workspacehub/app /opt/workspacehub/infra /opt/workspacehub/realtime
sudo python3 -m venv /opt/workspacehub/venv
sudo /opt/workspacehub/venv/bin/python -m pip install python-dotenv==1.2.1
docker compose version
```

Install the common deploy public key in `ubuntu`'s `~/.ssh/authorized_keys` on all
hosts. Use directory mode 700 and file mode 600. The private key stays on your
machine and in the GitHub secret. The deploy account must have noninteractive sudo
for the installer and its Docker/file operations. On the standard Ubuntu AMI,
verify `sudo -n true`; provision a dedicated, reviewed sudoers rule if necessary.
The installer runs as root and creates root-owned mode-600 env files and private
logs. This deploy key therefore grants administrative deployment access.

Private Docker Hub images: authenticate **once on APP under the root account that
runs the installer**, with a pull-only token entered at the prompt:

```bash
sudo docker login --username YOUR_DOCKERHUB_USERNAME
```

Public images do not require host login. Tokens are not read from Parameter Store.

Verify each host key fingerprint against an independent trusted source such as
the EC2 console/administrative session (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`).
`ssh-keyscan` only collects keys; compare fingerprints before trusting its output.
Put verified entries in local known_hosts and GitHub `SSH_KNOWN_HOSTS`. Nondefault
ports use `[hostname]:port` entries. The helper sets `StrictHostKeyChecking=yes`,
key-only batch authentication, connection timeouts and keepalives, and fails on
unknown/changed keys. See [OpenSSH](https://man.openbsd.org/ssh).

Security Groups must allow the configured SSH port (TCP 22 by default) from the
GitHub-hosted runner. Runner IPs change; allowing only your personal IP is
insufficient. Maintain a suitable runner IP allowlist, or use a runner with fixed
egress if your network policy requires stable addresses. Permit your administrative
IP separately. All hosts also need outbound registry and package access.

APP needs its application S3 instance-role permissions independently of GitHub.
Keep bucket `workspacehub-s3` and APP `AWS_REGION=ap-southeast-1`. EC2's default SDK
credential chain can use the instance profile; IMDSv2 tokens should be required
with response hop limit 2 for bridge containers. Verify bucket access inside an
application container. REALTIME needs S3 access if future Egress jobs write there.
Deployment does not modify bucket data or require an artifact bucket.

## Operator-managed env files

Create and edit these ignored local files. Do not commit them, upload them to GitHub,
or include them in a deployment bundle.

| Local file | EC2 file |
| --- | --- |
| `deploy/prod/app/.env` | `/opt/workspacehub/app/.env.production` |
| `deploy/prod/infra/.env` | `/opt/workspacehub/infra/.env.production` |
| `deploy/prod/realtime/.env` | `/opt/workspacehub/realtime/.env.production` |

| Role | Required env names |
| --- | --- |
| APP | `DOCKERHUB_USERNAME`, `INFRA_PRIVATE_HOST`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `NOTEBOOK_POSTGRES_PASSWORD`, `APP_DOMAIN`, `API_DOMAIN`, `FRONTEND_URL`, `JWT_SECRET_KEY`, `AWS_REGION`, `AWS_S3_BUCKET_NAME`, `GOOGLE_CLIENT_ID`, `LIVEKIT_URL`, `LIVEKIT_PUBLIC_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `MAIL_HOST`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, 16 directional `*_TO_*_KEY` variables (`PROJECT_TO_USER_KEY`, `COMMUNICATION_TO_USER_KEY`, `DOCUMENT_TO_USER_KEY`, `CALENDAR_TO_USER_KEY`, `NOTIFICATION_TO_USER_KEY`, `AI_TO_USER_KEY`, `PROJECT_TO_COMMUNICATION_KEY`, `COMMUNICATION_TO_PROJECT_KEY`, `PROJECT_TO_DOCUMENT_KEY`, `DOCUMENT_TO_PROJECT_KEY`, `PROJECT_TO_NOTIFICATION_KEY`, `CALENDAR_TO_COMMUNICATION_KEY`, `AI_TO_PROJECT_KEY`, `AI_TO_CALENDAR_KEY`, `AI_TO_COMMUNICATION_KEY`, `COMMUNICATION_TO_AI_KEY`), `CALENDAR_DOCUMENT_SERVICE_KEY`, `AI_GATEWAY_KEY`, `AI_DOCUMENT_SERVICE_KEY`, `RAG_SERVICE_KEY`, `MEETING_STT_SERVICE_KEY` |
| INFRA | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `INFRA_BIND_HOST`, `KAFKA_ADVERTISED_HOST` |
| REALTIME | `INFRA_PRIVATE_HOST`, `LIVEKIT_URL`, `LIVEKIT_PUBLIC_IP`, `LIVEKIT_DOMAIN`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_WEBHOOK_URL` |

All 21 service/caller keys (`*_TO_*_KEY`, `CALENDAR_DOCUMENT_SERVICE_KEY`, `AI_GATEWAY_KEY`, `AI_DOCUMENT_SERVICE_KEY`, `RAG_SERVICE_KEY`, `MEETING_STT_SERVICE_KEY`) and `NOTEBOOK_POSTGRES_PASSWORD` must be at least 32 characters and **distinct** from each other. Optional APP names: `AWS_CLOUDFRONT_URL`, `TRUSTED_PROXY_CIDRS`, `KONG_BIND_HOST` (`127.0.0.1`), `KONG_PORT` (`8000`), `MAIL_FROM`, `MAIL_PORT` (`587`), `MEETING_RECORDING_ENABLED`, `MEETING_RECORDING_MAX_CONCURRENT`, `AWS_S3_USE_IAM_ROLE` (`true`), `LIVEKIT_RECORDING_TEMPLATE_URL`, `LIVEKIT_EGRESS_WEBHOOK_URL`, `LIVEKIT_EGRESS_HEALTH_URL`, `CONVERSATION_AI_ENABLED`, `MEETING_SUMMARY_ENABLED`, `VOICE_TRANSCRIPTION_ENABLED`, `MEETING_MEDIA_HOSTS`, `WEB_PUSH_ALLOWED_HOSTS` (defaults in `deploy/prod/app/compose.yml` to `fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,.push.apple.com,.notify.windows.com`). Optional REALTIME names for Egress S3: `AWS_S3_BUCKET_NAME`, `AWS_REGION` (uses EC2 IAM Role by default).

`MEETING_RECORDING_MAX_CONCURRENT` defaults to `3` locally and in production.
Verify Egress capacity for three simultaneous rooms or lower this limit before deployment. Each room
shares one recording. Requests above capacity wait in PostgreSQL in arrival order.
Keep the meeting tab open while waiting. Only media after recording starts is saved.
The APP defaults use https://${APP_DOMAIN}/recording-template and the regional S3
host for the configured bucket. Check explicit overrides when changing domains or buckets.
A confirmed Egress completion releases the slot while the
file is verified, recovered, or assembled. Set this limit in the APP
`.env.production` to match the available workers and verify simultaneous
RoomComposite recordings on REALTIME. LiveKit distributes recording jobs across
workers connected to the same Redis. [LiveKit Egress sizing](https://docs.livekit.io/transport/self-hosting/egress/#ensuring-availability)

Before deploying the Calendar/Document security update, provision a **separate**
`CALENDAR_DOCUMENT_SERVICE_KEY` of at least 32 random characters in the APP operator
env. It is required by both Compose and runtime preflight; the old shared internal
key is no longer accepted for Calendar document authorization. Document Service
optionally accepts `CALENDAR_DOCUMENT_SERVICE_KEY_PREVIOUS` during key rotation.
Deploy the receiver and caller together (or update Document first, then Calendar).
For Notebook AI, optional `AI_GATEWAY_KEY`, `AI_DOCUMENT_SERVICE_KEY` and
`AI_DOCUMENT_SERVICE_KEY_PREVIOUS` are forwarded to Kong/Document; configure matching
keys in the separate AI stack before enabling it. Do not reuse Calendar/legacy
keys, publish internal endpoints, or copy local runtime secrets into Git. The new
AI stack is not yet part of the production image/release catalog.
Generate valid VAPID keys with your notification service's web-push dependency.
Match backend Google client ID to the frontend build variable.

Use dotenv `NAME=value` syntax, quoting special characters. The pinned
[python-dotenv parser](https://github.com/theskumar/python-dotenv) reads the file
without shell execution or `${...}` expansion. Malformed, missing, empty required,
multiline and NUL-containing values fail validation. Do not put `IMAGE_TAG` or
`PREVIOUS_IMAGE_TAG` or any `*_IMAGE_TAG` in this file. The renderer derives the percent-encoded DB
password and writes `.env.runtime` plus LiveKit/Egress runtime configs at mode 600.
It never writes `.env.production`.

From PowerShell, use your verified known_hosts file and deploy key. Replace all
placeholder hosts before running. Upload into the SSH account's home, then install
the destination privately and remove the temporary file:

```powershell
$DeployKey = "$env:USERPROFILE\.ssh\workspacehub_deploy"
$KnownHosts = "$env:USERPROFILE\.ssh\known_hosts"
$DeployUser = "ubuntu"
$DeployPort = "22"
$AppHost = "APP_PUBLIC_IP_OR_DNS"
$InfraHost = "INFRA_PUBLIC_IP_OR_DNS"
$RealtimeHost = "REALTIME_PUBLIC_IP_OR_DNS"

ssh -i $DeployKey -p $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" "${DeployUser}@${AppHost}" 'umask 077; mkdir -p ~/.workspacehub-env; chmod 700 ~/.workspacehub-env'
scp -i $DeployKey -P $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" deploy/prod/app/.env "${DeployUser}@${AppHost}:.workspacehub-env/app.env"
ssh -i $DeployKey -p $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" "${DeployUser}@${AppHost}" 'sudo -n install -o root -g root -m 600 ~/.workspacehub-env/app.env /opt/workspacehub/app/.env.production && rm ~/.workspacehub-env/app.env'

ssh -i $DeployKey -p $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" "${DeployUser}@${InfraHost}" 'umask 077; mkdir -p ~/.workspacehub-env; chmod 700 ~/.workspacehub-env'
scp -i $DeployKey -P $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" deploy/prod/infra/.env "${DeployUser}@${InfraHost}:.workspacehub-env/infra.env"
ssh -i $DeployKey -p $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" "${DeployUser}@${InfraHost}" 'sudo -n install -o root -g root -m 600 ~/.workspacehub-env/infra.env /opt/workspacehub/infra/.env.production && rm ~/.workspacehub-env/infra.env'

ssh -i $DeployKey -p $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" "${DeployUser}@${RealtimeHost}" 'umask 077; mkdir -p ~/.workspacehub-env; chmod 700 ~/.workspacehub-env'
scp -i $DeployKey -P $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" deploy/prod/realtime/.env "${DeployUser}@${RealtimeHost}:.workspacehub-env/realtime.env"
ssh -i $DeployKey -p $DeployPort -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KnownHosts" "${DeployUser}@${RealtimeHost}" 'sudo -n install -o root -g root -m 600 ~/.workspacehub-env/realtime.env /opt/workspacehub/realtime/.env.production && rm ~/.workspacehub-env/realtime.env'
```

Check `$LASTEXITCODE` after every command; stop if it is nonzero. Later env changes
use this same procedure followed by the affected deployment workflow. Ordinary
releases retain the files already on EC2.

## Networking and first deployment

Use private IP/DNS for cross-host traffic. APP `INFRA_PRIVATE_HOST` and INFRA
`KAFKA_ADVERTISED_HOST` point to INFRA; `INFRA_BIND_HOST` is its private interface IP.
APP's `LIVEKIT_URL` points to REALTIME privately; `LIVEKIT_PUBLIC_URL` is reachable
by browsers. REALTIME's `LIVEKIT_URL` is its local/private WebSocket URL and
`LIVEKIT_PUBLIC_IP` is its public ICE address. Use webhook URL
`http://<APP_PRIVATE_HOST>:8000/api/meetings/livekit/webhook` (adjust Kong port).
LiveKit/Egress share INFRA Redis and use host networking.
For recording, set `LIVEKIT_EGRESS_HEALTH_URL=http://<REALTIME_PRIVATE_HOST>:9090/`
in APP and set `LIVEKIT_EGRESS_WEBHOOK_URL` to the webhook URL above.

| Security group | Inbound rule |
| --- | --- |
| All three | SSH port from authorized administrators and runner egress |
| APP | TCP 3000/8000 from intended clients during IP testing; later proxy 80/443 |
| APP | TCP 8000 from REALTIME for signed webhooks |
| REALTIME | TCP 443 from `0.0.0.0/0`: browsers open the `wss://<LIVEKIT_DOMAIN>` signaling socket through Caddy. If this is limited to one IP, every other user fails with "could not establish signal connection" |
| REALTIME | TCP 80 from `0.0.0.0/0` for Caddy's Let's Encrypt HTTP challenge and renewals |
| REALTIME | TCP 7881 fallback and UDP 7882 media from `0.0.0.0/0` (TCP 7880 direct signaling only when no Caddy/TLS proxy is used) |
| REALTIME | TCP 7880 from APP for server API calls and TCP 9090 from APP for Egress health |
| INFRA | TCP 5432 from APP only |
| INFRA | TCP 6379 from APP and REALTIME only |
| INFRA | TCP 9092 from APP only |

Do not expose backend ports 8081–8086, Kong Admin 8001/8444, Egress health/metrics
9090/9091, or database/cache/broker ports publicly. Redis/Kafka private plaintext
listeners require VPC isolation. Browser camera/microphone and web push require a
secure context; configure domains/TLS and Google origins/S3 CORS for full testing.

1. Prepare hosts, Docker Hub, SSH keys/verified host keys, security groups and the
   GitHub environment; install the parser and operator env on all hosts.
2. Merge into main. An early automatic APP release fails if INFRA is not ready.
3. Dispatch **Deploy infra** on main; verify databases, Redis, Kafka and topics.
4. Dispatch **Deploy realtime** on main; verify signaling, ICE and webhook access.
5. Dispatch **Release production** on main, or push a new main commit. CI must pass
   before selected images publish and the APP configuration is sent by SCP. A new
   APP host requires GitHub Actions to build all 14 images; later releases build
   only affected images. The host pulls the images and does not build them.
6. The host verifies SHA-256 before extraction, acquires its deployment lock, renders
   runtime env, pulls selected images, runs selected migrations, rolls out selected
   APP containers and checks their health/readiness. Bootstrap runs all six
   migrations. Success records `.release-state.json`, `.image-tags.env` and a private
   resolved configuration snapshot. These runtime files must not be committed.

SCP/SSH/host-key/checksum failures fail the workflow. Installer output stays in a
root-owned `deployment.log.*` on the affected host, avoiding secret-bearing provider
errors in GitHub logs. A SHA bundle contains only allowlisted Compose/templates,
runtime scripts and INFRA init files from that commit, including no env files.

## Migrations, rollback and verification

Four Prisma runners use `migrate deploy`. User/project SQL runners order filenames,
record checksums, lock migration sessions and transact each file. The two existing
project V20 files retain separate filename identities. Changed applied files fail.
Migration failure prevents rollout; partial database progress is retained. Spring
production validates its schema instead of generating it.

For existing databases created by `db push`, Hibernate update or manual SQL, review
and reconcile the migration baseline after backing up and comparing actual schemas.
Never automatically reset/baseline populated databases or accept data loss. Postgres
init runs only on empty volumes; new databases require an administrative operation.

APP rollback restores `.previous-state.json`, `.previous-compose.yml`,
`.previous-env.runtime` and the previous tag/effective-configuration snapshots.
It pulls the previous selected images and recreates only the containers touched
by that release, then checks health. It leaves
the current operator `.env.production` intact. A failed candidate keeps the workflow
failed even after successful rollback. The first release has no previous version.

```bash
sudo bash /opt/workspacehub/app/scripts/rollback.sh
```

Rollback does **not** reverse database migrations. Use backward-compatible
expand/contract migrations for safe application rollback; breaking schema changes
need coordinated maintenance. Retain current/previous images and private env
snapshots. INFRA/REALTIME do not implement automatic data rollback.
Never run `docker compose down -v` in production unless intentionally deleting data.

Check the affected host using `.env.runtime`; APP also reads its per-image tags:

```bash
cd /opt/workspacehub/app
sudo bash -c 'docker compose --env-file .env.runtime --env-file .image-tags.env -f compose.yml ps; bash scripts/health-check.sh'
cd /opt/workspacehub/infra
sudo docker compose --env-file .env.runtime -f compose.yml ps
cd /opt/workspacehub/realtime
sudo docker compose --env-file .env.runtime -f compose.yml ps
```

Use the same Compose flags for private logs and infra readiness checks. Verify login,
WebSockets, meeting join, S3 upload and calendar notifications on the actual hosts.
The recording worker adds no recording-start business API.

Local/CI configuration verification on Linux:

```bash
python3 -m venv .tmp/deploy-checks
source .tmp/deploy-checks/bin/activate
python3 -m pip install -r deploy/scripts/requirements.txt PyYAML==6.0.3
bash deploy/scripts/validate-config.sh
```

Checks create a disposable fake env shared by all Compose validations, remove it
on exit, and cover Compose contracts, image pins, migration configuration, YAML, shell,
Python syntax and actionlint. Only designated Dockerfiles and
deployment configurations are scanned for unsafe image/command patterns.
Node lint remains advisory because of existing lint debt; builds and deployment
checks are required. Production/migration Docker targets are built during CI.

Pinned image upgrades require release-note review, exact version/digest edits,
configuration/build checks and data backups before merging. Relevant INFRA/REALTIME
changes now deploy automatically on main; the manual workflows remain available.
PostgreSQL major upgrades need dump/restore or a planned `pg_upgrade`; reverting an
image does not reverse stateful changes.
