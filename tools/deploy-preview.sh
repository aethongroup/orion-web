#!/bin/sh
# Deploy a preview of one commit, then prove it landed.
#
# Two things this exists to stop, both learned the hard way:
#
# 1. wrangler exits 0 without deploying. The deploy token has no User Details read, so the
#    /memberships call fails with an authentication error; wrangler prints a login banner and a
#    permissions hint, exits 0, and nothing is deployed. Setting CLOUDFLARE_ACCOUNT_ID alongside
#    the token skips that call and the deploy goes through. An exit code from wrangler is not
#    evidence that a deploy happened.
#
# 2. A deploy that lands is not a deploy that is correct. The only proof is the host serving the
#    bytes we built, so this script reads the index back from the deployment URL and compares its
#    sha256 with the one the stamp printed. Different bytes, no such build string, or a host that
#    does not answer means the deploy failed, whatever the tool said.
#
# Usage: tools/deploy-preview.sh <commit-sha>
# Needs: CLOUDFLARE_API_TOKEN in the environment (the pages deploy token), node, npx.
set -e

SHA="${1:?usage: tools/deploy-preview.sh <commit-sha>}"
ACCOUNT=958e5017e0e74e6858938ea978382ae9
PROJECT=orion
SHORT=$(printf '%s' "$SHA" | cut -c1-7)
OUT=/tmp/orion-preview-$SHORT
REPO=$(cd "$(dirname "$0")/.." && pwd)

[ -n "$CLOUDFLARE_API_TOKEN" ] || { echo "deploy-preview: CLOUDFLARE_API_TOKEN is not set"; exit 1; }
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT"

# A REAL CHECKOUT, not an export. git archive writes a tree with no .git, and the stamp refuses to run in one:
# "the pushed ledger could not be read, so the next number cannot be checked against what has already been spent".
# That made this script fail on every commit the moment the ledger check landed - measured on 9f85846, run
# 49910452365, where the token was present and the stamp refused two lines later. A worktree at the same commit
# carries the repository, so the ledger is readable and the preview stamps exactly as the ship does.
echo "deploy-preview: checking out $SHA into $OUT"
# A worktree left registered by an earlier run on the same runner is "missing but already registered", and
# add refuses it; remove then add -f clears that without touching any other worktree.
git -C "$REPO" worktree remove --force "$OUT" >/dev/null 2>&1 || true
rm -rf "$OUT"
git -C "$REPO" worktree add -f --detach "$OUT" "$SHA" >/dev/null

cd "$OUT"
echo "deploy-preview: stamping"
# Exit 3 from the stamp means the bytes are already deployed and there was nothing to stamp (see ship.sh);
# a preview of bytes that are already live has no work either, and says so instead of failing.
PREVIEW_RC=0
# stderr is captured with stdout on purpose: the sentence that says WHICH kind of nothing this is goes to
# stderr, and a caller that keeps only stdout cannot tell "already deployed" from "stamped, never shipped" -
# measured on the first dry run of this branch, which fell through to the refusal below with an empty STAMP.
STAMP=$(node tools/stamp-build-orbit.mjs 2>&1) || PREVIEW_RC=$?
if [ "$PREVIEW_RC" = "3" ]; then
  # Exit 3 is "there was nothing to stamp", and there are two different nothings. Bytes already DEPLOYED have
  # been seen by a host and a preview adds nothing. Bytes STAMPED but never shipped have never been on a host at
  # all - that is precisely what a preview is for, and treating it as "nothing to preview" would make the
  # preview a no-op on every ordinary commit, since the ship stamps before it uploads.
  case "$STAMP" in
    *"already deployed as build"*)
      echo "deploy-preview: these bytes are already deployed, so there is nothing to preview - the sentence above names the build"
      exit 0 ;;
    *"already stamped as build"*)
      echo "deploy-preview: these bytes are stamped and have never shipped, which is exactly what a preview is for"
      BUILD=$(node -p "require('./version.json').stamp")
      WANT=$(node -p "require('./version.json').indexSha256") ;;
    *)
      echo "deploy-preview: the stamp exited 3 and its sentence does not say which of the two cases this is:"
      printf '%s\n' "$STAMP"
      exit 1 ;;
  esac
elif [ "$PREVIEW_RC" != "0" ]; then
  exit "$PREVIEW_RC"
else
  echo "$STAMP"
  WANT=$(printf '%s' "$STAMP" | sed -n 's/.*index sha256 \([0-9a-f]*\).*/\1/p')
  BUILD=$(printf '%s' "$STAMP" | grep -o 'orion-web-v[0-9]*' | head -1)
fi
[ -n "$WANT" ] || { echo "deploy-preview: could not read the index sha from the stamp"; exit 1; }
# An empty build string makes the page check below vacuous - every page contains "". Fail instead.
[ -n "$BUILD" ] || { echo "deploy-preview: could not read the build string from the stamp"; exit 1; }

