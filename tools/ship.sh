#!/bin/sh
# The only way this tree is deployed: gate, deploy, then prove the deploy landed.
set -e

# A RUN MUST NOT GO RED AFTER IT HAS PUBLISHED. On 2026-12-17 run 49951770001 pushed its tag, printed
# [new tag], and then died on a print statement - a bash substring in a #!/bin/sh script - so a
# deployment that had landed, been proved and been recorded reported "failure". Anything that reads a
# run's status to decide whether a build is published was then wrong about it. Once the name is on the
# remote the ship stands: a non-zero after that point is a warning against a shipped run, it names the
# stage it happened at, and the run ends green. Before that point everything still fails the run, because
# there the status and the fact agree.
PUBLISHED=0
SHIP_STAGE="start"
# A WHITELIST, NOT "ANYTHING AFTER THE TAG". A green run that hides a real failure is the same bug in
# reverse: if something that matters ever runs after the tag, its stage is not in this list and it still
# fails the run. Only the stages whose failure cannot change what shipped belong here.
POST_PUBLISH_STAGES=" announce "
on_ship_exit() {
  rc=$?
  if [ "$rc" -ne 0 ] && [ "${PUBLISHED:-0}" = "1" ] && [ -n "${SHIP_STAGE:-}" ]; then
    case "$POST_PUBLISH_STAGES" in
      *" $SHIP_STAGE "*) ;;
      *) exit "$rc" ;;
    esac
    echo "ship: WARNING: this ship exited $rc at stage '$SHIP_STAGE' AFTER the bytes were published, proved and named. The ship stands - do not re-ship for this. Fix the step that failed." >&2
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      {
        echo "### Ship: published, with a broken tail"
        echo
        echo "The bytes were uploaded, proved and named on the remote before this failure, so this build is published. The run is green for that reason and this line is the reason it is not silent."
        echo
        echo "- stage: \`$SHIP_STAGE\`"
        echo "- exit code: $rc"
        echo "- what to do: fix the step that failed; do not re-ship for this."
      } >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || true
    fi
    exit 0
  fi
  # A REFUSAL THAT EXISTS ONLY IN A BLOB-HOSTED LOG IS A REFUSAL NOBODY CAN ACT ON. Three ships on
  # 2026-12-26 stopped in the gates and each one cost a round of guessing: the log host refused the lane's
  # browser route (ERR_TUNNEL_CONNECTION_FAILED), web_fetch truncated before the failure, and the API wants
  # a token for logs. The gates were right every time; what was wrong was that the sentence saying which
  # gate and why was only reachable by opening a log the reader could not open. A job summary is on the run
  # page and needs no token and no blob host, so a refusal writes itself there too. The log is unchanged
  # and still the full record - this is the readable copy, not a replacement.
  if [ "$rc" -ne 0 ] && [ "${PUBLISHED:-0}" != "1" ]; then
    phase_line=""
    refusal=""
    if [ -n "${SHIP_LOG:-}" ] && [ -r "${SHIP_LOG:-}" ]; then
      phase_line=$(grep -oE '^ship: (order: the gates|uploading commit|deployment |the remote carries|pushed the build)' "$SHIP_LOG" 2>/dev/null | tail -1)
      # A LINE THAT ENDS IN A COLON IS A HEADING FOR WHAT FOLLOWS. "check-tree FAILED:" is the word; the
      # sentence that says which gate and why is the line under it. Carrying only the first is how a summary
      # reproduces the very problem it exists to fix, so the next non-empty line rides along when the
      # matched line ends in a colon.
      refusal=$(awk '
        /FAIL|REFUS|COULD-NOT-RUN|REFUSED/ { want=NR; line=$0 }
        { buf[NR]=$0 }
        END {
          if (!want) exit
          out=line
          if (line ~ /:[[:space:]]*$/) {
            for (i=want+1; i<=NR; i++) if (buf[i] !~ /^[[:space:]]*$/) { out=out "\n" buf[i]; break }
          }
          print out
        }' "$SHIP_LOG" 2>/dev/null)
      if [ -z "$refusal" ]; then
        # NOT EVERY REFUSAL SAYS "FAIL". The clean-tree check refuses with "ship: the tree has uncommitted
        # changes before anything is stamped, so what would upload is not a commit" - a refusal in plain
        # words that none of the four words appears in, and a summary that fell back to "no line matched"
        # would have hidden the one sentence the reader needs. So the fallback is the last line the ship
        # printed, and the block says that is what it is rather than dressing it as a matched failure.
        refusal=$(grep -v '^[[:space:]]*$' "$SHIP_LOG" 2>/dev/null | tail -1)
        refusal_how="the last line the ship printed (no line carried FAIL, REFUS, COULD-NOT-RUN or REFUSED)"
      fi
    fi
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      {
        echo "### Ship: refused, nothing published"
        echo
        echo "This ship exited $rc before anything was published, so nothing was uploaded, proved, recorded or tagged. The gate is right; this block exists so the refusal can be read without the log host."
        echo
        echo "- stage: \`${SHIP_STAGE:-start}\`"
        echo "- phase marker: ${phase_line:-none printed, so it stopped before the gates finished}"
        echo "- commit: \`${GITHUB_SHA:-unknown}\`"
        echo "- run: ${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"
        echo
        echo "Refused with, verbatim - the wording is what tells a reader which fix to make${refusal_how:+ (${refusal_how})}:"
        echo
        echo '```'
        echo "${refusal:-the ship log could not be read, so no sentence was captured - the log is attached to this run as an artifact}"
        echo '```'
      } >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || true
    fi
    exit "$rc"
  fi
  exit "$rc"
}
trap on_ship_exit EXIT
cd "$(dirname "$0")/.."
# The bare repository this lane ships from exists only on an agent's machine. In CI the tree's own
# .git IS the repository, and pointing GIT_DIR at a path that is not there makes the first git command
# fail with "not a git repository" - which is exactly how the first CI run of this script died, one
# line in. So the script resolves which of the two it has instead of assuming.
# The mirror path is a variable so the ship can be rehearsed against a scratch repository; the default is
# the production mirror and a real ship never sets it.
ORBIT_GIT_DIR="${ORBIT_GIT_DIR:-${ORION_GIT_DIR:-/downloads/orion-web.git}}"
if [ -d "$ORBIT_GIT_DIR" ]; then
  export GIT_DIR="$ORBIT_GIT_DIR"
  export GIT_WORK_TREE="$(pwd)"
fi
# The one remote this ship reads from and writes to, resolved once: the tree's own where it has one
# (CI checks the tree out over HTTPS with the token in the remote), and the SSH address where it does
# not (this lane's bare mirror has no remote configured).
SHIP_REMOTE="${ORBIT_SHIP_REMOTE:-${ORION_SHIP_REMOTE:-$(git remote get-url origin 2>/dev/null || echo git@github.com:aethongroup/orion-web.git)}}"

# Before anything is stamped: is this tree the newest one on the branch?
#
# Why this is the first thing that runs: on 2026-12-10 this lane shipped a tree that was seven commits
# behind origin/main, and the ISO lane's launcher work was absent from production for six minutes. The
# ship never asked, the push was rejected afterwards, and the only reason it was caught is that a human
# read the rejection. Given enough lanes pushing to one branch, a route that does not ask will
# eventually ship a tree that deletes somebody's work. So it asks, and refuses.
# ORBIT_SHIP_OFFLINE=1 skips the fetch for a machine with no network; it prints that it skipped, so a
# ship that could not look never reads as a ship that looked and found nothing.
if [ "${ORBIT_SHIP_OFFLINE:-0}" = "1" ]; then
  echo "ship: ORBIT_SHIP_OFFLINE=1, so whether origin/main has moved was NOT checked - this ship cannot claim to be up to date"
else
  # the remote is the tree's own where it has one (CI checks the tree out over HTTPS with a token),
  # and the SSH address where it does not (this lane's bare repository has no remote configured)
  git fetch -q "$SHIP_REMOTE" main:refs/remotes/origin/main
  if ! git merge-base --is-ancestor refs/remotes/origin/main HEAD; then
    BEHIND=$(git rev-list --count HEAD..refs/remotes/origin/main)
    # Ordinary traffic, not a parallel edit: another lane pushed while this ship was being built. Measured on
    # 2026-12-13 over six deploy runs - one step-9 failure from exactly this, plus two cancellations - and the
    # refusal cost a whole run each time. So: merge once and carry on. The guard is unchanged in what it refuses:
    # a merge that does not go cleanly stops here with the same sentence and the same exit, and nothing is
    # resolved automatically.
    MERGED=""
    if git merge --no-edit -q refs/remotes/origin/main >/dev/null 2>&1; then
      MERGED=$(git rev-parse --short HEAD)
      echo "ship: this tree was $BEHIND commit(s) behind origin/main, so it merged them into $MERGED and will ship the merged tree" >&2
    else
      git merge --abort 2>/dev/null || true
      echo "ship: refusing to ship - origin/main has $BEHIND commit(s) this tree does not have, so uploading it would remove their work:" >&2
      git log --oneline HEAD..refs/remotes/origin/main | sed 's/^/  /' >&2
      echo "ship: merge origin/main into this tree, resolve, and ship again. The automatic merge did not apply cleanly, so nothing was resolved here" >&2
      exit 1
    fi
    if ! git merge-base --is-ancestor refs/remotes/origin/main HEAD; then
      echo "ship: refusing to ship - the merge reported success and origin/main is still not an ancestor of HEAD, so this tree is not what it says it is" >&2
      exit 1
    fi
    echo "ship: after the merge origin/main is an ancestor of $MERGED, so nothing is being removed"
  fi
  echo "ship: origin/main is an ancestor of this tree ($(git rev-list --count refs/remotes/origin/main..HEAD) commit(s) ahead), so nothing is being removed"
fi

# The commit the upload carries is read from git, never typed by a person: a flag someone can forget is
# a flag that will be forgotten. See the block below for how the upload is given it.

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
# The mirror path is a variable so the ship can be rehearsed against a scratch repository; the default is
# the production mirror and a real ship never sets it.
ORBIT_GIT_DIR="${ORBIT_GIT_DIR:-${ORION_GIT_DIR:-/downloads/orion-web.git}}"
if [ -d "$ORBIT_GIT_DIR" ]; then
  export GIT_DIR="$ORBIT_GIT_DIR"
  export GIT_WORK_TREE="$(pwd)"
fi
# A dirty tree is refused, and the only way past it is to say so out loud. The commit the upload carries
# is derived from git above; a tree with uncommitted edits means the bytes uploaded are not that commit,
# which is the same anonymity one step smaller. ORBIT_SHIP_ALLOW_DIRTY=1 ships anyway, prints the files
# it is shipping uncommitted, and passes --commit-dirty so the deployment's own record says dirty rather
# than pretending to be clean. Nothing about it is silent.
DIRTY=$(git status --porcelain | grep -v '^??' || true)
COMMIT_DIRTY=0
if [ -n "$DIRTY" ]; then
  if [ "${ORBIT_SHIP_ALLOW_DIRTY:-${ORION_SHIP_ALLOW_DIRTY:-0}}" = "1" ]; then
    COMMIT_DIRTY=1
    echo "ship: ORBIT_SHIP_ALLOW_DIRTY=1 - uploading with uncommitted changes, and the record will say dirty. The files:"
    printf '%s\n' "$DIRTY" | sed 's/^/  /'
  else
    echo "ship: the tree has uncommitted changes before anything is stamped, so what would upload is not a commit:" >&2
    printf '%s\n' "$DIRTY" >&2
    echo "ship: commit it, or declare it with ORBIT_SHIP_ALLOW_DIRTY=1 so the deployment is recorded as dirty with these files named" >&2
    exit 1
  fi
