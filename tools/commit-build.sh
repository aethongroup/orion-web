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
