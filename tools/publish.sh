#!/usr/bin/env bash
# FM8 to FS1R, by Wouter van Nifterick
# Tests, builds and puts the page on the gh-pages branch, from which GitHub serves it.
set -euo pipefail
cd "$(dirname "$0")/.."
npm test
npm run build
touch dist/.nojekyll
index="$(git rev-parse --absolute-git-dir)/publish-index"
trap 'rm -f "$index"' EXIT
rm -f "$index"
GIT_INDEX_FILE="$index" git --work-tree=dist add -A -f .
tree="$(GIT_INDEX_FILE="$index" git write-tree)"
git fetch -q origin gh-pages 2>/dev/null && parent=(-p "$(git rev-parse FETCH_HEAD)") || parent=()
commit="$(git commit-tree "$tree" "${parent[@]}" -m "The page of $(git rev-parse --short HEAD)")"
git push -q origin "$commit:refs/heads/gh-pages"
echo "published $commit"