fi
# HEAD must not move under the ship either. A ship that stamps, gates and uploads takes minutes, and a
# commit landing in the same tree during that window makes the stamped version.json describe a page that
# is no longer the one in the working tree. On 2026-12-10 that produced a deployment whose version.json
# recorded a different index hash from the index it served. The check below and this one close it from
# both ends: nothing uncommitted at the start, nothing moved by the end.
SHIP_HEAD=$(git rev-parse HEAD)

# ------------------------------------------------------------------ detach by design
# A ship takes about four and a half minutes: gates, upload, proof. That is longer than the command
# window most callers have, so started in the foreground it gets killed mid-gate - and a killed ship
# looks exactly like a slow one, which is how a release path silently stops releasing. So the ship
# starts itself in its own session, writes a heartbeat a caller can read, and tells the caller how to
# tell whether it is still alive, finished, or died. ORBIT_SHIP_DETACHED=1 marks the child; the
# preflight above runs in the foreground so a dirty tree or a stale branch still fails in your face.
HEARTBEAT=${ORBIT_SHIP_HEARTBEAT:-/tmp/orion-ship-heartbeat.json}
SHIPLOG=${ORBIT_SHIP_LOG:-${ORION_SHIP_LOG:-/tmp/orion-ship-$(date -u +%Y%m%dT%H%M%SZ).log}}
beat() {
  printf '{"pid":%s,"step":"%s","at":"%s","log":"%s","head":"%s"}\n' \
    "$$" "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SHIPLOG" "$SHIP_HEAD" > "$HEARTBEAT" 2>/dev/null || true
  # AND INTO THE JOB SUMMARY, WHILE THE SHIP IS STILL RUNNING. A run in progress has no log a reader can
  # fetch - GitHub answers BlobNotFound until the job ends - so on 2026-12-26 three ships were invisible
  # while they were the only thing worth watching. The summary is written as each phase begins, so the
  # phase a ship died in (or is stuck in) can be read from the run page without the log.
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    printf '<!-- ship-phase -->**ship phase:** %s at %s\n\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || true
  fi
}
# THE CHECK-ONLY DOOR DOES NOT DETACH. Detaching exists because a ship takes four and a half minutes and a caller's
# command window kills it mid-gate; a check-only run is the gates and nothing else, and it exists to be READ, so its
# exit code and its sentence have to come back to whoever ran it. Detached, it printed "this exit means the ship
# STARTED" and exited 0 on a tree whose gates refused - the same three-to-zero the bypass lint exists for, in a door
# built to prevent exactly that. Measured 2026-12-28 on the first run of SHIP_CHECKS_ONLY=1.
if [ "${SHIP_CHECKS_ONLY:-0}" = "1" ]; then
  echo "ship: checks only - not detaching, so the gate that refuses is the code you get back"
elif [ "${ORBIT_SHIP_DETACHED:-0}" != "1" ]; then
  : > "$SHIPLOG"
  ORBIT_SHIP_DETACHED=1 ORBIT_SHIP_LOG="$SHIPLOG" ORBIT_SHIP_HEARTBEAT="$HEARTBEAT" \
    setsid nohup sh "$0" "$@" >>"$SHIPLOG" 2>&1 </dev/null &
  CHILD=$!
  echo "ship: started detached, pid $CHILD"
  echo "ship: log       $SHIPLOG"
  echo "ship: heartbeat $HEARTBEAT"
  echo "ship: this exit means the ship STARTED, not that it finished - read the state with:"
  echo "ship:   node tools/ship-status.mjs"
  exit 0
