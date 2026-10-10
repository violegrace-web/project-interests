# Project Interests hosted service foundation

This directory is a separate PostgreSQL/OIDC service. It does not import Hebron, connect to its database, or modify the frozen native protocol. It stores private work-and-share proposals and an exact recipient acceptance. **An accepted proposal is not an issued blockchain interest, funded native credit, executed work payment, or proof of recoverable earnings.** Both payment execution and native issuance are disabled without a configuration switch to enable them.

## Run and configure

Node 22 or newer and PostgreSQL 17 are used. Install this directory's pinned dependencies with `npm ci`. Use a dedicated database named `project_interests` or `project_interests_<suffix>`; other database names are refused. The migration owner and API runtime must be different roles.

1. Provision a nonsuperuser database/schema owner and a separate login runtime role. Neither requires extensions. The runtime must have no schema/table ownership, inherited owner membership, BYPASSRLS, superuser, database creation or role creation. Configure identity first as described below.
2. As the migration owner: set `DATABASE_URL`, `PG_TLS_MODE` and `SERVICE_DB_RUNTIME_ROLE`, then run `npm run migrate`. Migration takes a transaction advisory lock and is repeatable. It creates only the `interests` schema and grants narrow runtime privileges. API startup does not auto-migrate.
3. As the runtime: configure all required variables below, then run `npm start`. The operational image, TLS reverse proxy, backup/restore scripts and staging load harness live in `../operations/`. These assets still need actual operator provisioning and environment validation.

| Variable | Requirement |
| --- | --- |
| `DATABASE_URL` | Dedicated PostgreSQL runtime connection; migration command uses the owner connection instead. Do not use a pool operating in statement-pooling mode; transaction-local identity context must remain on the same connection. |
| `PG_TLS_MODE` | Production defaults to `verify-full`; optional `PG_CA_FILE` supplies a CA. `internal-network` is an explicit choice only for a genuinely isolated container/private database network. Production rejects `disable`. |
| `OIDC_ISSUER` | Exact trusted HTTPS issuer, including its configured trailing slash. |
| `OIDC_JWKS_URI` | Pinned HTTPS JSON Web Key Set endpoint for that issuer. Untrusted token headers cannot choose the endpoint. |
| `OIDC_AUDIENCE` | Dedicated API resource audience, different from browser client ID. |
| `OIDC_CLIENT_ID` | Browser authorization-code/PKCE client. Register the exact HTTPS `/auth/callback` redirect and approved web origin in the identity provider. |
| `OIDC_EMAIL_CLAIM`, `OIDC_EMAIL_VERIFIED_CLAIM` | Optional flat custom access-token claim names; defaults `email` and `email_verified`. The latter must be the JSON boolean `true`. |
| `PUBLIC_ORIGIN` | The exact HTTPS browser origin; foreign `Origin` headers are rejected. |
| `IDEMPOTENCY_ENCRYPTION_KEY` | 32 cryptographically random bytes encoded as 64 hex characters. Store in secret management and preserve for the retry retention interval and relevant recovery backups. |
| `HOST`, `PORT` | Defaults `0.0.0.0`, `8800`; terminate public TLS at the approved reverse proxy. |
| `PG_POOL_MAX` | Default20; bounded1–100. Budget the sum across replicas and migration/maintenance connections against real database capacity. |
| `PG_STATEMENT_TIMEOUT_MS`, `PG_IDLE_TIMEOUT_MS` | Defaults5000 and30000; idle-in-transaction limit10s, connection timeout5s, query timeout10s. |
| `HTTP_REQUEST_TIMEOUT_MS` | Default20000. Bodies max64KiB, URL max4096 characters, header count40. |
| `MUTATION_REQUESTS_PER_MINUTE` | Default120 per identity; reads600 per minute. Durable shared-DB counters, separate from rolled-back business transactions. Edge anonymous/IP abuse controls remain an operator task. |

The issuer must produce signed **RS256 access JWTs** containing `iss`, API `aud`, `sub`, `iat`, `exp`, verified email and optionally `name`. Tokens older than one hour are rejected even if their expiry is longer. An ID token, wrong issuer/audience, missing verified-email claim or false verification fails closed. Many identity providers omit email claims from access tokens by default: explicitly configure the dedicated API resource/claims. No password store, email service or environment authentication bypass exists here. A test can explicitly provide a local JOSE key set through the handler factory; production starts with the remote JWKS verifier.

The CSP permits the configured issuer's HTTPS origin for the browser discovery/token flow. If a chosen identity provider uses a different token endpoint origin, validate and implement an explicit allowlist before launch; do not weaken CSP to arbitrary origins. API authorization uses access tokens, not ambient cookies. Cross-origin API hosting is deliberately unsupported in this baseline.

## API

Public `GET /api/config` returns browser identity settings and the disabled execution boundary. `GET /healthz` is liveness; `GET /readyz` verifies schema and runtime privileges without returning credentials. Every `/api/v1/` endpoint requires a verified bearer access JWT.