node tools/files-list.mjs >/dev/null

# The same gates the ship runs before its upload, because a preview is the build a person actually
# opens: this script used to run four of ship.sh's eleven and look identical to a ship while doing it.
# A red gate here aborts before the upload, exactly as it does in the ship.
for g in check-tree check-products check-api-handlers check-theme-tokens check-icon-plates check-icon-families; do
  printf 'deploy-preview: %-20s ' "$g"
  node "tools/$g.mjs" >/tmp/gate.log 2>&1 && echo ok || { echo FAIL; tail -10 /tmp/gate.log; exit 1; }
done
printf 'deploy-preview: %-20s ' 'check-walls --quick'
node tools/check-walls.mjs --quick --quiet >/tmp/gate.log 2>&1 && echo ok || { echo FAIL; tail -20 /tmp/gate.log; exit 1; }
# --quick is this gate's own every-push mode: the phone width that carries the first-run launcher
# assertion and the desktop width a reviewer opens. The full six-size table, including the three
# contrast-only launcher cells, is the ship's run (ship.sh: node tools/check-walls.mjs --quiet).
printf 'deploy-preview: %-20s ' check-launcher-scroll
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-launcher-scroll.py >/tmp/gate.log 2>&1 && echo ok || { echo FAIL; tail -20 /tmp/gate.log; exit 1; }
# The language picker changes the running system or it restarts it. This gate presses the picker and
# asserts that no navigation happened, then compares the repainted page string for string against a
# fresh load of the same language - so a hole in the repaint is red here instead of being argued
# about in a comment. Against the page before the change it exits 1 on the first assertion.
printf 'deploy-preview: %-20s ' check-lang-switch
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-lang-switch.py >/tmp/gate.log 2>&1 && echo ok || { echo FAIL; tail -20 /tmp/gate.log; exit 1; }
printf 'deploy-preview: %-20s ' check-icon-silhouette
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-icon-silhouette.py --quiet >/tmp/gate.log 2>&1 && echo ok || { echo FAIL; tail -20 /tmp/gate.log; exit 1; }
# Skipped, and named here so the two paths cannot look the same again: lang_index.py and provenance.py
# generate lang/index.json (the commit already carries their output); check-api-json and
# check-deploy-commit read the deployed URL, which does not exist until after the upload.

echo "deploy-preview: uploading"
npx --yes wrangler@3.90.0 pages deploy . --project-name="$PROJECT" \
  --branch="preview-$SHORT" --commit-hash="$SHA" >/tmp/wrangler.log 2>&1 || {
    tail -20 /tmp/wrangler.log; exit 1; }
URL=$(grep -Eo "https://[a-z0-9]+\.orion-2t5\.pages\.dev" /tmp/wrangler.log | tail -1)
[ -n "$URL" ] || { echo "deploy-preview: wrangler printed no deployment URL"; tail -20 /tmp/wrangler.log; exit 1; }

echo "deploy-preview: verifying the host serves the build we made"
node - "$URL" "$WANT" "$BUILD" <<'NODE'
const [url, want, build] = process.argv.slice(2);
// A fresh Pages deployment can answer 500 or 404 for a few seconds while it propagates. Retry before
// calling it a failure, but never retry into a wrong answer: the sha check below is what decides.
let res, body;
for (let i = 0; i < 8; i++) {
  try {
    res = await fetch(url + '/', { headers: { 'user-agent': 'Mozilla/5.0' }, redirect: 'follow' });
    if (res.ok) { body = Buffer.from(await res.arrayBuffer()); break; }
  } catch (e) { res = null; }
  if (i === 7) break;
  await new Promise(r => setTimeout(r, 3000));
}
if (!body) { console.log(`  FAIL ${url} answered ${res ? res.status : 'no response'} after 8 tries`); process.exit(1); }
const got = (await import('node:crypto')).createHash('sha256').update(body).digest('hex');
const text = body.toString('utf8');
if (!got.startsWith(want)) { console.log(`  FAIL served index sha ${got.slice(0, 12)} is not the built ${want.slice(0, 12)}`); process.exit(1); }
if (!text.includes(build)) { console.log(`  FAIL served page does not carry the build string ${build}`); process.exit(1); }
console.log(`  ok ${url} serves ${build}, index sha256 ${got.slice(0, 12)}`);
NODE

# The number is an identity, so the record of spending it travels back to the tree that deployed: the
# ledger is copied out of the stamped export, and it is the only record - it decides the next number, so
# there is no second counter that can disagree with it.
cp "$OUT/tools/build-stamps.json" "$REPO/tools/build-stamps.json" 2>/dev/null || true
echo "deploy-preview: $BUILD recorded in tools/build-stamps.json - commit it before the next deploy"
echo "deploy-preview: done - $URL (branch preview-$SHORT)"