fi
trap 'RC=$?; if [ "$RC" != 0 ]; then beat "failed exit $RC"; fi' EXIT
# ---------------------------------------------------------------- push, then deploy
# A build number is a name, and on 2026-12-11 one name went to two builds: two lanes stamped
# orion-web-v526 one second apart, each having read its own copy of the ledger, and both deployed. The
# local clash check cannot see the other lane until its push lands, so the ordering is what closes it:
# stamp, gate, commit, PUSH, and only then deploy. A push that loses the race throws the stamp away and
# takes the number the winner left, which is cheap because at that point nothing is live.
PUSH_TRIES=${ORBIT_PUSH_TRIES:-3}
_attempt=1
# The gates, in one function, because there are two ways to reach the upload and both must pass them.
#
# Until 2026-12-16 only the stamping branch ran them. The other branch - SKIP_STAMP=1, no build number
# spent, the bytes unchanged since the last stamp, production merely behind them - went from the stamp's
# exit 3 straight to the upload. Run 49785762752 is that branch: 513 lines of log and not one provenance
# line, over a tree that carried 22 provenance violations. A deploy that ships unchanged bytes ran no
# gates, and said nothing about it, which is the one option that should not have existed.
#
# Unchanged bytes are not the same claim as gated bytes. The last stamp proves the tree carries the id it
# stamped; it does not prove anybody read the tree since, and main moves between ships - functions/ is
# deployed and left out of the id derivation, which is how the 2026-12-15 skip shipped a route no gate had
# ever seen. So both branches run this.
#
# What stays in the stamping branch, and is not a gap: the stamp itself (this branch has no number to
# spend), the ledger row recording what the stamp wrote, the build commit and the push. Everything below
# reads the tree and must write nothing, because the skip branch has no commit to carry a write; the skip
# branch checks that the tree is still the tree after this returns.
# The sentence the run and the deployment record both carry when a tile on somebody else's host was never
# seen. Not "passed": the ship shipped, and one product was not measured. It names the product, the host,
# the status, the attempt count and when the last attempt was.
unmeasured_line() {
  node -e '
    const fs = require("fs");
    let a = [];
    try { a = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch (e) { a = []; }
    if (!Array.isArray(a) || !a.length) process.exit(0);
    const parts = a.map((u) => u.product + " (" + u.host + " answered " + u.status + " on " + u.attempts + " attempts, the last at " + u.at + ")");
    process.stdout.write("shipped with " + a.length + " product" + (a.length === 1 ? "" : "s") + " unmeasured: " + parts.join("; "));
  ' "${SHIP_UNMEASURED_FILE:-/dev/null}" 2>/dev/null || true
}
# THE ACCOUNT IS NOT THE BYTES. Measured 2026-12-24: orion-2t5, cortex-datum and prism-axd each answer every
# /api/* path with their own site's HTML 404, and the CORTEX control route answers the same way, so Pages
# Functions are not running for any project on this account. That is a fact about the account and not about the
# bytes this ship uploaded and proved live, so it is named and recorded and the ship goes out. Main's ruling,
# 2026-12-24: "an ORBIT ship continues and names the API measurement as unmeasured in the body and the log",
# because blocking every ship on a condition the deploy cannot change is how a gate becomes something people
# route around. The launcher grid still stops the ship: that one is a measurement of this page.
API_UNMEASURED_LINE="the account answers every /api/* path with the site's HTML; the Functions bundle is in the tree and could not be measured"
announce_unmeasured_api() {
  [ "${UNMEASURED_API:-0}" = "1" ] || return 0
  echo "ship: $API_UNMEASURED_LINE"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "- $API_UNMEASURED_LINE" >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || true; fi
  return 0
}
announce_unmeasured() {
  announce_unmeasured_api
  [ "${UNMEASURED_PRODUCT:-0}" = 1 ] || return 0
  _unm_line=$(unmeasured_line)
  [ -n "$_unm_line" ] || return 0
  echo "ship: $_unm_line"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$_unm_line" >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || true; fi
  return 0
}

# THESE TWO LIVE OUTSIDE prepare_and_gate(), AND THAT IS NOT STYLE. A gate fixture (tools/tests/
# ship-skip-gates.sh) reads that function's body up to the first "}" on a line of its own, so a function
# defined inside it ends the body early and every gate after it reads as running outside the gate function -
# which is exactly what happened on 2026-12-22 run 51104245894: nine gates reported as skipped by the branch
# that spends no build number, and the ship never started. A brace at column 0 inside a function is legal
# shell and still a lie to every reader that counts braces.
prepare_and_gate() {
# THE WRITE MODE, AND ONLY IN PREPARE. These three generators write deployed paths, so they run on the call
# before the stamp and never on the call after it: that call sets GATES_ONLY=1 and verifies without writing.
# On 2026-12-17 the second call re-ran lang_index.py and provenance --index after the stamp, changed
# lang/index.json, and check-build-id then graded a tree that had moved under it - run 49957866356 derived
# 6f34f1b757c5 against a 29a2a055032d stamp, with the workflow's own tree-hash step naming lang/index.json
# as the file that moved. A gate that writes to the tree it grades can never be right about it.
if [ "${GATES_ONLY:-0}" != "1" ]; then
python3 tools/lang_index.py
# per-string provenance: fails the ship when a string has no record of who wrote it, then merges the
# per-language summary the picker labels a language from into lang/index.json
python3 tools/provenance.py --lang-dir lang --index lang/index.json \
  --baseline tools/provenance-baseline.json --write-baseline tools/provenance-baseline.json
# The baseline is a recorded list of cells that shipped before the rule and whose origin nobody can name -
# by id, not a count, so it is a list of known exceptions rather than a budget. It never grows: a cell outside
# it that has no origin fails the ship above, and it is rewritten only when a cell in it gets recorded, which
# the ship then commits with the stamp.
node tools/files-list.mjs
# THE PRODUCT'S NUMBER IS READ, NOT DECIDED. version.json's `version` is this web build's number and the stamp
# moves it on every deploy; the installers have their own numbers and their own feed. This writes
# version.json's `product` block from those feeds so the page carries a number a person can actually download,
# and leaves `version` alone because the stamp and orion-desktop.yml both derive from it. Idempotent: when the
# numbers have not moved it writes nothing, so the writers check above stays honest.
node tools/resolve-product-version.mjs
fi

# THE WRITERS MUST AGREE WITH THE REPOSITORY. Measured 2026-12-24, two deploys in a row: tools/provenance.py
# writes lang/index.json with a trailing newline the commit did not carry, so the ship moved a deployed file
# before grading it, check-build-id derived 5953429b6018 against carriers saying f3ed43629af4, and no commit
# could have matched - the tree the ship grades was never the tree that was committed. tools/provenance-
# baseline.json carries the same trap one layer quieter: it lives under tools/, which the id derivation skips,
# so a drift there rewrites a tracked file at ship time and no derivation would ever say so. So the three
# writers are held to the commit: whatever they write, the repository must already hold, and every path that
# moved is named. This is a fact about the writers, not about one file - a sixth writer added later is covered.
# WHAT THAT MEANS FOR WHOEVER ADDS A DEPLOYED FILE, written here because this is the message they will
# read. A commit that adds a file to the site tree, or changes a deployed file, carries the writers' output in
# the same commit: run node tools/files-list.mjs, python3 tools/lang_index.py and tools/provenance.py, then
# node tools/stamp-build-orbit.mjs, and commit what they write. Measured 2026-12-24: two files added by the
# lang-fill lane (workers/lang-fill/src/oidc.js at 14:07Z and workers/lang-fill/test/kv-id.test.mjs at 14:18Z)
# arrived without that, and every ORBIT ship after them refused on the check below before the tag, so the host
# went on serving build 5953429b6018 while the tree moved on.
_moved=$(git diff --name-only)
if [ -n "$_moved" ]; then
  echo "ship: the writers that run before the grade moved tracked files this commit does not carry:"
  printf '%s\n' "$_moved" | sed 's/^/ship:   /'
  # A VERDICT WORD, BECAUSE A REASON NOBODY CAN GREP IS A SILENT FAILURE. Measured 2026-12-24 on run
  # 51670305877: this reason was written here in full, and the workflow's summary step still reported "the ship
  # step wrote no FAIL or COULD-NOT-RUN line, so this summary cannot say why it stopped" - because the line
  # began with "ship:" and the summary looks for a verdict. The reason now carries the word, so the summary
  # reads the same sentence the log does instead of declaring itself blind.
  echo "REFUSED: ship: commit the bytes the ship writes and ship again - a writer whose output the repository does not hold makes the tree this ship grades one no commit can match"
  exit 1
fi
# The index has to describe the tree it ships, and it has to still carry the fields the generators above do
# not compute. Both are checked here rather than assumed, on both calls: a generator that rebuilds a tracked
# file from what it knows deletes whatever a person added to it, which is how lang/index.json lost its
# provenance block whenever lang_index.py was run on its own. Read-only, so the skip branch can run it too.
python3 tools/lang_index.py --check || { echo "ship: lang/index.json does not describe this tree, or a field it carried is gone - run python3 tools/lang_index.py, commit the result, and ship again"; exit 1; }
# Every copy of the build id held equal to a fresh derivation from the tree: version.json, build.json, the
# page's meta tag, the service worker's cache name and the manifest. The id is the content hash, so a
# stale copy is a report quoting the wrong tree. It runs here, after the manifest, because the manifest
# is the last writer of a copy.
node tools/check-build-id.mjs
# A POINTER IS ONLY MEANINGFUL IF EVERY DOOR BEHIND IT OPENS. version.json names the ORBIT this page is,
# and the installers are separate releases served by the per-platform feed. Measured on 2026-12-26: the page
# said 0.6.58 while windows and linux were 0.6.42 and android 0.6.37, and it had run ahead twice in one day
# with no cut in between. The page is the version owner - orion-desktop.yml resolves a desktop cut's version
# from it - so a page naming a version with no installer behind it hands the next cut a number nobody
# published. It exits 3 when a feed cannot be read, because "could not check" is the state that let this
# through twice.
#
# REPORTING, NOT BLOCKING, UNTIL THE NUMBER IS HONEST - main's ruling, 2026-12-26. Armed as a gate it fails
# on all three platforms today (the page's 0.6.62 against installers at 0.6.42 and 0.6.37) and would freeze
# the host at a version that has no installers either: a rule that can only be satisfied by three cuts it is
# simultaneously blocking is a deadlock, and a deadlock gets routed around by the first person who needs to
# ship. The cause is that version.json's `version` is the web build's number while the installers have their
# own; the fix is to make it the product's number, resolved from the per-platform feeds. Until that lands
# this prints what it measured and the ship carries on, and its first green run will be the one that means
# something.
if node tools/check-installer-parity.mjs; then :; else _parity=$?; echo "::warning::installer parity: the page's version and the installers disagree (exit $_parity) - reported, not blocking, until version.json carries the product's number rather than the web build's"; fi
node tools/gen-walls.mjs --check
node tools/check-tree.mjs
# every flag this ship, or a workflow, passes to a script under tools/ must be a flag that script lists. A script
# that ignores an unknown flag does the wrong thing and exits 0: on 2026-12-16 the deploy audit's case step asked for
# --selftest, the script implements --self-test, and the step that was supposed to prove the instrument ran the live
# audit instead. This reads the callers so the two cannot drift, and it names both directions - the scripts refuse an
# unknown flag, and this refuses a caller that passes one.
node tools/ci/check-flags.mjs
# the other copy of the brand list: check-tree gate 32 judges this tree's copy, and a name added to
# aethon-desktop's tools/release/i18n-invariant-tokens.json never reaches it. This compares the two and
# refuses the ship on any name in one and not the other. Same file aethon-desktop runs, unedited.
node tools/brand-terms-parity-runner.mjs --local tools/brand-terms.json --remote-url https://raw.githubusercontent.com/aethongroup/aethon-desktop/main/tools/release/i18n-invariant-tokens.json
# the language ratchet is check-tree's own ceilings, three lines above: lang gaps, per-pack lag, English-identical
# values and Latin leaks are each pinned to a number that may only come down, and the key space is checked against
# lang/index.json there too. check-packs.mjs used to repeat that rule in a weaker form; it was removed on
# 2026-12-23 (7f33888) and this call was left behind, so the ship died on a module that no longer exists.
# the keys the shell actually asks for, resolved against en.json: every t('literal') and every registration key.
# check-tree measures coverage of the reference key set; this measures that the keys the page names exist at all,
# which is the hole that let seg() print raw keys in every language with the ratchet green. It exits 0 printing
# "none" when nothing is missing, and names the key and the row when something is.
node tools/keys-audit.mjs
# check-framing is retired: products are no longer embedded (all frame:false), so it found zero
# framed products and passed on that. check-products asks the question that still matters.
#
# Exit 3 from it means a product could not be measured - the account or the edge refused to answer
# (429/5xx on three attempts), not that the product is down. On 2026-12-13 that stopped a ship whose
# only fault was sentrix answering 429 while every other product answered 200, and the run read as if
# sentrix were dead; then it ended the ship as could-not-measure, which on 2026-12-22 kept publishing
# dead for hours while the tree was correct.
#
# SO THE QUESTION IS WHICH SIDE THE UNMEASURED TILE IS ON, AND NOTHING ELSE. The launcher's tiles are
# other products' sites. A gate fails when it measures the thing and finds it wrong; it reports when it
# cannot measure. Only the first stops a ship, and only when the thing it could not measure is the thing
# being shipped. A tile on somebody else's host that answered 429 is a fact about the account or the
# edge, and the ship carries on, tags, and records it by name with the status, the attempt count and the
# time - as "shipped with 1 product unmeasured", never as a pass. A tile served by SELF_HOST is this
# site, so that one stops the ship before the upload: nothing was measured about the bytes going out.
# A 404 or a shell page still exits 1 and stops the ship, which is the difference that matters.
UNMEASURED_PRODUCT=0
UNMEASURED_PRODUCT_STOPS=0
UNMEASURED_API=0
SELF_HOST="${SELF_HOST:-orion-2t5.pages.dev}"
SHIP_UNMEASURED_FILE="${SHIP_UNMEASURED_FILE:-${TMPDIR:-/tmp}/ship-unmeasured.json}"
rm -f "$SHIP_UNMEASURED_FILE"
export SELF_HOST SHIP_UNMEASURED_FILE
node tools/check-products.mjs || { rc=$?; if [ "$rc" = 3 ]; then
  if [ -s "$SHIP_UNMEASURED_FILE" ]; then
    if node -e '
        const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        process.exit(a.some((u) => u && u.own) ? 0 : 1);' "$SHIP_UNMEASURED_FILE"; then
      UNMEASURED_PRODUCT_STOPS=1
      echo "ship: the site this ship deploys was one of the products that could not be measured (see exit 3 above), so nothing is uploaded and nothing is tagged"
      exit 3
    fi
    UNMEASURED_PRODUCT=1
    echo "ship: a tile on another product's host could not be measured (exit 3 above); that is the account or the edge, not these bytes, so the ship continues and the record will name it"
  else
    echo "ship: check-products could not measure a product and wrote no note, so which product it was and whose host it is on are both unknown; the ship stops rather than treat an unknown tile as somebody else's"
    exit 3
  fi
else exit "$rc"; fi; }
# before the upload: every relative API path a page calls either has a handler in this tree or is the
# installed host's own path, listed in tools/api-host-paths.json. A Pages site answers a missing
# /api/<name> with its 404 document, which is HTML and looks alive, so nothing after the deploy can
# tell it apart from a working endpoint. This refuses the upload instead.
node tools/check-api-handlers.mjs
# wallpapers: every wall in both themes at three widths, plus the default wall's label contrast.
# The full ten-wall contrast sweep is tools/check-walls.mjs --contrast=all, run before any wallpaper
# change; it takes 88 seconds, too slow for every deploy.
beat "check-walls"
node tools/check-walls.mjs --quiet
# The launcher grid, measured in a real browser at five sizes: it must scroll, say so while there is
# more below, stop saying it at the end, and actually reach its last row. This gate has existed since
# 2026-12-09 and was in no script, so no ship ever ran it: on 2026-12-10 a wrapper run found the last
# tile unreachable at 684x412, 1280x747 and 1440x841 while every gate in this file was green. A gate
# that is not in the path passes by not running.
# Exit 3 is the gate saying it could not see the page at one size (a cold boot that outlasted its
# window), which is not the same fact as a page that disagrees with itself. It takes the same path as
# the other two could-not-measure gates in this file: the ship continues, the run ends as
# could-not-measure, and no tag is written. A red gate still stops the ship here.
LAUNCHER_RESULTS="${RUNNER_TEMP:-/tmp}/launcher-scroll-results.tsv"
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-launcher-scroll.py --results "$LAUNCHER_RESULTS" || { rc=$?; if [ "$rc" = 3 ]; then echo "ship: the launcher grid could not be measured at one or more sizes (exit 3 above); the ship continues and this run will end as could-not-measure"; else exit "$rc"; fi; }
# THE FLAG TRACKS MEASUREMENTS, NOT RUNS. Until 2026-12-30 this line set UNMEASURED_LAUNCHER=1 on exit 3 and
# nothing ever cleared it, so a ship whose gates ran twice - the first leaving 844x364 unmeasured, the second
# measuring all five sizes - ended could-not-measure on a measurement it had made, and wrote no tag for bytes
# that were live and verified. The gate now writes one line per size per run, truncated at the start of the run,
# so this reads the last verdict for each size: a run that measured three of five leaves the other two
# unmeasured, and a run that measured all five clears them all. A missing file is unknown, not clear, so the
# fallback is 1.
UNMEASURED_LAUNCHER=$(python3 tools/launcher-measurements.py --results "$LAUNCHER_RESULTS" --flag 2>/dev/null || echo 1)
# The language picker changes the running system or it restarts it: this presses the picker, asserts
# nothing navigated, and compares the repainted page string for string against a fresh load of the same
# language. Exit 3 is the same could-not-measure as the gate above (the page never became a page), and
# it takes the same path; a page that reloads or leaves words behind is red and stops the ship.
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-lang-switch.py || { rc=$?; if [ "$rc" = 3 ]; then UNMEASURED_LANGSWITCH=1; echo "ship: the language switch could not be measured (exit 3 above); the ship continues and this run will end as could-not-measure"; else exit "$rc"; fi; }
# Clipping, at the two sizes the user named: nothing in any app may be wider than the screen it is in,
# and no window may scroll sideways. Every app in APPDEF is opened at 1440x900 and 360x740 and the boxes
# are asked of the browser, because a window that overflows by 40px still looks like a window in a
# screenshot of its top-left corner. A horizontal strip that is meant to scroll (the weather app's
# hourly row) is told apart from clipping by walking up from the element to a scroll container that is
# actually overflowing, so the gate does not force a design change to go green.
# It was proven able to fail before it was wired in: pointed at a copy of this tree with one planted
# .wb{min-width:1600px}, it exits 1 with 66 of 72 surfaces failing. On the tree as it stands it exits 0
# with 72 surfaces checked.
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-clipping.py
# Icon plates: no app mark may carry a background shape. The user's rule is that every program is
# transparent with shape-only icons, and a plate, a disc or a bezel behind the glyph is the same defect
# as a tint. On 2026-12-10 all thirteen looks shipped one and no gate could see it, because a plate is
# valid SVG and renders perfectly. Wired in while it was still red, so the artwork cannot land around it.
node tools/check-icon-plates.mjs
# Icon silhouette: the mark a surface draws is the mark the shape table declares, at every size.
# On 2026-12-17 the Notes tile read as a second Files icon while every gate in this file was green:
# the art was not stale and the exporter was not wrong, the light rim every icon carries stepped out
# above a plain page silhouette as a folder tab. This one compares every master against the generator,
# every raster against its master, and the rim against the generator's declared RIM_OMIT table, so a
# shape exception cannot be tidied back and a hand-edited master cannot hide. Proven able to fail
# before it was wired in: the rim put back on notes exits 1 naming both the master and the rim row,
# the pre-fix notes-40.png exits 1 with silhouette IoU 0.901, and a changed SIL row exits 1 on all
# three notes masters. On the tree as it stands it exits 0 with 60 masters and 320 rasters.
PYTHONDONTWRITEBYTECODE=1 python3 tools/check-icon-silhouette.py
# Icon families: every card the picker offers resolves to real art, and the shell's pack agrees with it.
# The picker now governs the desktop, the grid and the dock, and its default family builds its paths at
# runtime (assets/icons5/svg/<app>-idle.svg), which check-assets cannot see because it reads quoted
# paths and a concatenated one never appears whole. A deleted master or an app added to one list and
# not the other would leave the default desktop on a fallback mark with every gate green. Proven able
# to fail before it was wired in: an id the pack does not draw exits 1 naming the missing file and the
# ICON5 disagreement, a removed idle master exits 1 naming both paths, and a default naming a family
# the picker does not offer exits 1 on the default and on the list mismatch. On this tree it exits 0
# with 14 families and 748 resolved files.
node tools/check-icon-families.mjs
# THE PAGE'S OWN INLINE SCRIPTS HAVE TO PARSE BEFORE THIS TREE IS PUSHED. On 2026-12-14 a CSS rule was
# inserted inside a JavaScript string in this page's inline script; the script stopped parsing, the shell never
# built, and what served was a wallpaper and a clock. It sat at a preview URL for over an hour and was found by
# looking at a video of a black page. Every other gate in this file reads the page as text - the markup was
# well formed and the file was the file that was meant to ship. This one asks the parser, and names the line.
python3 - <<'PYCHECK'
import glob, os, re, subprocess, sys, tempfile
NOT_JS = {'application/json', 'application/ld+json', 'importmap', 'text/template', 'text/x-template',
          'text/html', 'application/x-template'}
bad, checked, pages = [], 0, sorted(glob.glob('*.html'))
for page in pages:
    html = open(page, encoding='utf-8', errors='replace').read()
    for m in re.finditer(r'<script\b([^>]*)>(.*?)</script\s*>', html, re.S | re.I):
        attrs, code = m.group(1), m.group(2)
        if re.search(r'\bsrc\s*=', attrs, re.I):
            continue
        t = re.search(r'\btype\s*=\s*["\']?([^"\'\s>]+)', attrs, re.I)
        typ = (t.group(1) if t else 'text/javascript').lower()
        if typ in NOT_JS:
            continue
        line = html[:m.start()].count('\n') + 1
        fd, path = tempfile.mkstemp(suffix='.mjs' if typ == 'module' else '.js')
        os.write(fd, code.encode()); os.close(fd)
        r = subprocess.run(['node', '--check', path], capture_output=True, text=True)
        os.unlink(path)
        checked += 1
        if r.returncode != 0:
            # Say the page's line, not the temp file's: a number a person has to translate is a number they
            # will not use, and a check whose output nobody can act on may as well not run.
            shown = []
            for l in [x for x in r.stderr.splitlines() if x.strip()][:2]:
                m2 = re.match(r'^\S*\.m?js:(\d+)', l)
                shown.append(l.replace(m2.group(0), 'page line %d' % (line + int(m2.group(1)) - 1), 1)
                             if m2 else l)
            bad.append('%s, script starting at line %d (type=%s): %s'
                       % (page, line, typ, ' | '.join(shown)))
if bad:
    print("ship: refusing to ship - a page's own inline script does not parse:")
    for b in bad:
        print('  ' + b)
    sys.exit(1)
print('ship: %d inline script(s) across %d page(s) parse' % (checked, len(pages)))
PYCHECK
# A program whose mark this tree does not carry must not ask for the file either: the fallback to a
# letter tile is right, the 404 and console error on every load are not. tools/check-prog-marks.mjs holds
# the page's NOMARK list equal to the tree in both directions, so a mark that lands without the list being
# updated (and a list entry whose file appears) both fail here rather than going quiet.
node tools/check-prog-marks.mjs
# Every asset path the shell names must exist in the tree that ships. On 2026-12-11 the wall picker was
# reported to open with one real tile and thirty-seven blanks: the page asked for wall/201-...jpg and the
# tree did not carry it, and no gate could see it because the bytes that were there were valid and the
# missing thing was a file nobody asked git about. This reads every shipped text file, pulls out the local
# asset paths it names, and fails on one that is not there. Proven able to fail before it was wired in: a
# copy of this tree with one planted url(wall/999-not-here-dark.jpg) exits 1 and names it. On the tree as
# it stands it is green with 1061 paths across 115 files.
node tools/check-assets.mjs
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
}

# THE CHECK-ONLY DOOR, BECAUSE THE ONLY TWO DOORS WERE "RUN EACH GATE BY HAND IN AN ORDER YOU HAVE TO KNOW" AND
# "SHIP". Measured 2026-12-28: a careful lane reproduced every gate on a clean clone, ran tools/prepare-site-commit.sh
# first because that is what a person reaches for, and the writers repaired lang/index.json - so lang_index.py --check
# passed for it while the same check was red on the runner, and the lane reported a red run as locally green. The
# repair was the bug: a script that runs the writers cannot be used to check a tree whose writers were not re-run.
#
# So this runs the ship's own gate list, in the ship's own order, out of the ship's own function - there is no second
# list to drift - with GATES_ONLY=1 so none of the four writers runs, and it exits before anything is stamped,
# committed, uploaded or tagged. Under `set -e` the first gate that refuses ends this script with that gate's own
# sentence and that gate's own exit code, so what a person sees locally is line for line what the runner sees.
#
# tools/tests/ship-checks-only.sh holds it to that: red on a tree whose lang/index.json is stale, green once the
# writer has been run, and never a writer invocation on any path it takes.
if [ "${SHIP_CHECKS_ONLY:-0}" = "1" ]; then
  echo "ship: checks only - the gates run in the ship's order with no writer, and nothing is stamped, committed, uploaded or tagged"
  # WHAT THIS DOOR CANNOT ANSWER, SAID BEFORE IT ANSWERS ANYTHING. It runs no writer and no stamp, so on a tree whose
  # bytes have moved since the last stamp it will stop at check-build-id with "the id is derived from N deployed files"
  # - and that is not a finding about the tree: the ship stamps before that gate, so the ship would pass it. Saying so
  # here is the difference between a door a person trusts and a door that teaches them to ignore its reds.
  echo "ship: checks only - if this stops at check-build-id, the tree has not been stamped since its bytes moved: the ship stamps before that gate, so the ship would pass it and this door cannot. That red is not a finding about the tree. Every other red is."
  GATES_ONLY=1 prepare_and_gate
  echo "checks-only: every gate above passed on this tree. No writer ran, nothing was stamped, nothing was uploaded."
  exit 0
fi
while :; do
if [ "${SKIP_STAMP:-0}" = "1" ]; then
  COMMIT=$(git rev-parse HEAD)
  echo "ship: no new build number is spent - the bytes are unchanged since the last stamp, and this run deploys $COMMIT because production is behind it"
  beat "gating (unchanged bytes, no number spent)"
  prepare_and_gate
  # Nothing is committed on this branch, so a file the gates wrote would upload as bytes no commit names -
  # the same anonymity the build commit exists to prevent, one layer down. In a real skip tree every gate
  # here is idempotent and this prints nothing; when it does print, the tree and the last stamp disagree
  # and the answer is to ship it without SKIP_STAMP so a commit carries the difference.
  if [ "${COMMIT_DIRTY:-0}" = "0" ]; then
    LEFT=$(git status --porcelain || true)
    if [ -n "$LEFT" ]; then
      echo "ship: refusing to upload - this run spends no build number, so what ships has to be exactly what $COMMIT carries, and the gates left these files changed:" >&2
      printf '%s\n' "$LEFT" >&2
      echo "ship: ship the tree again without SKIP_STAMP so a commit carries them, then re-run this one" >&2
      exit 1
    fi
  fi
else
beat "stamping and gating (push attempt $_attempt of $PUSH_TRIES)"
# where the tree was before this attempt stamped it, so a lost race can put it back exactly
PRE_STAMP=$(git rev-parse HEAD)
# the number must come from what the remote records, so the remote is re-read before every attempt.
# An offline ship cannot read it, and says so: stamp-build then refuses unless ORBIT_SHIP_OFFLINE=1,
# which is the same flag this line honours.
if [ "${ORBIT_SHIP_OFFLINE:-0}" = "1" ]; then
  echo "ship: ORBIT_SHIP_OFFLINE=1, so the pushed ledger was NOT re-read before this attempt"
else
  git fetch -q "$SHIP_REMOTE" main:refs/remotes/origin/main
fi
# Exit 3 from the stamp means there was nothing to do: these exact bytes are already deployed, so this run
# has no work. That is a skip, not a failure - the site is right and only the run is empty (ORBIT deploy
# 49162289174 went red after its tree had already shipped, because two pushes landed inside one deploy and
# the older run shipped both). Exit 0 here, with the sentence already on stderr, so the run is green and the
# log says why. A stamp that refuses for any other reason still exits 1 and still stops the ship.
STAMP_RC=0
# ORBIT_SHIP tells the stamp that this is the ship, so the ledger entry it writes says the host was asked
# ("host build.json read at ..."). A stamp run on a laptop records "local run, not deployed" instead, and an entry
# without that evidence is not a reason for the next deploy to skip. Two laptop stamps on 2026-12-16 made a deploy
# skip shipping while production served an older build.
# The order is printed on every run, because the file's line numbers are not the order a run takes: a call inside a
# function can be defined above the stamp and still run after it.
# Every generator that writes a deployed path runs here, immediately before the stamp, so the stamp describes the
# tree that will actually ship. lang/index.json was the file that moved on 2026-12-16: 18,277 bytes at the pre-ship
# check and 31,820 bytes after the stamp, which is a generated file being written after the id that describes it.
# Nothing may write a deployed path after this point; the hash assertion below enforces it.
# Every generator that writes a deployed path is inside prepare_and_gate, and this branch now calls it here, before
# the stamp, so the stamp describes the tree that will actually ship. lang/index.json was the file that moved on
# 2026-12-16: 18,277 bytes at the pre-ship check and 31,820 bytes after the stamp, which is a generated file being
# written after the id that describes it. Nothing may write a deployed path after this point; the hash assertion
# below enforces it.
prepare_and_gate
echo "ship: order: the gates and generators have run, the stamp runs now"
node tools/ci/tree-hashes.mjs > /tmp/ship-pre-stamp.txt
ORBIT_SHIP=1 node tools/stamp-build-orbit.mjs || STAMP_RC=$?
node tools/ci/tree-hashes.mjs > /tmp/ship-post-stamp.txt
if ! diff -q /tmp/ship-pre-stamp.txt /tmp/ship-post-stamp.txt >/dev/null; then
  echo "ship: the stamp wrote these deployed paths:"
  diff -u /tmp/ship-pre-stamp.txt /tmp/ship-post-stamp.txt | grep -E '^[+-][0-9a-f]{64} |^[+-]UNREADABLE ' | head -40
fi
# Nothing may write a deployed path after the stamp. The id describes the tree at the moment it is written, so a
# generator that runs afterwards makes every copy of it a description of a tree that no longer exists. On 2026-12-16
# lang/index.json was regenerated in the ship and the id moved between the stamp and the next read.
if [ "$STAMP_RC" = "0" ]; then
  node tools/ci/tree-hashes.mjs > /tmp/ship-after-stamp-1.txt
  if ! diff -q /tmp/ship-post-stamp.txt /tmp/ship-after-stamp-1.txt >/dev/null; then
    echo "FAIL: a deployed path changed immediately after the stamp, so the id no longer describes this tree:" >&2
    diff -u /tmp/ship-post-stamp.txt /tmp/ship-after-stamp-1.txt | grep -E '^[+-][0-9a-f]{64} ' | head -20 >&2
    exit 1
  fi
fi
# What the stamp changed, named. On 2026-12-16 a clean tree passed check-build-id, the ship's own stamp rewrote
# index.html to different bytes while keeping the same id, and the check that ran afterwards disagreed with itself -
# with nothing saying which file moved. This prints it, so the next run names the file instead of the symptom.
if [ "$STAMP_RC" = "0" ]; then
  echo "ship: what the stamp wrote on top of the commit:"
  git --no-pager diff --stat || true
  # The re-derivation lives in the stamp itself (tools/stamp-build-orbit.mjs derives again on the tree it just
  # wrote and refuses when the answer moved), not here: a gate added at this point runs outside prepare_and_gate(),
  # so the branch that spends no build number would skip it - tools/tests/ship-skip-gates.sh refuses exactly that,
  # and it refused this line.
fi
if [ "$STAMP_RC" = "3" ]; then
  # The stamp says these bytes carry the id that was last stamped. That is NOT the same claim as
  # "production is serving them", and on 2026-12-15 the difference cost a route: functions/api/probe.js
  # landed on main, build-id.mjs leaves functions/ out of the derivation, so the id did not move, the stamp
  # exited 3, this script exited 0, and the run went green while production still served e1d5545 from
  # ninety minutes earlier. /api/probe answered 404 from the catch-all and nothing anywhere was red.
  # The only evidence a skip may rest on is the newest production deployment's own commit.
  DECIDE_RC=0
  node tools/ship-decide.mjs --shipped "$(git rev-parse HEAD)" --project orion || DECIDE_RC=$?
  if [ "$DECIDE_RC" = "0" ]; then
    echo "ship: SKIP - production already serves this commit, so this run deployed nothing."
    echo "ship: SKIP - this is a skip, not a deploy; the line above names the deployment that is already serving it."
    exit 0
  fi
  if [ "$DECIDE_RC" = "2" ]; then
    echo "ship: the newest production deployment could not be read, so this run may NOT skip; it deploys the tree instead" >&2
  fi
  # Deploy the tree without spending a number: the bytes are unchanged, only production is behind them.
  SKIP_STAMP=1
  continue
fi
if [ "$STAMP_RC" != "0" ]; then
  exit "$STAMP_RC"
fi
GATES_ONLY=1 prepare_and_gate
# Nothing wrote a deployed path while the gates ran. That is a measurement, not a promise: the same hash of
# every deployed path as the moment the stamp finished, taken again after the gates, so a generator that
# creeps back in here is named by file instead of being found later as a build id that disagrees with itself.
if [ "$STAMP_RC" = "0" ]; then
  node tools/ci/tree-hashes.mjs > /tmp/ship-after-gates.txt
  if ! diff -q /tmp/ship-post-stamp.txt /tmp/ship-after-gates.txt >/dev/null; then
    echo "FAIL: a deployed path changed while the gates ran, after the stamp, so the id no longer describes this tree:" >&2
    diff -u /tmp/ship-post-stamp.txt /tmp/ship-after-gates.txt | grep -E '^[+-][0-9a-f]{64} ' | head -20 >&2
    exit 1
  fi
fi
# The build commit is made HERE, after the stamp and the gates, so the commit the upload names is the
# commit that contains the stamped tree. It used to be made before the stamp, which meant the uploaded
# bytes were never the committed bytes: a killed run left a stamped tree behind, the next run's commit
# swept it in, and on 2026-12-10 that produced a deployment whose version.json recorded one index hash
# while serving another. One commit, one tree, and nothing in it that this ship did not write.
# What this build wrote, recorded in the ledger entry the stamp just appended. The deploy guard asks this
# record which files a stamp commit may touch, because a list kept by hand in the deploy workflow drifted from
# the generator and on 2026-12-14 called a pure stamp commit "source files" - it listed build.json, version.json
# and files.txt, and the stamp also writes boot.html, motion.html, opening.html, sw.js, manifest-files.json and
# this ledger. Recorded here rather than in stamp-build.mjs so there is one place that knows the order of the
# ship, and it is the file that already reads the ledger before stamping.
BUILD_ID=$(python3 -c 'import json;print(json.load(open("build.json"))["build"])') || { echo "ship: build.json has no build id, so the files this ship wrote cannot be recorded" >&2; exit 1; }
python3 - "$BUILD_ID" <<'PYLEDGER'
import json, subprocess, sys
bid = sys.argv[1]
out = subprocess.run(["git", "status", "--porcelain"], capture_output=True, text=True, check=True).stdout
files = []
for line in out.splitlines():
    if not line.strip():
        continue
    path = line[3:]
    if " -> " in path:
        path = path.split(" -> ", 1)[1]
    files.append(path.strip().strip('"'))
doc = json.load(open("tools/build-stamps.json"))
rows = doc["stamps"] if isinstance(doc, dict) else doc
for row in reversed(rows):
    if isinstance(row, dict) and row.get("build") == bid:
        row["files"] = sorted(set(files))
        # The tree this build wrote, file by file, as git object ids. The deploy guard's question is "is
        # this commit's tree the tree the ship wrote", and one hash per file answers it without the guard
        # knowing what a stamp looks like. A shape rule over index.html cannot: the stamped page carries a
        # meta build, a meta stamp and sixteen ?v= references, so a rule that strips only the build id
        # refused this ship's own commit (9d0b03d / 6cdcd9311844) on 2026-12-15 while accepting a planted
        # title change on a one-line fixture. The ledger cannot record its own hash - a file cannot contain
        # it - so the guard checks that this file is listed and does not compare its bytes.
        hashes = {}
        for p in sorted(set(files)):
            if p == "tools/build-stamps.json":
                continue
            r = subprocess.run(["git", "hash-object", "--", p], capture_output=True, text=True)
            if r.returncode != 0:
                sys.exit("ship: git hash-object could not read %s, so the ledger cannot record the tree this build wrote" % p)
            hashes[p] = r.stdout.strip()
        row["hashes"] = hashes
        break
else:
    sys.exit("ship: the ledger has no entry for build %s, so the files it wrote cannot be recorded" % bid)
with open("tools/build-stamps.json", "w") as f:
    json.dump(doc, f, indent=1)
    f.write("\n")
print("ship: ledger entry for %s lists the %d file(s) this build wrote, with %d hash(es)" % (bid, len(set(files)), len(row.get("hashes") or {})))
PYLEDGER
NO_TAG=1 sh tools/commit-build.sh
COMMIT=$(git rev-parse HEAD)
LEFT=$(git status --porcelain | grep -v '^??' || true)
if [ -n "$LEFT" ]; then
  echo "ship: refusing to upload - the tree still differs from commit $COMMIT after committing the build:" >&2
  printf '%s\n' "$LEFT" >&2
  exit 1
fi
if [ "$(git rev-parse HEAD)" = "$SHIP_HEAD" ] && [ "${COMMIT_DIRTY:-0}" = "0" ]; then
  echo "ship: note - the build commit changed nothing, so $COMMIT is the commit the ship started from"
fi
# A PUSH FROM A DETACHED HEAD PUSHES WHATEVER THE LAST STEP LEFT BEHIND. On 2026-12-22 a rebase stopped on
# a conflict, the push ran against the detached HEAD, and a revert with nothing on top landed on main for a
# minute - the state a rebase leaves you in is exactly when nobody is looking. Both checks run before the
# push and name the state rather than the symptom.
if ! git symbolic-ref -q HEAD >/dev/null; then
  echo "ship: refusing to push - HEAD is detached, so the commit that would land is not a branch tip. A rebase or a checkout left it there: finish it, check out the branch, and run again." >&2
  exit 1
fi
if [ -d "$(git rev-parse --git-dir)/rebase-merge" ] || [ -d "$(git rev-parse --git-dir)/rebase-apply" ]; then
  echo "ship: refusing to push - a rebase is in progress in this tree. Finish or abort it before shipping." >&2
  exit 1
fi
# The push, before anything is deployed.
if git push "$SHIP_REMOTE" HEAD:main; then
  echo "ship: pushed commit $COMMIT"
else
  if [ "$_attempt" -ge "$PUSH_TRIES" ]; then
    echo "ship: the push lost the race $_attempt times, so this run stops here. Nothing was deployed and the tree is not stamped." >&2
    echo "ship: run it again once the other lane's push has settled." >&2
    beat "failed: push rejected $PUSH_TRIES times"
    exit 1
  fi
  # THE RETRY DOES NOT MERGE. Measured 2026-12-21, run 50781237327: the push of the stamp commit was
  # rejected, and the retry merged origin/main into this tree so the next push would land. That moved HEAD
  # from f1754cd8 to eca3c11c inside the run, so check-build-id derived the id of a tree this run never
  # built (e1e848e97bca against a stamp of f1b7f3c0b358) and refused. The refusal was right and the retry
  # was wrong: publishing that tree would have put a combination of two commits' sources live under one
  # commit's name, assembled after the build. A label re-derived afterwards would be honest about the
  # bytes and still describe a tree nobody tested. So a rejected push stops the ship here.
  #
  # Nothing has been uploaded at this point - the push is the step before the upload - and the next push
  # of the same commit is a fresh run that builds the head it publishes. A red on a busy repository is
  # the price and it is the right price.
  git fetch -q "$SHIP_REMOTE" main:refs/remotes/origin/main 2>/dev/null || true
  REMOTE_HEAD=$(git rev-parse --short refs/remotes/origin/main 2>/dev/null || echo unreadable)
  echo "ship: push rejected - the remote moved while this run was building. Stopping before anything is uploaded." >&2
  echo "ship: this run built $SHIP_HEAD and stamped $COMMIT; the remote's main is now $REMOTE_HEAD." >&2
  echo "ship: nothing was deployed and nothing was stamped. Re-run the ship on the current main - a retry across a merge would publish a tree no run built." >&2
  beat "failed: push rejected, nothing deployed"
  exit 1
fi
fi
SHIP_STAGE="upload"
beat "pushed $COMMIT, uploading"
echo "ship: uploading commit $COMMIT"
# The token comes from the environment when the ship runs in CI, and from the local vault when it
# runs on an agent's machine. The caller never has to remember which: the script resolves it.
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  export CLOUDFLARE_API_TOKEN="$(cat /home/sandbox/.vault/cloudflare-pages-token-aethon-pages-deploy-b80b35/password)"
fi
export CLOUDFLARE_ACCOUNT_ID=958e5017e0e74e6858938ea978382ae9
# What is about to be uploaded, hashed before the upload. The proof that follows compares the host
# against THIS, not against the tree as it is two minutes later: on 2026-12-17 the record push was
# rejected, its rebase pulled another lane's README into the working tree after the upload, and
# verify-live then hashed a file the deployment never carried.
UPLOAD_COMMIT=$(git rev-parse HEAD)
# Not /tmp: a manifest that vanishes between the upload and the proof turns the proof back into a tree
# walk without saying so. RUNNER_TEMP lives as long as the job, is outside the tree (so it is never
# uploaded), and if it is gone verify-live refuses rather than falls back.
UPLOAD_MANIFEST="${RUNNER_TEMP:-/tmp}/orion-upload-manifest.txt"
node tools/verify-live.mjs --write-manifest "$UPLOAD_MANIFEST"
test -s "$UPLOAD_MANIFEST" || { echo "ship: the upload manifest was not written to $UPLOAD_MANIFEST, so the proof that follows would have nothing to compare against - refusing to upload" >&2; exit 1; }
# THE UPLOAD IS THE ONE COMMAND IN THIS SCRIPT WITH NO CEILING OF ITS OWN, AND IT IS WHERE THREE SHIPS HUNG.
# 2026-12-26: runs 51951138585, 51952971036 and 51953605637 each sat inside this step past the 600s the live
# proof allows, the host never changed, and none of them wrote a line saying why - because wrangler was still
# running. npx can also spend unbounded time fetching the package before it starts. So the upload is bounded
# and its timeout is a could-not-run with a sentence, not a silence: 124 is the fleet's timeout code, and the
# bytes are not claimed to have reached the host because the command was stopped before it said so.
UPLOAD_TIMEOUT_SECONDS=${UPLOAD_TIMEOUT_SECONDS:-900}
OUT=""
_urc=0
_ustart=$(date +%s)
if [ "$COMMIT_DIRTY" = "1" ]; then
  OUT=$(timeout "$UPLOAD_TIMEOUT_SECONDS" npx --yes wrangler@3.90.0 pages deploy . --project-name=orion --branch=main --commit-hash "$COMMIT" --commit-dirty=true 2>&1) || _urc=$?
else
  OUT=$(timeout "$UPLOAD_TIMEOUT_SECONDS" npx --yes wrangler@3.90.0 pages deploy . --project-name=orion --branch=main --commit-hash "$COMMIT" 2>&1) || _urc=$?
fi
_udur=$(( $(date +%s) - _ustart ))
# THE UPLOAD'S OWN NUMBER, IN THE LOG AND IN THE SUMMARY. Thirteen minutes is normal for this repository, and
# on 2026-12-26 three runs were called hung because nobody could see that the upload was still working: the
# step had been in progress for longer than the live proof's window, and the window only starts when the
# upload returns. A reader needs the upload's duration as its own number, not as a step that overran.
echo "ship: the upload took ${_udur}s (ceiling ${UPLOAD_TIMEOUT_SECONDS}s)"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf '**upload:** %ss (ceiling %ss)\n\n' "$_udur" "$UPLOAD_TIMEOUT_SECONDS" >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || true
fi
if [ "$_urc" = "124" ]; then
  printf '%s\n' "$OUT" | tail -4 >&2
  echo "COULD-NOT-RUN: the upload did not finish within ${UPLOAD_TIMEOUT_SECONDS}s, so wrangler was stopped and nothing here says what reached the host. This is not a failed deploy and not a pass." >&2
  beat "could-not-run: the upload hit its ${UPLOAD_TIMEOUT_SECONDS}s ceiling"
  exit 3
elif [ "$_urc" != "0" ]; then
  printf '%s\n' "$OUT" | tail -4 >&2
  echo "ship: wrangler exited $_urc, so the upload did not complete" >&2
  beat "failed: the upload exited $_urc"
  exit "$_urc"
fi
printf '%s\n' "$OUT" | tail -4
DEPLOY=$(printf '%s\n' "$OUT" | grep -o 'https://[a-z0-9]*\.orion-2t5\.pages\.dev' | tail -1)
if [ -z "$DEPLOY" ]; then echo "ship: no deployment URL in the deploy output - refusing to claim this landed" >&2; exit 1; fi
# THE TWO FACTS A READER OF THIS RUN NEEDS, written where the workflow can read them: the deployment this ship
# created, and the commit the upload was built from. A run's own SHA is what the run was created FOR; a rebase
# between the push and the upload means the tree it published is a later commit. On 2026-12-17 that difference
# made the record step refuse to record a deployment that had shipped, been proved and been tagged - run
# 49960382373: "the newest deployment on orion is ... on commit 289462d3d481, and this run is for 1224c21ae1c4 -
# nothing was recorded", exit 3. Neither number is wrong. Comparing them without saying which is which is.
#
# FIELD ONE IS THE STATE, IN BOTH SHAPES. This file has two writers - "deployed <url>" here and
# "bytes-live-untagged <url>" at the could-not-measure exit - and until 2026-12-25 the first said "deployment".
# Both shapes happened to put the URL in field two, so every reader that used awk survived and only the one
# that used cat broke; and the shape it broke on is written exclusively on a red path, so no successful ship
# ever exercised it. Two shapes with the same field order is luck, not a contract. State first, always.
printf 'deployed %s\ncommit %s\n' "$DEPLOY" "$COMMIT" > "${SHIP_OUTCOME_FILE:-${TMPDIR:-/tmp}/ship-outcome}" 2>/dev/null || true
echo "ship: deployment $DEPLOY"
# --- the deployment record, written here and not after this script returns ---------------------
# A deployment that is live is attributable whether or not the proof that follows passes. This line used to
# be written by the workflow after ship.sh returned, so a failure anywhere below left a live deployment with
# no line: on 2026-12-16T16:38Z run 49847670175 uploaded its own stamp commit, failed later in the same run,
# and the record step never ran - which is why orion-2t5 then served a deployment no run of this workflow
# named. It is retried because the host's deployment list can lag the upload by a few seconds, and a recorder
# that reads the previous deployment writes nothing at all.
record_line_present() {
  node -e '
    const fs = require("fs");
    const p = "tools/ci/surface-deployments.jsonl";
    if (!fs.existsSync(p)) process.exit(1);
    const c = process.argv[1];
    const hit = fs.readFileSync(p, "utf8").split("\n").filter(Boolean).some((l) => {
      try { const j = JSON.parse(l); return j.surface === "orion-2t5" && (j.commit === c || j.run_commit === c); }
      catch (e) { return false; }
    });
    process.exit(hit ? 0 : 1);' "$COMMIT"
}
RECORD_FAILED=0
SHIP_STAGE="record"
if [ "${SKIP_RECORD:-0}" != "1" ]; then
  RECORDED=0
  for _rattempt in 1 2 3 4 5 6 7 8; do
    node tools/ci/record-deployment.mjs --surface orion-2t5 --project orion --from-host \
      --unmeasured-file "$SHIP_UNMEASURED_FILE" \
      --commit "$COMMIT" --run-id "${GITHUB_RUN_ID:-0}" --workflow "${RECORD_WORKFLOW:-orion-web-deploy.yml}" || true
    if record_line_present; then RECORDED=1; break; fi
    # Say what is happening and how long it can last. Eight attempts eighty seconds apart is the worst case,
    # and a deploy that must not lose its line is worth that - but a ship that sits silent for eighty seconds
    # reads as hung, and the next person kills it. This line is the difference between waiting and stuck.
    echo "ship: waiting for the record to name $COMMIT - attempt $_rattempt of 8, up to $(( 8 * 10 ))s in total, next try in 10s"
    sleep 10
  done
  if [ "$RECORDED" = "1" ]; then
    # THE LEDGER ROW FOR THIS BUILD MUST NAME THE DEPLOYMENT IT JUST MADE. A row written by a local stamp says
    # "local run, not deployed", which is true when it is written and stops being true the moment those bytes
    # ship: on 2026-12-17 rows 635, 636 and 637 still read that way while 636 and 637 were deployed and tagged.
    # The proof is the record line written above, for this surface at this commit - the same line this commit
    # carries - and with no such line the row is left exactly as it was, because a ledger that guesses is worse
    # than one that understates.
    # WHICH BUILD, IN BOTH PATHS. BUILD_ID is set in the branch that stamps; the branch that spends no number
    # exits before that assignment, and on 2026-12-17 run 49973367109 the call below arrived with an empty
    # --build and refused with its usage line while the run went on to fail for another reason. build.json is
    # the same id either way, and it is the tree's own answer.
    MARK_BUILD=${BUILD_ID:-$(node -e 'process.stdout.write(String(require("./build.json").build))' 2>/dev/null || true)}
    if [ -z "$MARK_BUILD" ]; then
      echo "ship: build.json carries no build id, so the ledger row cannot be marked; the deployment line still names this run" >&2
    else
      node tools/ci/ledger-mark-deployed.mjs --build "$MARK_BUILD" --commit "$COMMIT" --run-id "${GITHUB_RUN_ID:-0}" \
        || echo "ship: the ledger row for $MARK_BUILD was not marked deployed (the line above says why); the deployment line still names this run" >&2
    fi
    # commit-record.sh stages only the record file, so the row has to be staged before it commits - that is what
    # makes the row and the deployment line travel together instead of needing a second push after the tag.
    if [ -n "$(git status --porcelain -- tools/build-stamps.json)" ]; then
      git add -- tools/build-stamps.json
    fi
    bash tools/ci/commit-record.sh orion-2t5 || echo "ship: the line is written and the commit that carries it did not push; the workflow's verify step will say so" >&2
  else
    echo "FAIL: these bytes are live and no record line names commit $COMMIT. The deployment happened; the record did not." >&2
    RECORD_FAILED=1
  fi
fi
beat "uploaded $DEPLOY, verifying"
# The verifier reads production, and production is served by the edge: right after an upload the old bytes
# can still be what a request sees for a short while. On 2026-12-11 that turned a good deploy into
# "verify-live FAILED" plus no tag, which is worse than having no verifier at all - it teaches everyone to
# ignore one. So the live check is retried over a bounded window instead of once, and if it still fails the
# message names what was expected and what was seen at the last attempt (verify-live already prints both
# digests per file). Bounded, never endless - see the window below, which asks the deployment's own status
# before it blames the edge.
SHIP_STAGE="proof"
# Rule 3, the cheap half: nothing may move the tree after the last upload. The record push above can be
# rejected, and commit-record.sh answers a rejection with a rebase of this very working tree, so the tree
# that gets proved can be a tree nobody uploaded. Measured here rather than argued: re-hash the tree and
# compare with the manifest written before the upload. The record line lives under tools/, which this
# walk skips, so the record commit itself does not trip this - only a file that would have been published
# differently does.
PRE_VERIFY_MANIFEST="${RUNNER_TEMP:-/tmp}/orion-pre-verify-manifest.txt"
node tools/verify-live.mjs --write-manifest "$PRE_VERIFY_MANIFEST"
# THE PROOF IS ANCHORED ON THE UPLOADED BYTES, NOT ON HEAD. A record push that is rejected is answered
# with a rebase of this working tree, so HEAD can move to a newer main while the upload is untouched -
# and that used to fail the whole deploy even though the live bytes were exactly the uploaded ones. What
# must hold is that the live bytes equal the uploaded manifest, and verify-live below checks that against
# $UPLOAD_MANIFEST, which is written before the upload and does not move with the tree. So a moved tree
# is a note naming both commits, and the comparison target stays the upload.
if ! diff -q "$UPLOAD_MANIFEST" "$PRE_VERIFY_MANIFEST" >/dev/null 2>&1; then
  echo "NOTE: main moved after the upload. Uploaded from commit $UPLOAD_COMMIT; HEAD is $(git rev-parse HEAD) now." >&2
  echo "NOTE: this proof is about the uploaded bytes, and the live check below compares against the manifest written before the upload. The files that differ in this tree:" >&2
  diff "$UPLOAD_MANIFEST" "$PRE_VERIFY_MANIFEST" | grep -E '^[<>]' | head -10 >&2 || true
fi
# THE DEPLOYMENT HAS ITS OWN STATUS, AND IT KNOWS MORE THAN THE EDGE DOES. Polling the URL blind tells us
# the edge has not caught up and nothing about whether it will. On 2026-12-24 that cost a ship: eight
# attempts over two minutes, "production still served the previous bytes", and the honest reading was that
# we had stopped looking. So the wait asks the deployment first, and the URL second.
#
# A deployment's status is read from the Pages API by the alias this run just printed. It answers nothing
# when the token or the project cannot be reached - and "we could not ask" must never be reported as a
# verdict, so an unreadable status is its own word.
pages_deploy_status() {
  local alias=$1 proj=${PAGES_PROJECT:-orion-2t5} acct=${PAGES_ACCOUNT:-958e5017e0e74e6858938ea978382ae9}
  [ -n "${CLOUDFLARE_API_TOKEN:-}" ] || return 0
  curl -fsS --max-time 20 -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$acct/pages/projects/$proj/deployments?per_page=20" 2>/dev/null \
  | python3 -c 'import json,sys
alias=sys.argv[1]
try: d=json.load(sys.stdin)
except Exception: sys.exit(0)
for row in (d.get("result") or []):
    if (row.get("url") or "").rstrip("/")==alias.rstrip("/"):
        st=(row.get("latest_stage") or {}).get("status") or row.get("status") or ""
        print(st); break' "$alias" 2>/dev/null || true
}

# WHAT THE WINDOW IS FOR. A Pages edge can take minutes to roll. The window is ten minutes with a backoff
# that starts short and grows, because the first seconds are when a fast roll lands and the last minutes
# are when a slow one does.
VERIFY_WINDOW_SECONDS=${VERIFY_WINDOW_SECONDS:-600}
_vattempt=1
_vstarted=$(date +%s)
_verdict=""
while :; do
  if node tools/verify-live.mjs --deploy "$DEPLOY" --prod https://orion-2t5.pages.dev --manifest "$UPLOAD_MANIFEST"; then
    [ "$_vattempt" -gt 1 ] && echo "verify-live: passed on attempt $_vattempt"
    _verdict=live
    break
  fi
  _elapsed=$(( $(date +%s) - _vstarted ))
  if [ "$_elapsed" -ge "$VERIFY_WINDOW_SECONDS" ]; then
    _verdict=expired
    break
  fi
  _vattempt=$((_vattempt + 1))
  _wait=$(( _vattempt * 15 )); [ "$_wait" -gt 90 ] && _wait=90
  _left=$(( VERIFY_WINDOW_SECONDS - _elapsed )); [ "$_wait" -gt "$_left" ] && _wait=$_left
  echo "verify-live: the edge is not there yet, attempt $_vattempt in ${_wait}s (${_elapsed}s of ${VERIFY_WINDOW_SECONDS}s used)"
  sleep "$_wait"
done
if [ "$_verdict" = expired ]; then
  # TWO DIFFERENT FACTS, TWO DIFFERENT WORDS. A deployment that reports success while the edge never
  # serves the bytes is a propagation problem worth chasing; a deployment still rolling when we stopped
  # looking is our patience running out, and calling that FAILED teaches everyone to ignore the word.
  _status=$(pages_deploy_status "$DEPLOY")
  case "$_status" in
    success)
      echo "verify-live FAILED: the deployment reported success and the edge still serves the previous bytes after ${VERIFY_WINDOW_SECONDS}s over $_vattempt attempt(s). The per-file line above names the expected and the seen digest." >&2
      beat "failed: verify-live after ${VERIFY_WINDOW_SECONDS}s"
      exit 1 ;;
    "" )
      echo "COULD-NOT-RUN: the edge did not serve the uploaded bytes within ${VERIFY_WINDOW_SECONDS}s and the deployment's own status could not be read, so whether this is a propagation fault or a slow roll was never measured. The per-file line above names the expected and the seen digest." >&2
      beat "could-not-run: verify-live window expired, deployment status unreadable"
      exit 3 ;;
    * )
      echo "COULD-NOT-RUN: the edge did not serve the uploaded bytes within ${VERIFY_WINDOW_SECONDS}s and the deployment's own status was '$_status' when we stopped looking, so this run ran out of patience rather than proving a fault. The per-file line above names the expected and the seen digest." >&2
      beat "could-not-run: verify-live window expired, deployment '$_status'"
      exit 3 ;;
  esac
