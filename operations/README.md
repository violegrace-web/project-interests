# Project Interests service operations

These assets prepare the independent `service/` API and online UI for PostgreSQL and HTTPS hosting. They do not deploy Hebron, use its database, replace frozen V6 financial authority, register a payment provider, or enable financial issuance. **The future ambition is five million simultaneous users, not merely registered accounts. That capacity is unproved. The current scope is a sound small deployment that can use compatible free hosting for a preview, or move to suitable future hosting.** See [HOSTING-OPTIONS.md](HOSTING-OPTIONS.md) for checked free-plan limits.

The Compose stack is a runnable single-host starting point; it is not a high-availability or five-million-concurrent deployment. Real-money production requires suitable compute, PostgreSQL recovery, encryption, offsite backups and tested failure handling. Select a hosting service that runs ordinary Node containers and supports PostgreSQL connections, outbound HTTPS to OIDC/provider endpoints, secret storage, TLS, durable storage, monitoring and restricted administration. A free worker platform without PostgreSQL TCP access or adequate memory is not an equivalent deployment.

## Prerequisites and secrets

Use Docker Engine/Compose and Node 22+ for the operator scripts. There is no cloud account, domain, identity tenant or approved payment/issuance account supplied by this repository.

From this directory:

```sh
cp .env.production.example .env.production
node generate-secrets.mjs
```

Replace the example domain and identity settings. Use a real HTTPS OIDC issuer, its actual JWKS URI, the API audience and a registered public browser client. Register exact `https://YOUR_DOMAIN/auth/callback` and post-logout origin with the identity provider; enable Authorization Code with PKCE, verified email and the required API audience. Do not grant wildcard redirect URIs. Client IDs are public; provider/admin credentials are not browser configuration.

The secret generator never overwrites existing files or prints secret contents. On POSIX it creates a private directory and readable secret files so the nonroot container can read mounted files. On Windows, enforce host-user-only ACLs on `secrets/`. For production inject secrets from the hosting secret manager instead. Keep independently protected copies of the idempotency encryption key and backup encryption key; a PostgreSQL dump alone cannot recover either. Do not rotate the idempotency key until the service supports reading old encrypted replay records. Rotate database passwords through PostgreSQL and the secret store together; editing the initial files does not alter existing roles.

Pin the reviewed Node/PostgreSQL/Caddy base images and published application/proxy images by digest in `.env.production`. Tags in the example are development build inputs, not a frozen release. Generate an SBOM and scan the images and dependency locks; store the reports with the release revision.

## Build and start

```sh
docker compose --env-file .env.production config --quiet
docker compose --env-file .env.production build api proxy
docker compose --env-file .env.production up -d db
docker compose --env-file .env.production run --rm migrate
docker compose --env-file .env.production up -d api proxy
docker compose --env-file .env.production ps
```

The API and proxy run as nonroot users with read-only root filesystems, dropped capabilities and bounded temporary storage. Only the proxy publishes ports 80/443. The database is on an internal network; the API has a second network for outbound identity/provider HTTPS. The local database connection explicitly uses `PG_TLS_MODE=internal-network` inside this isolated host network. An external/managed database must use `verify-full` and the correct CA; do not carry the internal-network exception onto a public database endpoint. A managed deployment should supply `DATABASE_URL` through its secret manager instead of this local secret-file adapter.

The bootstrap superuser is confined to the database container. Migrations use the nonsuperuser owner; requests use `project_interests_app`, which has no superuser, BYPASSRLS, table ownership or DDL powers. Migration grants enforce this distinction. Runtime can read the migration marker but cannot change it. Do not run the API with the migration URL.

Caddy obtains certificates for the configured domain; DNS must point to the selected host and ports 80/443 must reach it. Keep its certificate volumes persistent. Health routes are blocked at the public proxy. Inspect readiness locally without exposing a new port:

```sh
docker compose --env-file .env.production exec -T api node -e "fetch('http://127.0.0.1:8800/readyz').then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)})"
```

