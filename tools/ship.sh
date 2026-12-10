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
export CLOUDFLARE_API_TOKEN="$(cat /home/sandbox/.vault/cloudflare-pages-token-aethon-pages-deploy-b80b35/password)"
export CLOUDFLARE_ACCOUNT_ID=958e5017e0e74e6858938ea978382ae9
OUT=$(npx --yes wrangler@3.90.0 pages deploy . --project-name=orion --branch=main --commit-dirty=true 2>&1)
printf '%s\n' "$OUT" | tail -4
DEPLOY=$(printf '%s\n' "$OUT" | grep -o 'https://[a-z0-9]*\.orion-2t5\.pages\.dev' | tail -1)
if [ -z "$DEPLOY" ]; then echo "ship: no deployment URL in the deploy output - refusing to claim this landed" >&2; exit 1; fi
echo "ship: deployment $DEPLOY"
node tools/verify-live.mjs --deploy "$DEPLOY" --prod https://orion-2t5.pages.dev

# every verified build keeps its own commit, so the history starts from the build that shipped
sh tools/commit-build.sh