fi
# and the deploy carries its Functions bundle. A Pages site uploaded without functions/ answers every
# path with its own page: a 200, alive-looking, wrong, and no error anywhere - the same shape as the
# /api/* 404s that stood here until 2026-12-09. The assertion is aethon-desktop's, called at a pinned
# commit rather than copied; the path is /api/probe, which answers 200 application/json and exists only
# when the bundle does. It used to be /probe, a text/plain marker, and on 2026-12-15 the gates lane read
# the same 200 and concluded the marker must be a static file, which would have made this step
# decoration. The local Pages router settles it: with functions/ present /probe answers 200 text/plain,
# and with functions/ removed it answers 404 text/html like any unknown path. Both are true, but a
# marker that is text/plain cannot be told apart from a static file by its own bytes, so the gate now
# reads a route whose content type can only come from a Function. functions/api/[[path]].js answers
# every other /api/* path with a JSON 404, so /api/probe is the one /api path whose 200 means the bundle
# ran. --expect-json makes the shared script refuse anything that is not JSON.
# Exit 3 from it means the account's Functions are not answering at all, so whether this deployment is
# invoking its bundle was never measured - a 404 from a dead account and a 404 from a missing bundle are
# the same bytes. On 2026-12-13 that redded a deploy whose 966 files were byte-identical on production and
# which had uploaded its bundle. So a 3 is recorded, the ship carries on and tags, and the run ends as
# could-not-measure; a 1 still stops the ship here, which is the difference that matters.
node tools/assert-pages-api.mjs "$DEPLOY" /api/probe --expect-json || { rc=$?; if [ "$rc" = 3 ]; then UNMEASURED_API=1; echo "ship: the API assertion could not measure (exit 3 above); the ship continues and this run will end as could-not-measure"; else exit "$rc"; fi; }
# and every /api/* path answers as an API, not as the site's own HTML document. On 2026-12-10 this
# site answered /api/apps with Pages' 404 page (text/html, 762 bytes) on five deploys in a row while
# its own page called that path: nothing in this script looked, so nothing said anything.
# ITS OWN CASES FIRST. A gate that cannot tell a slow rollout from a missing bundle produces one red for two
# facts; the self-test drives the three answers with a realistic stale page rather than a two-byte body.
node tools/check-api-json.mjs --self-test || { echo "ship: the API gate's own cases do not pass, so its verdict would mean nothing" >&2; exit 1; }
node tools/check-api-json.mjs --deploy "$DEPLOY" || { rc=$?; if [ "$rc" = 3 ]; then UNMEASURED_API=1; echo "ship: the /api/* paths could not be measured (exit 3 above); the ship continues and this run will end as could-not-measure"; else exit "$rc"; fi; }
# The bytes are live and correct; now the record has to name where they came from.
node tools/check-deploy-commit.mjs --project orion --account "$CLOUDFLARE_ACCOUNT_ID" --commit "$COMMIT"
# the loop exists for the push, not for the deploy: once the deploy has been proved there is nothing to
# retry, and without this the body runs a second time and re-stamps a tree that is already live
break
done
# A measurement that could not run stops the ship BEFORE the tag. Until 2026-12-16 this block sat after
# the tag and the push, so a run that had measured nothing about its own bundle still tagged the build,
# printed "done: $TAG pushed", and then said could-not-measure - a completed ship in the record and in
# the log, with the missing measurement as a footnote. The bytes are live either way: the upload and
# verify-live have both passed by here, and that is a real proof of the bytes. What is missing is a
# measurement of what those bytes do, so this run names the deployment it left live, writes no tag, and
# claims no completed ship. tools/tests/ship-unmeasured.sh fails if the tag ever moves back above this.
# A product on somebody else's host is NOT in this condition. It is the same shape of fact as the three
# below - a measurement that never ran - but not the same consequence: the API, the launcher grid and the
# page itself are the thing being shipped, and a tile on another host is not. Stopping here for it is what
# kept publishing dead on 2026-12-22 while the bytes were correct, so it is recorded instead
# (announce_unmeasured) and the ship goes out.
# The API measurement is deliberately NOT in this condition. It reports the account, not these bytes, and it is
# named by announce_unmeasured_api() wherever this run records itself. The launcher grid is in it because that is
# a measurement of this page and there is no other place it can be taken.
if [ "${UNMEASURED_LAUNCHER:-0}" = 1 ] || [ "${UNMEASURED_LANGSWITCH:-0}" = 1 ]; then
  if [ "${UNMEASURED_LAUNCHER:-0}" = 1 ]; then
    launcher_missing=$(python3 tools/launcher-measurements.py --results "$LAUNCHER_RESULTS" 2>/dev/null | paste -sd';' - | sed 's/;/; /g' || true)
    [ -n "$launcher_missing" ] || launcher_missing="unknown - the gate wrote no per-size results file, so which sizes it measured is unknown"
    echo "COULD-NOT-RUN: the launcher grid was not measured at: $launcher_missing"
    echo "               (see check-launcher-scroll exit 3 above; every other size was measured)."
  fi
  if [ "${UNMEASURED_LANGSWITCH:-0}" = 1 ]; then
    echo "COULD-NOT-RUN: the language switch was not measured - the page never became a page inside"
    echo "               the gate's window (see check-lang-switch exit 3 above), so whether the picker"
    echo "               repaints or restarts the system is unknown for these bytes."
  fi
  echo "ship: the bytes at $DEPLOY are live and verify-live passed, but this run did not measure what they"
  echo "      do, so it writes no tag and claims no completed ship. This is not a pass and not a red."
  # The caller has to be able to tell "live and untagged" from "nothing uploaded", because the two need
  # different reactions. The file is written outside the tree on purpose: ship.sh refuses a tree holding
  # a file no commit names, and the next run would refuse this one's leavings.
  # State first, as in the other shape above: "bytes-live-untagged <url>". A reader can take field one for the
  # state and field two for the deployment without knowing which shape it was handed.
  printf 'bytes-live-untagged %s\n' "$DEPLOY" > "${SHIP_OUTCOME_FILE:-${TMPDIR:-/tmp}/ship-outcome}" 2>/dev/null || true
  beat "could-not-measure: live at $DEPLOY, no tag"
  exit 3
