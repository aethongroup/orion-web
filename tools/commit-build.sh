#!/bin/sh
# History for the shell. The repository lives outside the deployed tree on purpose: the whole
# directory is uploaded by wrangler on every ship, and a .git inside it would be served with the
# site. GIT_DIR keeps the history out of the upload while the tree stays the work tree.
set -e
cd "$(dirname "$0")/.."
# The repository is resolved, never assumed. It used to be hardcoded to /downloads/orion-web.git, which
# exists on this machine and does not exist on a CI runner: there, every git call in this script died with
# "not a git repository" and exit 128 (run 48583460498, 2026-12-10), after ship.sh had already been taught
# to resolve the repository. So: keep whatever GIT_DIR the caller exported, fall back to the local mirror
# when it is here, and otherwise leave git to find the checkout it is standing in.
if [ -z "${GIT_DIR:-}" ] && [ -d /downloads/orion-web.git ]; then
  export GIT_DIR=/downloads/orion-web.git
  export GIT_WORK_TREE="$(pwd)"
fi
BUILD=$(node -e 'process.stdout.write(require("./version.json").build)')
git add -A
if git diff --cached --quiet; then echo "commit-build: nothing new for $BUILD"; exit 0; fi
git -c user.name="ORION" -c user.email="dev@aethongroup.example" commit -q -m "$BUILD"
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