Success is `{data: ...}`. Errors are `{error:{code,message},requestId}` and exclude SQL, credentials, invite tokens and submitted conditions. Every POST mutation requires a unique `Idempotency-Key` of16–128 letters/digits/`._:-`; invitation inspection is read-only and needs no key. A successful retry returns the original response with `Idempotency-Replayed: true`. Reuse with different parsed input/path fails409. Successes and business state commit in one transaction; failed business requests roll back and are not cached. The key is scoped to the authenticated issuer/subject identity, so a retry after changing email does not create a duplicate agreement.

| Endpoint | Body / result |
| --- | --- |
| `GET /api/v1/me` | `{id,email,name,emailVerified,nativeStatus,paymentStatus}` |
| `GET /api/v1/tenants` | Paginated own active workspace memberships. |
| `POST /api/v1/tenants` | `{name}` → `{id,name,role:'OWNER'}` |
| `GET /api/v1/agreements` | Paginated current workspace agreements across own memberships. |
| `GET /api/v1/tenants/:tenantId/agreements` | Paginated current agreements in that workspace. |
| `POST /api/v1/tenants/:tenantId/agreements` | `{title,counterpartyEmail,terms}` → detail. |
| `GET /api/v1/agreements/:agreementId` | `{agreement,version,acceptances,nativeStatus,paymentStatus}`; recipient gets their accepted snapshot only. |
| `POST /api/v1/agreements/:agreementId/versions` | `{expectedVersionId,title,counterpartyEmail,terms}`; creates a new immutable version, invalidates pending invitations.409 if stale or already accepted. |
| `POST /api/v1/agreements/:agreementId/invitations` | `{expectedVersionId}` → `{id,agreementId,versionId,termsHash,recipientEmail,expiresAt,token,inviteUrl}`. Manual share only; no email is sent. |
| `POST /api/v1/invitations/inspect` | `{token}` → `{invitation,agreement,version,nativeStatus,paymentStatus}` for the matching verified identity. |
| `POST /api/v1/invitations/accept` | `{token,versionId,termsHash,accept:true}` → `{acceptance,nativeStatus,paymentStatus}`. |
| `GET /api/v1/received-agreements` | Paginated own accepted snapshots independent of inviter membership. Recipient can revisit/export the original terms. |
| `GET /api/v1/tenants/:tenantId/audit` | Paginated workspace event records; recipient is not given the workspace audit trail. |

List endpoints use `?limit=25&cursor=<returned-cursor>` (limit1–100), returning `{items,nextCursor}`. Cursors are keyset timestamp/UUID pairs, received agreements use acceptance time/UUID, audit uses monotonically increasing event IDs. SQL timestamps used by JSON cursors have millisecond precision to avoid dropping rows through JS timestamp truncation. Cursors are pagination coordinates, not authorization capabilities.

Agreement lists return summary `version.terms` containing only `cashAmountMinor`, `currency` and `fractionBps`. Full conditions are returned by the separately authorized agreement-detail or invitation-inspection route. This avoids repeatedly transferring every long agreement clause for an overview page; the full immutable snapshot is preserved in storage.

`terms` has the existing original proposal fields: `finiteWork`, `acceptanceCriteria`, whole-second future ISO `workDeadline`, decimal integer string `cashAmountMinor`, uppercase3-letter `currency`, `cashPaymentTerms`, integer `fractionBps`1–2000, `paymentBase`, `responsibleDebtor`, `undertaking`, `exclusions`, `refundTerms`, `costsAndPayers`, `platformFeeTerms`, `disputeAndRecovery`, optional HTTPS `serviceUrl` of at most1000 characters both before and after URL normalization. The preserved native schema validates every normalized snapshot before storage. These are explicit proposed promises; the service does not invent a debtor or verify fiat valuation or native economic equivalence. The saved terms are normalized/canonicalized and SHA256 hashed. The creator supplies all responsible-party and conditions fields.

Agreement statuses are uppercase `DRAFT`, `INVITED`, `ACCEPTED`. Version fields: `{id,revision,title,counterpartyEmail,terms,termsHash,createdAt}`. There is one acceptance per agreement. Acceptance permanently closes this agreement to revision; a materially new offer is a new agreement. Membership grants read/editor rights inside one workspace; it never follows from an invitation acceptance.

Invitation tokens have256 random bits; only their SHA256 digest is stored in invitations. A token expires at the earlier of7days or the finite-work deadline. Successful idempotency responses are encrypted with AES256-GCM, unique nonces and authenticated user/key/request context, since retrying creation must recover the same secret invitation URL. The accepted record is bound to the issuer/subject account and its then-verified email; a later account reusing that email cannot retrieve the accepted record. An original recipient changing their email keeps their own accepted snapshot.

## Database boundaries and concurrency