fi
# The tag is written only here, after the live page and the deployment record have both been proved.
# A run that deployed without stamping has no new build number to name, so it writes no tag: the tag that
# names these bytes already exists from the run that stamped them.
if [ "${SKIP_STAMP:-0}" = "1" ]; then
  if [ "${RECORD_FAILED:-0}" = "1" ]; then echo "FAIL: deployed, and unrecorded."; exit 1; fi
  # THE SKIP BRANCH USED TO ASSUME THE TAG EXISTED, and it said so: "the tag that names these bytes already
  # exists from the run that stamped them". That is only true when a CI ship wrote the stamp. A stamp made on
  # a lane's own machine and pushed leaves a tree that is stamped, live and named by nothing - on 2026-12-17
  # that is v624 and v625, both serving on orion-2t5 with no tag, while this branch reported "done". So the
  # assumption is a check now: if the tag is there, say so; if it is not, write it at the build commit, which
  # is the same act the stamping branch performs and equally proved by the upload and verify-live above.
  TAG_SKIP="v$(node -e 'process.stdout.write(String(require("./version.json").build).replace(/^.*-v/,""))')"
  if git ls-remote --tags "$SHIP_REMOTE" "refs/tags/$TAG_SKIP" 2>/dev/null | grep -q "refs/tags/$TAG_SKIP$"; then
    PUBLISHED=1
    SHIP_STAGE="announce"
    echo "ship: no new build number is spent, and $TAG_SKIP already names these bytes on the remote"
    announce_unmeasured
    beat "done: deployed without a new build number"
    exit 0
  fi
  echo "ship: no new build number is spent, and these bytes were live and unnamed - $TAG_SKIP does not exist on the remote, so this run writes it"
  # $COMMIT, not HEAD: the deployment record is committed before this point, so HEAD is a record commit by
  # now and a tag on it would say "these bytes are the build" about a commit the build is one behind - the
  # exact thing the stamping branch's tag comment forbids. $COMMIT was read at the top of this branch, before
  # the record, and is the commit whose tree these bytes came from.
  if git tag "$TAG_SKIP" "$COMMIT" 2>/dev/null && sh tools/ci/push-build-tag.sh "$SHIP_REMOTE" "refs/tags/$TAG_SKIP"; then
    # The publish is a fact about the remote, so it is read there rather than assumed from the push above.
    if git ls-remote --tags "$SHIP_REMOTE" "refs/tags/$TAG_SKIP" 2>/dev/null | grep -q "refs/tags/$TAG_SKIP$"; then
      PUBLISHED=1
    fi
    SHIP_STAGE="announce"
    # ${COMMIT:0:12} is a bash substring and this script is #!/bin/sh: on 2026-12-17 run 49951770001 wrote the
    # tag, then died here with "Bad substitution" and reported a red over a deploy that had landed, been proved
    # and been recorded. printf is the portable way to say the same thing.
    echo "ship: tagged $TAG_SKIP at $(printf '%.12s' "$COMMIT"), the commit these bytes were deployed from, not at the record commit HEAD now points at"
    announce_unmeasured
    beat "done: deployed unchanged bytes, and named them"
    exit 0
  fi
  echo "FAIL: deployed, and the tag $TAG_SKIP could not be written, so these bytes are live and unnamed" >&2
  exit 1
