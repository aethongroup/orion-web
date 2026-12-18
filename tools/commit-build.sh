#!/bin/sh
# History for the shell. The repository lives outside the deployed tree on purpose: the whole
# directory is uploaded by wrangler on every ship, and a .git inside it would be served with the
# site. GIT_DIR keeps the history out of the upload while the tree stays the work tree.
set -e
cd "$(dirname "$0")/.."
# The mirror exists on an agent's machine and not on a runner. Pointing GIT_DIR at a path that is not there
# makes the first git command die with "fatal: not a git repository: '/downloads/orion-web.git'", which is how
# the CI ship died after every gate had passed (run 48583460480, 15:48:17Z). Where the mirror is absent the
# checkout's own .git is the repository, exactly as ship.sh resolves it.
# The mirror path is a variable so the ship can be rehearsed against a scratch repository. A branch that
# cannot be exercised is a branch that is wrong the first time it matters, and the rehearsal cannot point
# the production mirror at a scratch one without leaving that pointing behind for the next real ship.
# Default unchanged: the production mirror.
ORBIT_GIT_DIR="${ORBIT_GIT_DIR:-${ORION_GIT_DIR:-/downloads/orion-web.git}}"
if [ -d "$ORBIT_GIT_DIR" ]; then
  export GIT_DIR="$ORBIT_GIT_DIR"
  export GIT_WORK_TREE="$(pwd)"
fi
BUILD=$(node -e 'process.stdout.write(require("./version.json").build)')
# The page and its record carry the same stamp, or this commit does not happen. A commit that carries one
# without the other is a tree that fails its own check-tree, and on 2026-12-17 exactly that landed: a hand
# commit replaced index.html with a copy cut before the macOS pass, main carried v647 in the page and v648 in
# version.json for two deploys, and two lines the live site was serving were missing from the repository.
node tools/check-stamp-pair.mjs || {
  echo "commit-build: refusing to commit - index.html and version.json disagree, so this tree would fail check-tree the moment anyone ran it" >&2
  exit 1
}
git add -A
if git diff --cached --quiet; then echo "commit-build: nothing new for $BUILD"; exit 0; fi
git -c user.name="ORBIT" -c user.email="dev@aethongroup.example" commit -q -m "$BUILD"
echo "commit-build: $(git log --oneline -1)"

# Every ship gets a tag, so a pin can name something a person can resolve without fetching a live page.
# The shell's version otherwise exists only in version.json, which the shell itself serves.
#
# NO_TAG=1 skips the tag, and ship.sh sets it: a tag has to name a build that shipped, so it is only
# written after the deploy has been verified and the deployment's own record has been read back.
# Before that ordering existed the tag was written here, before the upload, and a failed deploy left
# a tag naming a page that was never served.
TAG="v$(node -e 'process.stdout.write(String(require("./version.json").build).replace(/^.*-v/,""))')"
if [ "${NO_TAG:-0}" = "1" ]; then
  echo "commit-build: NO_TAG=1, so $TAG is not tagged yet - ship.sh tags it after the deploy is proved"
elif git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "commit-build: tag $TAG already exists"
else
  git tag "$TAG" && echo "commit-build: tagged $TAG"
fi
echo "commit-build: push with: git --git-dir=$GIT_DIR push git@github.com:aethongroup/orion-web.git master:main refs/tags/$TAG"
