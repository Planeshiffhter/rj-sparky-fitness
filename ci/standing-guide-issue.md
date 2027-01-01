# Standing Engineering & Production Automation Guide (`Planeshiffhter/rj-sparky-fitness`)

1. **Exact 100% 4-Layer Production Rule:** Every feature across Issue #1 (`R14-F01`–`R14-F40`) and Issue #2 (`R14-F41`–`R14-F80`) must deliver real SQL migrations + RLS + live PostgreSQL `pg` repositories, real `node:crypto` cryptography, DB-backed fail-closed auth (`prodAuthGuard.ts`) + dedicated Zod REST routes + exact slug aliases, and mounted interactive React CRUD UI in `SparkyFitnessFrontend/src/App.tsx`.
2. **Master Tracker Safety:** Always reference `Part of #1 (<FEATURE_IDs>)` or `Part of #2 (<FEATURE_IDs>)`. Never write `Closes #1`, `Fixes #1`, `Closes #2`, or `Fixes #2`.
3. **Required Verification Gate:** Every PR must pass `SparkyFitness Verification Gate` (`shared`, `SparkyFitnessServer`, `SparkyFitnessFrontend` `validate` + Vitest JSON report + `scripts/ci/verify-pr-evidence.mjs`).
