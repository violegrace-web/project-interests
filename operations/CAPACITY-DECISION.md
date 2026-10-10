# Optional future concurrency planning

The longer-term target is **five million simultaneous users**. The latest implementation scope keeps a small Node/PostgreSQL service suitable for compatible preview hosting, with a path to better hosting. It does not build a hyperscale platform or certify that target. The local Docker, PostgreSQL/JWT and backup evidence is useful engineering evidence for its tested scope, not concurrency evidence.

## Current code and constraints

The Compose deployment has one proxy, one API process and one PostgreSQL primary on one host. Each successful authenticated request verifies its access token and performs database identity/authorization work. General rate limiting uses a durable PostgreSQL counter, even for reads. The normal aggregate agreement-list path uses two transactions and, with an unchanged existing identity, about 14 explicit client SQL commands including `BEGIN`, timeout/context setup and `COMMIT`; internal RLS work is extra. See `service/src/app.mjs`, `database.mjs` and `idempotency.mjs`. Transaction counts are source observations, not performance measurements. The online UI has no automatic polling; any polling scenario below is hypothetical.

Five million simultaneous users each issuing one read every 60 seconds imply **83,333 reads/second**; every 10 seconds implies **500,000/second**; every second implies **5,000,000/second**. These are arithmetic scenarios, not observed behavior. At 500,000 reads/second the current path implies approximately 1,000,000 database transactions and 500,000 counter writes per second before business mutations. Bounded old-counter cleanup limits stale data; it does not establish that throughput. Initial page loads, sign-ins, retries, invalid requests and hotspots require separate measurement.

The API defaults to 20 backend connections per replica. PostgreSQL's documentation explains that raising `max_connections` increases resource allocation; it is not a free concurrency switch. A global connection budget must include API pools, operators, workers, failover and reserve. [PostgreSQL17 connection settings](https://www.postgresql.org/docs/17/runtime-config-connection.html).

Node's event-loop design supports concurrent I/O but shared CPU work can block other requests. JWT checks, JSON serialization, rate limiting, query work, TLS and logging must be profiled under the real mix. The language/runtime alone supplies no million-user guarantee. [Node event-loop guidance](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop).

## Runnable assumption calculator

```sh
node capacity-plan.mjs capacity-assumptions.example.json evidence/my-new-plan.json
node --test capacity-plan.test.mjs
```

Copy/edit the example inputs. The example is deliberately illustrative: all five million users active, one read per ten seconds, one write per thousand seconds, a 2x burst, 250ms mean API latency and entered database holding times. None was measured. It produces 1.01million peak API requests/second **under those assumptions**, not a system benchmark. The calculator exposes formulas for request rate, mean in-flight requests, connection occupancy, pool budgets, response bandwidth, counter retention, login bursts and operational log volume. Mean latency belongs in the in-flight calculation; a p95 value is not a substitute.

It leaves persistent socket counts unknown unless supplied, because concurrent browser users are not automatically five million live TCP connections. It leaves a throughput-based replica count unknown without a supplied sustainable per-replica result and its artifact reference. Such a supplied number remains subject to shared-database, network and failure bottlenecks; linear scaling is not promised. The current read/write SQL costs remain editable/unknown in the example rather than being confused with latency measurements. Counter-retention inputs must include cleanup backlog. Financial/audit evidence is never request-log sampling or an expiring rate counter.

## Decisions needed before that future claim

Keep the current sound boundaries for a small deployment. A later measured workload may justify CDN/static delivery, efficient bounded identity/counter paths, distributed protection, authorized read models/caches, more API replicas and partitioned data/settlement work. Tenant authority, consent, financial consistency, replay protection and access invalidation must survive any such change; broad shared caching of private agreements is unsafe. High availability and regions require tested failover/reconciliation, not merely a deployment manifest.

A transaction pooler can reuse a backend between transactions, but PgBouncer documents session-feature incompatibilities. Test transaction-local authorization context, advisory transaction locks and cross-tenant negatives against the exact pooler configuration before introducing it. [PgBouncer pooling features](https://www.pgbouncer.org/features.html).

Measure active actions, connection duration, geographic distribution, document sizes, account/membership skew, write mix, JWT cost, DB transaction holding time, WAL/IO, p95/p99, errors and recovery under an agreed SLO. The existing k6 script tests an entered arrival rate; it does not emulate five million authenticated sessions or verify the identity provider's session capacity. Large tests also require independently monitored load-generator CPU/memory/network headroom, authentic staging identities and safe data. [k6 arrival-rate models](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/open-vs-closed/), [k6 large-test guidance](https://grafana.com/docs/k6/latest/testing-guides/running-large-tests/).

The optional `scale.mjs` experiment seeds rows and measures isolated SQL only. On this computer its five-million-row preflight refused insufficient free RAM; a 100-user script exercise passed. Neither outcome measures five million simultaneous users. No infrastructure, provider account, cloud budget or concurrency certification is created by these tools.