fi
SHIP_STAGE="tag"
TAG="v$(node -e 'process.stdout.write(String(require("./version.json").build).replace(/^.*-v/,""))')"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "ship: tag $TAG already exists"
else
  # THE TAG NAMES THE BUILD COMMIT, NOT WHATEVER HEAD IS NOW. The record line is committed above, before the
  # tag, so HEAD at this point is a commit whose only difference from the build is a record line. A tag is the
  # identity of the tree: pointing it at the record commit would say these bytes are the build when the build
  # is one commit behind, and the next person to build from that tag would get something that never shipped.
  git tag "$TAG" "$COMMIT" && echo "ship: tagged $TAG at the build commit $(printf '%.12s' "$COMMIT"), not at the record commit HEAD now points at"
fi
# The push is part of the ship, not a step after it. A tag that records which build shipped and is
# thrown away with the runner is not a record, and a push left to the caller is a step that can be
# forgotten - so the same commands run here, on a runner and on an agent's machine alike.
#
# The tag goes first, and the tree push is retried against a fetch. On 2026-12-16 the tree push lost a race
# with another lane's push, the script stopped on it, and the tag went with it: production served
# 66f82d1f3ec1 while refs/tags/v66f82d1f3ec1 answered 404 - a live build that nothing named. A tag push is
# not rejected by a branch race, so the name lands first and the tree follows; the retry is the shape
# tools/ci/commit-record.sh already uses, with the rebase carrying the deploy's dirty tree aside.
# THE REASON THE TAG COULD NOT BE WRITTEN IS KEPT, because two refusals that look alike need two answers. A tag push
# that GitHub refuses because the commit publishes a workflow change ("without `workflows` permission") is not a
# network fault and not a missing scope we can grant: GITHUB_TOKEN's permission set has no such key, and the Actions
# app's token is GitHub's. A refusal for any other reason is a real failure and stays one.
TAG_PUSH_LOG="${TMPDIR:-/tmp}/tag-push-$$.log"
if ! sh tools/ci/push-build-tag.sh "$SHIP_REMOTE" "refs/tags/$TAG" >"$TAG_PUSH_LOG" 2>&1; then
  cat "$TAG_PUSH_LOG" >&2 || true
  echo "ship: tag push did not land; the final remote check decides after the tree push"
