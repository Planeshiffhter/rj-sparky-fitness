import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  validateDiff,
  validatePrBody,
  validateTestReport,
} from './verify-pr-evidence.mjs';

describe('verify-pr-evidence.mjs (fail-closed CI gate)', () => {
  it('accepts a valid PR body with Part of #1 and all required sections', () => {
    const body = [
      'Part of #1 (R14-F01..R14-F05)',
      '## Acceptance Evidence',
      '| Feature | Status |',
      '## Negative-Case / Before-Fix Proof',
      'Verified 401 on spoofed headers and 403 on cross-tenant access.',
      '## Verification Commands',
      '- pnpm run validate (0 errors)',
      '- [x] All tests pass',
    ].join('\n');
    assert.deepEqual(validatePrBody(body), []);
  });

  it('rejects auto-close keywords on master trackers #1 and #2', () => {
    const body = [
      'Closes #1 and Fixes #2',
      '## Acceptance Evidence',
      '## Negative-Case / Before-Fix Proof',
      '## Verification Commands',
    ].join('\n');
    const errs = validatePrBody(body);
    assert.ok(errs.some((e) => e.includes('#1')));
    assert.ok(errs.some((e) => e.includes('#2')));
  });

  it('rejects unchecked checklist items and missing sections', () => {
    const errs = validatePrBody('Part of #1\n- [ ] Incomplete item');
    assert.ok(errs.length >= 2);
  });

  it('rejects skipped tests, spoofable headers, FNV-1a/MD5 hashes, and continue-on-error', () => {
    const badDiff = [
      '+++ b/SparkyFitnessServer/routes/v2/sample.ts',
      "+const roles = req.header('x-actor-roles');",
      "+const h = crypto.createHash('md5').update('x').digest('hex');",
      '+// TODO: finish later',
      '+++ b/SparkyFitnessServer/tests/sample.test.ts',
      "+it.skip('broken test', () => {});",
      '+++ b/.github/workflows/ci.yml',
      '+      continue-on-error: true',
    ].join('\n');
    const errs = validateDiff(badDiff);
    assert.ok(errs.some((e) => e.includes('x-actor-roles')));
    assert.ok(errs.some((e) => e.includes('placeholder hash')));
    assert.ok(errs.some((e) => e.includes('TODO/FIXME')));
    assert.ok(errs.some((e) => e.includes('skipped/focused test')));
    assert.ok(errs.some((e) => e.includes('continue-on-error')));
  });

  it('accepts clean production diff lines', () => {
    const goodDiff = [
      '+++ b/SparkyFitnessServer/routes/v2/clean.ts',
      "+import { createHash } from 'node:crypto';",
      "+const digest = createHash('sha256').update('ok').digest('hex');",
    ].join('\n');
    assert.deepEqual(validateDiff(goodDiff), []);
  });

  it('accepts a 100% passing Vitest JSON report and rejects failing/empty/skipped reports', () => {
    assert.deepEqual(
      validateTestReport(
        JSON.stringify({
          success: true,
          numTotalTests: 12,
          numPassedTests: 12,
          numFailedTests: 0,
          numPendingTests: 0,
        })
      ),
      []
    );
    assert.ok(
      validateTestReport(
        JSON.stringify({
          success: false,
          numTotalTests: 5,
          numPassedTests: 4,
          numFailedTests: 1,
          numPendingTests: 0,
        })
      ).length > 0
    );
    assert.ok(
      validateTestReport(
        JSON.stringify({
          success: true,
          numTotalTests: 0,
          numPassedTests: 0,
          numFailedTests: 0,
          numPendingTests: 0,
        })
      ).length > 0
    );
    assert.ok(
      validateTestReport(
        JSON.stringify({
          success: true,
          numTotalTests: 3,
          numPassedTests: 2,
          numFailedTests: 0,
          numPendingTests: 1,
        })
      ).length > 0
    );
  });
});