Readiness verifies the API/database contract, not provider approval, native issuance authority, offsite backups, compliance clearance or proven capacity. Review the financial gate status and launch evidence separately. Validate the real issuer and audience with an externally issued staging token; a syntactically valid HTTPS URL is not identity evidence.

## Encrypted backup and isolated restore drill

Set `PI_BACKUP_KEY_FILE` in the operator environment to the absolute path of the separately protected 32-byte hex backup key. It is not mounted into the running API or database. Then run:

```sh
node backup.mjs /protected/backup/directory
node restore-verify.mjs /protected/backup/directory/project-interests-TIMESTAMP.dump.enc
```

Backup streams only the `project_interests` database through authenticated AES-256-GCM encryption and records a SHA-256 manifest. It excludes cluster globals, roles and other databases. It does not upload anything. Retain the manifest and encrypted dump together, encrypt the host disk, and copy them to a separately administered encrypted, access-controlled offsite store with immutable retention. Arrange and monitor the schedule in the chosen hosting environment. These files contain private agreements; do not add them to Git or a public artifact store.

Restore first copies the encrypted file into a uniquely owned private temporary snapshot, checks its checksum and authenticates that entire snapshot before PostgreSQL interprets it. All passes use that private copy, so replacing the supplied source pathname cannot change the restore input. This requires temporary space for an additional encrypted copy. It streams a second decryption pass into a newly created PostgreSQL container on `--network none`, with no host ports and a unique temporary volume. There is deliberately no option to select a live restore destination. It checks the product migration marker, validated constraints and exact table row counts, then removes that container/volume before writing a `.restore-verified.json` report. If cleanup fails it reports the precise generated resource names for operator recovery. Increase `PI_RESTORE_MEMORY`/`PI_RESTORE_CPUS` for a larger drill; use `PI_POSTGRES_IMAGE` for the trusted PostgreSQL 17 image digest matching the release.

The report proves that particular dump restored under those conditions. It does not prove provider balances reconcile, all application invariants hold, offsite storage exists, or a production RPO/RTO is met. Test an application reconciliation against the restored data and provider/native source of truth before a recovery promotion. A real promotion requires a separate reviewed cutover to a fresh database, traffic/payout suspension, reconciliation, key retrieval, identity smoke tests and rollback planning. Never replace the live database directly with this verification tool.

Normal completion and handled errors clean up the scratch resources. If the operator process is forcibly killed, inspect `docker ps -a --filter label=project-interests.restore=true` and `docker volume ls --filter label=project-interests.restore=true`; remove only the confirmed scratch names after checking no drill is running. Scale resources use the separate `project-interests.scale=true` label. Do not delete an existing product database volume to clear a scratch failure.

For disposable Compose tests, `PI_COMPOSE_PROJECT=project-interests-ops-test-YOUR_ID` scopes backup to that explicit project; the default is `project-interests-prod`. The tooling rejects project names outside the `project-interests-` namespace.

## Load evidence and scaling

Install k6 through the approved toolchain, or run its pinned container image. Supply a private `AUTH_TOKENS_FILE` containing a JSON array of real staging access tokens, or an externally set `AUTH_TOKEN`. Tokens are not minted by this script, stored in source or printed in summaries. Do not use production customers or live financial credentials.

```sh
BASE_URL=https://YOUR_STAGING_HOST AUTH_TOKENS_FILE=/private/staging-tokens.json TARGET_RATE=20 k6 run load.k6.js > evidence/load-result.json
```

On PowerShell set the equivalent `$env:BASE_URL`, `$env:AUTH_TOKENS_FILE` and `$env:TARGET_RATE` variables, then run `k6 run .\load.k6.js`. Create `evidence/` first. The default scenario reads authenticated paginated agreements; requested rate is iterations per second. Rate, VUs, token count, membership distribution, dataset size, image digest, hardware, database limits and timestamps must accompany the measured result. Requests rejected with 429 are failures to investigate, not successful capacity. Tokens must remain valid for the whole run. Disable HTTP debug/trace output when credentials are present.

