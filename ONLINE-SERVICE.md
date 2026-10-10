# Online service and release boundary

The public service is a separate PostgreSQL-backed application in `service/`. Its browser interface is `public/online.html`. It does not expose, copy or migrate the laptop's `workspace.json`. The existing laptop launcher remains available for that data.

The online workflow supports an authenticated account, private workspaces, immutable versions of original work-and-earnings terms, an invitation for a verified email address, explicit acceptance of the exact version, and recipient access to the accepted record. An accepted agreement is frozen. A changed bargain requires a new agreement; it does not overwrite the accepted version.

The identity provider must be configured as an OpenID Connect public browser client using authorization code with PKCE, an API audience distinct from the browser client ID, and verified email claims in the access token. Registration, email verification, account recovery and any passkeys/MFA belong to that configured provider. There is no local password database or production authentication bypass. The browser callback is `/auth/callback`. API access tokens live in the browser tab's session storage, are not put in URLs or logs, and are removed on application sign-out. Configure short-lived access tokens; no offline refresh permission is requested.

Run and deployment instructions are in [operations/README.md](operations/README.md) and [service/README.md](service/README.md). The optional [free preview path](operations/HOSTING-OPTIONS.md) preserves this architecture, requires actual hosting/database/identity accounts, and has explicitly limited availability and storage. Use a dedicated database and separate migration/runtime roles. Do not point this service at Hebron's database. Do not substitute the unauthenticated local server or phone gateway for the production service.

## Financial meaning

An online acceptance records agreement to an immutable proposal. It does not prove work completion, move money, vest a native grant or create a spendable balance. Card-provider receipts must not create native credits. The preserved native contracts remain the authority for their funded allocations and historical credits. The current online service reports `UNISSUED` and `NOT_EXECUTED` explicitly.

The frozen mechanism includes funded finite work, joint vesting, customer-controlled purchase acceptance and refund, maturation, independent collection and historical ownership periods. Full ordinary-user integration of those steps, authenticated deployment formation, independent wallet onboarding/recovery, finality-aware indexing and card/native reconciliation remains engineering work. The service implemented here is not a complete commercial money product and does not establish capacity for five million simultaneous users.

No domain, production identity service, approved payment-provider account, production database, hosted replicas or independently audited funded public deployment has been provisioned. Legal work is being handled by the operator separately. Free hosting must not replace the architecture with a less suitable design. Do not publish this as a ready financial service on the strength of local checks or reviewer ratings.

## Unsigned native lifecycle tools

[native-lifecycle/README.md](native-lifecycle/README.md) documents the separate engine and command-line tools for the preserved V6 contracts. They prepare formation, work/vesting, customer purchases, refunds, maturity, collection and ownership-route actions against actual chain state, and verify original deployment and customer-instance receipts. The output includes the exact unsigned transaction, reviewed economics and state binding. The tools do not hold private keys, sign or broadcast. They are not loaded by the hosted service or included in its web deployment package.

This implements a reusable part of the original financial mechanism. It does not authenticate a hosted acceptance merely because a supplied JSON file names its ID. The hosted service must still authorize formation from its own immutable accepted record, bind wallet consent and the exact deployed grant, track authoritative receipts/finality and complete the ordinary-user journey. Card payments and native funded purchases remain separate obligations until an approved, reviewed reconciliation mechanism connects them.

## Independent retained-record recovery

`recovery.mjs` is a read-only known-source collection reader. With a previously retained signed manifest, an independently pinned publisher public key and a selected HTTPS RPC, it verifies the known clone/implementation and its historical credit at a finalized block, checks local liabilities and prepares the exact collection calldata. It does not require a renewed publisher offer or current root/factory reads. Original ownership period zero is supported. Historical payout addresses are displayed explicitly; the caller is not assumed to receive the credit.

```bash
export PROJECT_INTERESTS_ARBITRUM_RPC_URL='https://YOUR-TRUSTED-RPC'
node recovery.mjs retained-anchor.json retained-publisher.pem 0xKNOWN_INSTANCE 0 0xCALLER
```

The placeholder values above must be replaced with independently retained genuine records and addresses. Do not trust a new public key merely because an imported file supplies it. The reader never signs or broadcasts. It covers known finalized credits only, not pending refunds/maturity, every source of earnings, independent network consensus, lost-key recovery or legal ownership. Expired anchors remain invalid for new offers and purchases.
