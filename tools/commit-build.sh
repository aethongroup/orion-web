#!/bin/sh
# History for the shell. The repository lives outside the deployed tree on purpose: the whole
# directory is uploaded by wrangler on every ship, and a .git inside it would be served with the
# site. GIT_DIR keeps the history out of the upload while the tree stays the work tree.
set -e
cd "$(dirname "$0")/.."
export GIT_DIR=/downloads/orion-web.git
export GIT_WORK_TREE="$(pwd)"
BUILD=$(node -e 'process.stdout.write(require("./version.json").build)')
git add -A
if git diff --cached --quiet; then echo "commit-build: nothing new for $BUILD"; exit 0; fi
git -c user.name="ORION" -c user.email="dev@aethongroup.example" commit -q -m "$BUILD"
echo "commit-build: $(git log --oneline -1)"

# Every ship gets a tag, so a pin can name something a person can resolve without fetching a live page.
# The shell's version otherwise exists only in version.json, which the shell itself serves.
TAG="v$(node -e 'process.stdout.write(String(require("./version.json").build).replace(/^.*-v/,""))')"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "commit-build: tag $TAG already exists"
else
  git tag "$TAG" && echo "commit-build: tagged $TAG"
fi
echo "commit-build: push with: git --git-dir=$GIT_DIR push git@github.com:aethongroup/orion-web.git master:main refs/tags/$TAG"
