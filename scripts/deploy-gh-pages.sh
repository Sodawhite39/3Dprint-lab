#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

npm run build

REMOTE_URL="$(git -C "$ROOT" remote get-url origin)"
CACHE="$ROOT/.gh-pages-cache"

if [ ! -d "$CACHE/.git" ]; then
  rm -rf "$CACHE"
  git clone --branch gh-pages --single-branch --depth 1 "$REMOTE_URL" "$CACHE"
else
  git -C "$CACHE" fetch --depth 1 origin gh-pages
  git -C "$CACHE" reset --hard origin/gh-pages
fi

rsync -a --delete --exclude='.git' "$ROOT/dist/" "$CACHE/"
touch "$CACHE/.nojekyll"

cd "$CACHE"
git config user.name "$(git -C "$ROOT" config user.name || echo 'Sodawhite39')"
git config user.email "$(git -C "$ROOT" config user.email || echo 'Sodawhite39@users.noreply.github.com')"
git add -A
if git diff --cached --quiet; then
  echo "gh-pages already up to date!"
else
  git commit -q -m "Deploy 3DPRINT LAB to GitHub Pages ($(date '+%Y-%m-%d %H:%M'))"
  git push origin gh-pages
  echo "Pushed incremental dist/ cleanly to gh-pages!"
fi
