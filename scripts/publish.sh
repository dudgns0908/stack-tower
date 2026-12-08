#!/usr/bin/env bash
# Build and publish dist/ to the gh-pages branch (GitHub Pages source).
# Uses an orphan branch with a selective add so no source or dotfiles leak in.
set -euo pipefail

cd "$(dirname "$0")/.."
git checkout -q main 2>/dev/null || true
git branch -D gh-pages >/dev/null 2>&1 || true
trap 'git checkout -q main 2>/dev/null || true' EXIT

npm run build

git checkout -q --orphan gh-pages
git rm -rqf . >/dev/null 2>&1 || true
cp -r dist/* .
git add index.html assets favicon.svg
git commit -qm "Deploy"
git push -qf origin gh-pages

echo "published: https://$(gh api user -q .login).github.io/$(gh repo view --json name -q .name)/"