fi
TAGGED=$(git rev-parse "$TAG")
landed=0
for i in 1 2 3; do
  if git push "$SHIP_REMOTE" HEAD:main; then landed=1; break; fi
  echo "ship: the tree push was rejected (attempt $i of 3); fetching and rebasing onto what landed"
  git -c rebase.autoStash=true pull --rebase "$SHIP_REMOTE" main \
    || echo 'ship: the rebase after a rejected push did not run cleanly; retrying the push as it stands'
done
if [ "$landed" != "1" ]; then
  echo "FAIL: the tree could not be pushed after three attempts, so the build is live and named by $TAG but the commit that produced it ($(git rev-parse HEAD)) is not on main. The name exists; the record of the tree does not."
  exit 1
fi
if [ "$(git rev-parse HEAD)" != "$TAGGED" ]; then
  # THIS REBASE HAPPENS AFTER THE UPLOAD, so the deployed bytes are already the ones this run built. What a
  # rebase can still spoil is the NAME: if it brought another lane's changes into the tree, the commit that
  # landed is not the tree that was published, and the tag would name a tree nobody deployed. That was a
  # sentence in a message until 2026-12-21; it is a check now.
  LANDED_TREE=$(git rev-parse 'HEAD^{tree}')
  TAGGED_TREE=$(git rev-parse "$TAGGED^{tree}")
  if [ "$LANDED_TREE" != "$TAGGED_TREE" ]; then
    echo "FAIL: the rebase after a rejected push changed the tree. $TAG names $TAGGED (tree $TAGGED_TREE) and the push landed $(git rev-parse HEAD) (tree $LANDED_TREE). The bytes that were uploaded are the ones this run built; the commit that landed is a different tree, so the tag no longer names what is live." >&2
    exit 1
  fi
  echo "ship: $TAG names $TAGGED, and the rebase landed $(git rev-parse HEAD); both carry the same tree, so the tag names these bytes and is not moved"
