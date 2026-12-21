#!/usr/bin/env bash
set -euo pipefail

REPO="${1:-Planeshiffhter/rj-sparky-fitness}"
BRANCH="${2:-main}"

echo "Applying branch protection on ${REPO}@${BRANCH} using ci/main-rules.json..."
gh api \
  --method PUT \
  -H "Accept: application/vnd.github+json" \
  "/repos/${REPO}/branches/${BRANCH}/protection" \
  --input ci/main-rules.json
echo "Done."
