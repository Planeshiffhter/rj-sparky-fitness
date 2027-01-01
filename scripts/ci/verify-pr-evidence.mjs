#!/usr/bin/env node
/**
 * Fail-closed PR evidence, diff security, and JSON test report validator.
 *
 * Usage:
 *   node scripts/ci/verify-pr-evidence.mjs \
 *     [--pr-body <path>] [--diff <path>] [--test-report <path>]
 */

import fs from 'node:fs';
import process from 'node:process';

const MASTER_TRACKERS = [1, 2];

function parseArgs(argv) {
  const args = { prBody: null, diff: null, testReport: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--pr-body' && next) {
      args.prBody = next;
      i += 1;
    } else if (flag === '--diff' && next) {
      args.diff = next;
      i += 1;
    } else if (flag === '--test-report' && next) {
      args.testReport = next;
      i += 1;
    }
  }
  return args;
}

export function validatePrBody(body) {
  const errors = [];
  if (!body || body.trim().length < 20) {
    errors.push('PR body is missing or empty.');
    return errors;
  }

  for (const tracker of MASTER_TRACKERS) {
    const autoCloseRe = new RegExp(
      `\\b(closes|close|closed|fixes|fix|fixed|resolves|resolve|resolved)\\s+#${tracker}\\b`,
      'i'
    );
    if (autoCloseRe.test(body)) {
      errors.push(
        `Forbidden auto-close keyword targeting master tracker #${tracker}. Use "Part of #${tracker} (<FEATURE_IDs>)" instead.`
      );
    }
  }

  const requiredSections = [
    /##\s*Acceptance Evidence/i,
    /##\s*Negative-Case|Before-Fix Proof/i,
    /##\s*Verification Commands/i,
  ];
  for (const re of requiredSections) {
    if (!re.test(body)) {
      errors.push(`Missing required PR template section matching ${re}.`);
    }
  }

  if (/-\s*\[\s\]\s+/m.test(body)) {
    errors.push('PR body contains unchecked checklist items ("- [ ]").');
  }

  return errors;
}

export function validateDiff(diffText) {
  const errors = [];
  if (!diffText) {
    return errors;
  }

  const lines = diffText.split(/\r?\n/);
  let currentFile = '';

  for (const line of lines) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) {
      continue;
    }
    const added = line.slice(1);
    const isValidatorSelf =
      currentFile === 'scripts/ci/verify-pr-evidence.mjs' ||
      currentFile === 'scripts/ci/verify-pr-evidence.test.mjs' ||
      currentFile.startsWith('docs/engineering/') ||
      currentFile === 'SparkyFitnessServer/middleware/prodAuthGuard.ts' ||
      currentFile === 'SparkyFitnessServer/tests/middleware/prodAuthGuard.test.ts';

    if (isValidatorSelf) {
      continue;
    }

    const isTestFile =
      /\.(test|spec)\.(ts|tsx|js|mjs|cjs)$/.test(currentFile) ||
      currentFile.includes('/tests/');
    const isSourceFile =
      /\.(ts|tsx|js|mjs|cjs)$/.test(currentFile) && !isTestFile;
    const isWorkflowFile = currentFile.startsWith('.github/workflows/');

    if (/\b(it|test|describe)\.(skip|only)\s*\(/.test(added)) {
      errors.push(
        `Forbidden skipped/focused test in ${currentFile}: ${added.trim()}`
      );
    }

    if (isWorkflowFile && /continue-on-error\s*:\s*true/i.test(added)) {
      errors.push(
        `Forbidden continue-on-error: true in workflow ${currentFile}.`
      );
    }

    if (isSourceFile && /\b(TODO|FIXME)\b/.test(added)) {
      errors.push(
        `Unresolved TODO/FIXME in production source ${currentFile}: ${added.trim()}`
      );
    }

    if (
      isSourceFile &&
      /['"`]x-(actor-roles|actor-permissions)['"`]/i.test(added)
    ) {
      errors.push(
        `Forbidden spoofable role/permission header read in ${currentFile}: ${added.trim()}`
      );
    }

    if (
      isSourceFile &&
      /(\bfnv1a\b|2166136261|16777619|createHash\(\s*['"]md5['"]\s*\))/i.test(
        added
      )
    ) {
      errors.push(
        `Forbidden non-cryptographic placeholder hash in ${currentFile}: ${added.trim()}`
      );
    }
  }

  return errors;
}

export function validateTestReport(rawJson) {
  const errors = [];
  if (!rawJson || !rawJson.trim()) {
    errors.push('Test report JSON is missing or empty.');
    return errors;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    errors.push(`Test report JSON is invalid: ${err.message}`);
    return errors;
  }

  const total = Number(
    parsed.numTotalTests ?? parsed.total ?? parsed.stats?.tests ?? 0
  );
  const failed = Number(
    parsed.numFailedTests ?? parsed.failed ?? parsed.stats?.failures ?? 0
  );
  const skipped = Number(
    parsed.numPendingTests ??
      parsed.numTodoTests ??
      parsed.skipped ??
      parsed.stats?.pending ??
      0
  );
  const passed = Number(
    parsed.numPassedTests ?? parsed.passed ?? parsed.stats?.passes ?? 0
  );

  if (!Number.isFinite(total) || total <= 0) {
    errors.push('Test report contains 0 tests.');
  }
  if (failed > 0 || parsed.success === false) {
    errors.push(`Test report has ${failed} failing test(s).`);
  }
  if (skipped > 0) {
    errors.push(`Test report has ${skipped} skipped/pending test(s).`);
  }
  if (passed <= 0) {
    errors.push('Test report has 0 passing tests.');
  }

  return errors;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.prBody && !args.diff && !args.testReport) {
    console.error(
      'ERROR: Provide at least one of --pr-body, --diff, or --test-report.'
    );
    process.exit(1);
  }

  const allErrors = [];
  if (args.prBody) {
    allErrors.push(...validatePrBody(fs.readFileSync(args.prBody, 'utf8')));
  }
  if (args.diff) {
    allErrors.push(...validateDiff(fs.readFileSync(args.diff, 'utf8')));
  }
  if (args.testReport) {
    allErrors.push(
      ...validateTestReport(fs.readFileSync(args.testReport, 'utf8'))
    );
  }

  if (allErrors.length > 0) {
    console.error('PR_EVIDENCE_FAILED');
    for (const err of allErrors) {
      console.error(` - ${err}`);
    }
    process.exit(1);
  }

  console.log('PR_EVIDENCE_PASSED');
}

const isDirect =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isDirect) {
  main();
}