Tenant-scoped data is protected by application authorization and PostgreSQL row-level security. Identity context is set with transaction-local `set_config`, never session-level shared state. Security-definer access lookup functions have a pinned search path and are owned by the migration role. They intentionally bypass RLS only for bounded membership/accepted-version lookup; the API runtime is rejected if it can inherit ownership or if a privileged original session has switched to the runtime identity. Startup/readiness also verifies RLS remains enabled on all ten private tables. The runtime cannot change immutable versions, acceptances or audits, or modify memberships. There is no public membership administration endpoint in this baseline; safely delegated team administration is remaining product work.

Per-agreement transaction advisory locks consistently precede parent/invitation row locks in revision, invitation and acceptance. A recipient cannot see an unaccepted private parent; after acceptance is inserted, a narrow RLS update policy and conditional current-version update finalize it in the same transaction. This prevents accepted stale terms and avoids inverse-lock-order deadlocks. Per-user/idempotency-key transaction locks serialize retries across API workers. Every successful mutation writes an audit row with its request ID; failed attempts remain in operational HTTP logs without sensitive request data.

The shared PostgreSQL quota statement removes only the authenticated caller's older rows for the same bucket, and saturates the current counter at the limit plus one. Active accounts therefore do not accumulate a permanent counter row for every minute. Cleanup and increment use the existing database and RLS; no additional cache service is required. The API role has DELETE permission only on this disposable quota table, not on immutable agreement or acceptance records. Rerun migration grants before installing this API revision. This is a practical small-service bound, not a solution for millions of simultaneous requests: the read path still commits quota writes and uses two database transactions.

Database immutability is an application/runtime-role protection, **not** a claim that a database administrator cannot alter data or disable triggers. The SQL service is not the source of native credit truth. The frozen network mechanism and confirmed funded chain state remain distinct.

## Verification

`npm test` requires a running Docker engine and `postgres:17-alpine` (the image is pulled by Docker if absent). It creates a uniquely named **temporary isolated PostgreSQL container on a random loopback port with tmpfs data**, creates nonsuperuser owner/runtime roles, applies the actual migration, starts the actual HTTP handler with locally signed RSA access JWTs, and removes only that exact test container in teardown. No existing app database or persisted operator data is used. The fixture credentials are synthetic, isolated and never used for production.

The tests cover verified-JWT rejection, actual nonowner RLS tenant creation/isolation, immutable exact version acceptance without workspace membership, accepted email-reassignment privacy, changed-email retention, stale revision conflicts, invitation invalidation/expiry, concurrent acceptance/revision and retry behavior, encrypted invite retry storage, runtime ownership/inheritance checks, read-only viewers, keyset/audit pagination and bounded invalid inputs. They are functional/security regression evidence, not a load benchmark or external security audit.

For a disposable browser fixture, run `node tests/fixture.mjs --output outputs/browser-fixture.json` from this directory. It serves the actual API/static UI and writes the random loopback origin plus signed owner/recipient/unrelated synthetic access tokens to the ignored output file. Browser tests may explicitly replace the identity-redirect client with these synthetic tokens; the actual HTTP service still verifies their signatures and all DB policies. SIGINT/SIGTERM closes the server, pools and only the fixture's own container. Programmatic tests can import `startFixture({browserOrigin:true})` and always call `fixture.close()` in `finally`. This fixture is not imported or configurable by the production entry point.

## Remaining work before a real financial launch

This is a tested service foundation. It is not the complete hosted blockchain entitlement product. Still required are the frozen-protocol formation/offer/vesting/customer funding and lifecycle journey, signed deployment and economic bindings, on-chain issue linkage to the accepted snapshot, independently verified wallet broadcast/confirmation, a durable event indexer with finality/reorg handling, reorg-safe activity/status reads, recovery and operational alerting, and end-to-end production deployment verification. No generic fiat split or webhook may be counted as a native issued/funded interest. Work payment and earnings share execution need actual compatible approved rails, funded deployment and independently reviewed economic bindings; neither is implemented in this service.

Identity tenant provisioning, provider-specific access claims, HTTPS origins, secret custody/rotation, operator recovery drills, retention/erasure procedures and permissions administration also require real environment work. Caller-local expired quota cleanup runs automatically under the API role. Broader dormant-account quota cleanup and idempotency retention maintenance require a separately authorized maintenance role; the API cannot delete idempotency records. Rotating the idempotency encryption key currently requires retaining the original key until the retry window expires or a versioned-key migration. The longer-term ambition is five million **simultaneous** users, not just stored accounts; it is not current or measured capacity. The current practical scope keeps this architecture for a small compatible hosted preview. Higher capacity would require representative authenticated workloads, realistic distributions/index plans, database HA, connection budgets, observability, abuse controls and restore SLO evidence. There is no assertion that legal requirements are satisfied by this engineering.

Implementation references: [JOSE JWT verification](https://github.com/panva/jose/blob/main/docs/jwt/verify/functions/jwtVerify.md), [node-postgres pooling](https://node-postgres.com/features/pooling), [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html). These describe mechanisms, not approval or production readiness.
