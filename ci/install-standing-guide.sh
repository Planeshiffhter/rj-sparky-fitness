#!/usr/bin/env bash
set -euo pipefail

REPO="${1:-Planeshiffhter/rj-sparky-fitness}"
gh issue create \
  --repo "${REPO}" \
  --title "Standing Engineering & Exact-100% Production Verification Guide" \
  --body-file ci/standing-guide-issue.md
