#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

npm run build

TMP_DEPLOY="$(mktemp -d)"
trap 'rm -rf "$TMP_DEPLOY"' EXIT

cp -R "$ROOT/dist/." "$TMP_DEPLOY/"
touch "$TMP_DEPLOY/.nojekyll"

cd "$TMP_DEPLOY"
git init -q -b gh-pages
git config user.name "$(git -C "$ROOT" config user.name || echo 'Sodawhite39')"
git config user.email "$(git -C "$ROOT" config user.email || echo 'Sodawhite39@users.noreply.github.com')"
git add -A
git commit -q -m "Deploy KIZUKI LAB to GitHub Pages ($(date '+%Y-%m-%d %H:%M'))"
REMOTE_URL="$(git -C "$ROOT" remote get-url origin)"
git remote add origin "$REMOTE_URL"
git push --force origin gh-pages
echo "Pushed dist/ cleanly to gh-pages!"