Optional `WRITE_ACK=staging-drafts-only` plus `TENANT_ID` adds one draft-creation iteration per second (`WRITE_RATE` overrides). This creates synthetic work plus earnings-share **draft terms** without acceptance, payment, native issuance or payout. Use a disposable staging tenant/database and remove it through the agreed staging reset after the run. The supplied tokens must all have access to that fixture tenant. Local HTTP is allowed only for localhost and requires `ALLOW_LOCAL_HTTP=1`.

The future target is five million simultaneous users. Establish their actions, polling, connection behavior and read/write/native/provider rates; five million stored rows cannot prove this target. Before making that claim, exercise a representative dataset AND the specified concurrent workload, skewed memberships, agreement/version growth, pagination and hot accounts. Measure query plans, p95/p99 latency, CPU/memory, pool wait, connections, I/O, WAL/replica lag, response sizes, rate limiting and error rates; include sustained soak and restart/failover tests. Retain raw outputs. No such concurrent or large traffic run is claimed here.

For optional arithmetic planning only: `node capacity-plan.mjs capacity-assumptions.example.json evidence/my-new-plan.json`. Every example rate, byte size and latency is an assumption. The tool calculates conditional RPS, backend occupancy, network/log volume, counter retention and pool budgets; it will not invent a replica count without a supplied measured per-replica result and reference. It deploys nothing. See [CAPACITY-DECISION.md](CAPACITY-DECISION.md).

`node scale.mjs --ack=synthetic-disposable-only --output=/private/scale-result.json` is a guarded optional database experiment. It preflights actual free host RAM, Docker RAM and disk; for the default 5m users it requires 6 GiB free host RAM, 8 GiB allocated to Docker and 20 GiB free disk. It refuses to seed when these checks fail. A successful preflight creates only a fresh `project_interests_load_*` database in its own network-isolated container/volume, seeds synthetic users/tenants/memberships and minimal draft/version rows, measures repeated `EXPLAIN ANALYZE` under a nonowner RLS role, and removes its resources. Its p95/p99 values are database execution samples, not authenticated HTTP latency. Counts and fixture assumptions are recorded; terms are deliberately minimal and no native issuance or real financial event is generated. Smaller `--users`, `--tenants`, `--agreements` and `--samples` values allow a bounded developer exercise. This is not a substitute for the representative production workload and external integration tests above.

Scale stateless API replicas behind health-aware ingress, with pool totals kept below database connection limits; select a transaction-safe pooler only after testing transaction-local tenant context/RLS. Use durable, idempotent workers for native/provider settlement once those integrations are approved; never turn a synchronous HTTP request into an unreviewed issuance path. Add replicas/partitioning only when actual plans and measurements justify them. The single-host Compose file does not provide multi-zone failover or a production worker fleet.

## Release and incident evidence

Use `release-evidence.json` as an uncompleted checklist. Each gate needs a dated artifact, owner and decision; a local unit test or critic score cannot substitute for the missing external approval. See [PAYMENT-PROVIDERS.md](PAYMENT-PROVIDERS.md) for country/model constraints.

Before a rollout: restore a recent backup, test migrations on that restored schema with the least-privilege runtime role, compare application/native/provider reconciliation, and deploy a revision-compatible image. Rolling back an image does not reverse schema or financial transactions; prefer additive forward repairs. Record who approved any financial gate transition and the exact configuration/revision.

Alert on readiness failure, 5xx/429 spikes, latency/pool saturation, DB connections/storage/WAL, stale backups, failed restore drills, authentication/JWKS failures, unmatched settlements, disputes and payout backlog. Route actionable alerts to a named operator and test that delivery; this repository has not configured a real alert destination. Do not log bearer tokens, cookies, invitation secrets, account/card details or agreement bodies. Preserve financial/audit records under the agreed privacy/retention policy.

During a financial incident, suspend new collection/issuance/payout initiation through approved service gates, preserve immutable records, reconcile external authoritative events, and communicate the verified impact through the approved incident process. Do not replay a webhook or broadcast a native transaction merely because a request timed out. Restore scripts, provider account recovery and key retrieval must be usable by a second authorized operator.
