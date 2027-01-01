# Engineering Controls Inventory (`Planeshiffhter/rj-sparky-fitness`)

## In-Repository Controls
1. **PR Evidence & Diff Validator:** `scripts/ci/verify-pr-evidence.mjs` (+ `scripts/ci/verify-pr-evidence.test.mjs`) — fails closed on missing PR template sections, auto-close keywords on master trackers (`#1`/`#2`), skipped/focused tests, `continue-on-error: true`, unresolved `TODO`/`FIXME`, spoofable identity/role headers, non-cryptographic placeholder hashes, and failing/empty/skipped JSON test reports.
2. **Hardened Two-Job Verification Gate:** `.github/workflows/rj-sparky-fitness-verification-gate.yml` — pinned commit-SHA actions, `persist-credentials: false`, `step-security/harden-runner`, read-only `pull_request` trigger, Job 1 (`SparkyFitness Policy`) + Job 2 (`SparkyFitness Verification Gate`) forming a single stable required status check.
3. **Centralized Fail-Closed Auth & RBAC Guard:** `SparkyFitnessServer/middleware/prodAuthGuard.ts` (+ `SparkyFitnessServer/tests/middleware/prodAuthGuard.test.ts`) — DB-backed `api_key` SHA-256 lookup + real session auth + validated env secret + `Cache-Control: no-store`.
4. **Governance Files:** `.github/CODEOWNERS`, `.github/pull_request_template.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `docs/engineering/*.md`.

## Host-Side Controls (`ci/`)
- `ci/main-rules.json` & `ci/protect-main.sh` — applies GitHub branch protection requiring `SparkyFitness Verification Gate` on `main`.
- `ci/standing-guide-issue.md` & `ci/install-standing-guide.sh` — installs the pinned contributor/automation standing guide issue on GitHub.