fi
# The name is checked against the remote, not assumed from the pushes above. A live build that nothing names
# is the state this step exists to make impossible: two pushes, a race and a rebase are three ways to lose a
# name, and only a read of the remote says whether it landed. One last attempt, then a loud failure.
if ! git ls-remote --tags "$SHIP_REMOTE" "refs/tags/$TAG" | grep -q "refs/tags/$TAG$"; then
  echo "ship: the tag is not on the remote after the pushes; writing it once more"
  git push "$SHIP_REMOTE" "refs/tags/$TAG" || true
  if ! git ls-remote --tags "$SHIP_REMOTE" "refs/tags/$TAG" | grep -q "refs/tags/$TAG$"; then
    # TWO VERDICTS, AND THE SECOND IS ONLY ALLOWED ON EVIDENCE. When GitHub refused the ref because the commit
    # publishes a workflow change, the tag cannot be written with this token at all - no setting will fix it and no
    # narrower tag rule is acceptable, because that leaves deploys unnamed. What makes that survivable is that the
    # bytes are named anyway: build.json on the live surface carries this run's commit, and a reader can find it.
    # If that document does NOT name this commit, the same condition is a hard failure - the bytes really are unnamed.
    TAG_SHA="${TAG#v}"
    if grep -q 'without `workflows` permission' "$TAG_PUSH_LOG" 2>/dev/null; then
      LIVE_BUILD=$(curl -fsS --max-time 20 "${DEPLOY%/}/build.json" 2>/dev/null || true)
      case "$LIVE_BUILD" in
        *"\"build\": \"$TAG_SHA\""*|*"\"build\":\"$TAG_SHA\""*)
          echo "TAG-REFUSED-WORKFLOW-SCOPE: the tag $TAG could not be written, and the reason is GitHub's: the workflow's own installation token may not create a ref that publishes a workflow change (\"without \`workflows\` permission\"). The bytes are named anyway - ${DEPLOY%/}/build.json carries build $TAG_SHA, and the deployment is $DEPLOY. This is a soft failure, and it is allowed only because that document names this run's commit."
          printf 'TAG-REFUSED-WORKFLOW-SCOPE: %s names build %s; the deployment is %s; the tag %s was refused for the workflow scope\n' \
            "${DEPLOY%/}/build.json" "$TAG_SHA" "$DEPLOY" "$TAG" >> "${GITHUB_STEP_SUMMARY:-/dev/null}" 2>/dev/null || true
          printf 'tag-refused-workflow-scope %s\ncommit %s\n' "$DEPLOY" "$COMMIT" >> "${SHIP_OUTCOME_FILE:-${TMPDIR:-/tmp}/ship-outcome}" 2>/dev/null || true
          ;;
        *)
          echo "FAIL: these bytes are live and nothing on the remote names them. $TAG could not be pushed - GitHub refused it for the workflow scope - and ${DEPLOY%/}/build.json does not carry this run's commit ($COMMIT), so the bytes are unnamed by every document there is. Treat this run as a failure and name the build by hand." >&2
          exit 1 ;;
      esac
    else
      echo "FAIL: these bytes are live and nothing on the remote names them. $TAG could not be pushed, so the build is deployed and unrecorded - repair the tag by hand and treat this run as a failure."
      exit 1
    fi
  fi
fi
if [ "${RECORD_FAILED:-0}" = "1" ]; then
  echo "FAIL: these bytes are live and $TAG names them, and no record line says which run deployed them."
  exit 1
fi
PUBLISHED=1
SHIP_STAGE="announce"
echo "ship: the remote carries $TAG at $(git rev-parse "$TAG")"
beat "done: $TAG pushed"
announce_unmeasured
echo "ship: pushed the build commit and $TAG"

