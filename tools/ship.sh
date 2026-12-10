#!/bin/sh
# The only way this tree is deployed: gate, deploy, then prove the deploy landed.
set -e
cd "$(dirname "$0")/.."
node tools/stamp-build.mjs
python3 tools/lang_index.py
# per-string provenance: fails the ship when a string has no record of who wrote it, then merges the
# per-language summary the picker labels a language from into lang/index.json
python3 tools/provenance.py --lang-dir lang --index lang/index.json
node tools/files-list.mjs
node tools/check-tree.mjs
# the language ratchet: no pack below its baseline, and the English reference cannot grow unnoticed
node tools/check-packs.mjs
node tools/check-framing.mjs
# before the upload: every relative API path a page calls either has a handler in this tree or is the
# installed host's own path, listed in tools/api-host-paths.json. A Pages site answers a missing
# /api/<name> with its 404 document, which is HTML and looks alive, so nothing after the deploy can
# tell it apart from a working endpoint. This refuses the upload instead.
node tools/check-api-handlers.mjs
# wallpapers: every wall in both themes at three widths, plus the default wall's label contrast.
# The full ten-wall contrast sweep is tools/check-walls.mjs --contrast=all, run before any wallpaper
# change; it takes 88 seconds, too slow for every deploy.
node tools/check-walls.mjs --quiet
# The build is committed BEFORE the upload, and the upload carries that commit.
#
# Why the order changed: this script used to upload the working tree with --commit-dirty=true and
# commit afterwards, so every deployment Pages recorded had an empty commit field - the orion
# project's last twelve, all of them. On 2026-12-10 at 10:49:33Z a deployment (d0a8838b) served build
# orion-web-v442 from a directory no repository names, and nothing in the account could say who made
# it or from what source. A build id anyone can wear is not an id. Now the commit is made first, its
# hash is passed to wrangler, and the record is read back below: an empty or different commit is a
# failed ship, not a note.
#
# The tag moves to the end for the opposite reason: a tag must name a build that shipped, so it is
# written only after the live page and the deployment's own record have both been checked.
export GIT_DIR=/downloads/orion-web.git
export GIT_WORK_TREE="$(pwd)"
NO_TAG=1 sh tools/commit-build.sh
COMMIT=$(git rev-parse HEAD)
DIRTY=$(git status --porcelain | head -5)
if [ -n "$DIRTY" ]; then
  echo "ship: the tree is not the commit after committing the build, so what would upload is not what was committed:" >&2
  printf '%s\n' "$DIRTY" >&2
  exit 1
fi
# Ignored and untracked files are invisible to the check above and still sit in the directory wrangler
# uploads, so the deployed bytes could carry a file no commit names - the same defect as an empty
# commit field, one layer down. tools/__pycache__/ was in this tree for weeks. Today Pages answers 404
# for it, but "wrangler happened to skip it" is not a rule this tree can lean on; the rule is that the
# upload equals the commit. Python caches are rebuilt on demand, so clearing them costs nothing.
STRAY=$(git status --porcelain --ignored=matching | grep -E '^(\?\?|!!)' || true)
if [ -n "$STRAY" ]; then
  echo "ship: the tree holds files no commit names, and wrangler uploads the directory rather than the commit:" >&2
  printf '%s\n' "$STRAY" >&2
  echo "ship: remove them (python caches are rebuilt on demand) or commit them, then ship again" >&2
  exit 1
fi
echo "ship: uploading commit $COMMIT"
export CLOUDFLARE_API_TOKEN="$(cat /home/sandbox/.vault/cloudflare-pages-token-aethon-pages-deploy-b80b35/password)"
export CLOUDFLARE_ACCOUNT_ID=958e5017e0e74e6858938ea978382ae9
OUT=$(npx --yes wrangler@3.90.0 pages deploy . --project-name=orion --branch=main --commit-hash "$COMMIT" 2>&1)
printf '%s\n' "$OUT" | tail -4
DEPLOY=$(printf '%s\n' "$OUT" | grep -o 'https://[a-z0-9]*\.orion-2t5\.pages\.dev' | tail -1)
if [ -z "$DEPLOY" ]; then echo "ship: no deployment URL in the deploy output - refusing to claim this landed" >&2; exit 1; fi
echo "ship: deployment $DEPLOY"
node tools/verify-live.mjs --deploy "$DEPLOY" --prod https://orion-2t5.pages.dev
# The bytes are live and correct; now the record has to name where they came from.
node tools/check-deploy-commit.mjs --project orion --account "$CLOUDFLARE_ACCOUNT_ID" --commit "$COMMIT"

# The tag is written only here, after the live page and the deployment record have both been proved.
TAG="v$(node -e 'process.stdout.write(String(require("./version.json").build).replace(/^.*-v/,""))')"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "ship: tag $TAG already exists"
else
  git tag "$TAG" && echo "ship: tagged $TAG"
fi
echo "ship: push with: git --git-dir=$GIT_DIR push git@github.com:aethongroup/orion-web.git master:main refs/tags/$TAG"
