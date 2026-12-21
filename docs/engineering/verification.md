# Engineering Verification Standards (`Planeshiffhter/rj-sparky-fitness`)

Every pull request and feature batch MUST satisfy all four vertical production layers and pass every local and CI verification gate before merging into `main`.

## 1. 4-Layer 100% Production Completion Checklist
1. **Layer 1 — Real Persistence, SQL Migrations & Live PostgreSQL Repositories**
   - Normalized PostgreSQL DDL migrations (`CREATE TABLE IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS` before `ADD CONSTRAINT`, composite tenant-scoped indexes, `ON DELETE CASCADE`).
   - Row-Level Security (RLS) registration in `SparkyFitnessServer/db/rls_policies.sql`, `SparkyFitnessServer/tests/rlsPermissionMatrix.integration.test.ts`, and `docs/src/developer/database-security-tiers.md`.
   - Shared Zod database schemas exported from `shared/src/index.ts`.
   - Live PostgreSQL (`pg`) repository classes wired via `getClient(authenticatedUserId)` / injectable `PoolLike` — **zero** volatile in-memory `Map`/array runtime adapters inside production API routes.
2. **Layer 2 — Complete Domain Logic, Real Cryptography & Protocol Plumbing**
   - Standard cryptography ONLY (`node:crypto` HMAC-SHA256, AES-256-GCM, SHA-256, `timingSafeEqual`). Zero FNV-1a, MD5, or toy hashes; zero plaintext signing secrets in API responses.
   - Strict per-tenant isolation (`(tenant_id, id)`), per-tenant degraded-mode sets, per-tenant sliding-window circuit breakers (5 failures / 30s), adaptive token-bucket rate limiters (`429`), `Idempotency-Key` deduplication, optimistic locking (`expected_version` -> `409 Conflict`), immutable usage/quota ledgers, cascading deletes without resurrection, Kahn's DAG cycle validation (`400`), CloudEvents 1.0 envelopes, and SSE streams where specified.
3. **Layer 3 — Real DB Auth, Validated Env Secrets & Dedicated Zod REST Routes**
   - Centralized fail-closed auth via `SparkyFitnessServer/middleware/prodAuthGuard.ts` wired to PostgreSQL `api_key` (SHA-256 lookup) and real `authenticate` session users + validated env signing secret (`SPARKY_FITNESS_SIGNING_SECRET` / `JWT_SECRET` / `BETTER_AUTH_SECRET`). Never trust raw spoofable `x-actor-roles`, `x-actor-permissions`, or unverified `x-tenant-id`/`x-actor-id` headers.
   - One dedicated Zod-validated Express v2 route per feature plus exact roadmap slug alias routes enforcing `400`, `401`, `403`, `409`, `429`, `200`, `201` and `Cache-Control: no-store`.
4. **Layer 4 — Mounted Interactive CRUD UI & Positive/Negative Regression Tests**
   - Accessible interactive React CRUD UI components wired via authenticated `fetch()` and mounted inside `SparkyFitnessFrontend/src/App.tsx` (loading, empty, error, healthy/degraded, and success states).
   - Positive and negative Vitest + Jest tests covering live `pg` repository SQL calls, fail-closed auth guard, every HTTP error status, security invariants, and UI states.

## 2. Mandatory Local & CI Commands
```bash
# Shared package
(cd shared && pnpm run validate)

# Server typecheck, lint (--max-warnings 0), format, and Vitest JSON report
(cd SparkyFitnessServer && pnpm run validate && npx vitest run --reporter=json --outputFile=/tmp/sparky-vitest-report.json <tests>)

# Frontend typecheck, lint (--max-warnings 0), format, knip, and Jest
(cd SparkyFitnessFrontend && pnpm run validate && npx jest <tests>)

# Fail-closed PR evidence & test report gate
node --test scripts/ci/verify-pr-evidence.test.mjs
node scripts/ci/verify-pr-evidence.mjs --diff <diff.patch> --test-report /tmp/sparky-vitest-report.json
```

## 3. Master Tracker Safety Rule
- Master roadmap trackers (`#1` for `R14-F01`–`R14-F40`, `#2` for `R14-F41`–`R14-F80`) MUST NEVER be auto-closed by feature commits or PRs.
- Always reference trackers with `Part of #1 (<FEATURE_IDs>)` or `Part of #2 (<FEATURE_IDs>)`. Never write `Closes #1`, `Fixes #1`, `Closes #2`, or `Fixes #2`.

## Foundation startup and rollback

Use the same high-entropy SPARKY_FITNESS_SIGNING_SECRET on all replicas. Set it in the deployment secret store before enabling signing. The existing Better Auth or JWT secret is recognized only if the preceding setting is absent. An explicitly blank or short value fails closed. Preserve the historical secret for reading staged legacy data. New AES-GCM writes derive a domain-separated key using HKDF and a fresh nonce. Retain a protected backup and complete re-encryption before retiring a key.

1. Back up data, schema migration records and key versions. Stop writes and exercise recovery in a disposable database. Never run the matrix against user data.
2. Run the normal server startup migration under its existing advisory lock. The single R14 migration creates the feature tables or upgrades a staged installation that recorded the former batch names. It preserves vault records, outbox attempts and named onboarding steps. An invalid cross-tenant parent reference aborts the transaction. Resolve the bad reference from the source record before retrying.
3. Run the startup migration a second time. Execute the schema parity and RLS integration suites with the owner and separate non-owner app credentials. Verify all 84 R14 tables have row security enabled. Test the authenticated GET /api/v2/fitness-workbenches response and /prod. The directory may legitimately be empty on a foundation-only server. Test mounted endpoints at both names, including admission failure and an expired grant.
4. For rollback before commit, let the runner roll back. After commit, stop writes and restore the pre-upgrade snapshot and matching key set together, or deploy a compatible forward migration. Never remove an applied migration record to force a retry. Check outbox delivery receipts before resuming dispatch.

## Live integration coverage

The fresh-install job creates a disposable `sparky_test` database and provisions the application role. It runs all `SparkyFitnessServer/tests/*.integration.test.ts` files against that database. Hevy runs first, the other suites run serially, and initialization runs last because it reapplies policies. Each group produces a JSON report. The evidence check rejects failed, empty or skipped groups. The separate server coverage job runs without database credentials.

For local parity checks, use a disposable migrated test database with the owner and application role variables set. From `SparkyFitnessServer` run `REQUIRE_SCHEMA_PARITY=1 pnpm exec vitest run --no-file-parallelism tests/schemaParity.integration.test.ts tests/rlsPermissionMatrix.integration.test.ts`. The parity check fails if it cannot connect. Never point migration or restore tests at a production database.
