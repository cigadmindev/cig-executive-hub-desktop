#!/usr/bin/env bash
# Deploy the Hub from Google Cloud Shell (Dec 2026) - for when nobody can get
# to the Mac. Run from the repository folder Cloud Shell cloned:
#   bash scripts/cloudshell-deploy.sh
# Builds the site and deploys the website, the database rules and the server
# functions. Storage rules and indexes are left alone.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Installing (a minute or two) =="
npm ci --no-audit --no-fund
(cd functions && npm ci --no-audit --no-fund)

echo "== Building the website =="
npm run build

# The Firebase tools, without installing them for good.
FB="npx --yes firebase-tools@latest"
if ! $FB projects:list >/dev/null 2>&1; then
  echo
  echo "== Firebase needs you to sign in once =="
  echo "Open the link it shows, sign in, and paste the code back here."
  $FB login --no-localhost
fi

echo "== Deploying =="
echo "If it asks whether to DELETE any functions, answer N (no)."
$FB deploy --project cig-executive-hub --only hosting,firestore:rules,functions

echo
echo "Done. Check https://hub.cigconcepts.com/privacy.html and /support.html"
