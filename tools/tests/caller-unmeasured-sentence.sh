#!/usr/bin/env bash
# caller-unmeasured-sentence.sh - the deploy caller must describe a live, verified, untagged build as
# exactly that, and must never turn a failed read into a statement about the bytes.
#
# Measured 2026-12-25, run 51779578435: the ship ended could-not-measure with the bytes live and
# verify-live ok across 1,754 byte-identical files, and the step's annotation read "deployment
# bytes-live-untagged https://21b5b62e.orion-2t5.pages.dev serves nothing readable, NOT this tree's
# build 9e063c7d8643, so NOTHING IS KNOWN TO BE LIVE". The cause was one line: ship.sh writes the
# outcome file as "bytes-live-untagged <url>" (tools/ship.sh; tools/tests/ship-unmeasured.sh reads it
# in that shape), the caller read the whole line into $dep, curl was handed a URL with a space in it,
# refused it, and the empty answer was printed as "serves nothing readable". The sentence a person
# quotes later to prove the deploy failed was produced by the caller failing to read its own input.
#
# This fixture runs the caller's branch against five states of the world. The curl stub refuses a URL
# containing a space exactly as curl does, so reading the outcome line as a bare URL fails here too.
#
#   sh tools/tests/caller-unmeasured-sentence.sh    exit 0 = every state has its own sentence
#                                                   exit 3 = the branch could not be read (not a verdict)
set -u
here=$(cd "$(dirname "$0")" && pwd)
wf="$here/../../.github/workflows/orion-web-deploy.yml"
fail=0

say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$wf" ] || { echo "COULD-NOT-RUN: $wf is not there, so the caller's sentences were not read"; exit 3; }

branch=$(sed -n '/if \[ "\$rc" = 3 \]; then/,/^          exit "\$rc"$/p' "$wf")
# What makes it the right block is that it reads the outcome file and the deployment's version.json and
# ends by keeping exit 3 - not a phrase from a comment, which a reword would remove and take the guard
# with it.
case "$branch" in
  *'$outcome'*) : ;;
  *) echo "COULD-NOT-RUN: the exit-3 branch could not be read out of $wf (no $outcome in it), so nothing here was measured"; exit 3 ;;
esac
case "$branch" in
  *'version.json'*) : ;;
  *) echo "COULD-NOT-RUN: the exit-3 branch could not be read out of $wf (no version.json read in it), so nothing here was measured"; exit 3 ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# One state of the world, run through the caller's own branch.
#   $1 name  $2 outcome-file contents  $3 build.json build  $4 what the deployment serves
#     same = this tree's build, diff = another build, blind = the read fails
run_case() {
  local name="$1" outcome_line="$2" tree_build="$3" serves="$4"
  local d="$work/$name" out rc
  mkdir -p "$d"
  printf '%s\n' "{\"build\":\"$tree_build\"}" > "$d/build.json"
  printf '%s\n' "$outcome_line" > "$d/outcome"
  printf '360x740: unmeasured - the launcher grid was not on the page after 20.1s, 81 reads and 11 login clicks.\n' > "$d/ship.log"
  # The branch now reads the log through tools/launcher-measurements.py (last measurement per size, not the first
  # match), so this sandbox has to hold that tool the way the runner's checkout does. A fixture that ran the branch
  # without it would be testing a directory, not the caller.
  mkdir -p "$d/tools" && cp "$here/../launcher-measurements.py" "$d/tools/"
  # The caller's own branch, with curl stubbed. The stub refuses a URL containing a space exactly as
  # curl does, so reading the outcome line as a bare URL fails here the way it failed in the run.
  {
    echo 'set -u'
    echo 'curl() { for a in "$@"; do u="$a"; done; case "$u" in *" "*) return 3 ;; esac; case "$SERVES" in'
    echo '  same)  printf '\''{"build":"%s"}'\'' "$TREE" ;;'
    echo '  diff)  printf '\''{"build":"5ff188b375e1"}'\'' ;;'
    echo '  blind) return 22 ;;'
    echo 'esac; }'
    printf '%s\n' "$branch"
  } > "$d/branch.sh"
  out=$( cd "$d" && SERVES="$serves" TREE="$tree_build" outcome="$d/outcome" log="$d/ship.log" rc=3 bash "$d/branch.sh" 2>&1 )
  rc=$?
  if [ "$rc" != 3 ]; then say_fail "$name: the branch exited $rc, not 3 - a could-not-measure must keep its exit code"; fi
  case "$name" in
    live)
      case "$out" in
        *'is live and its bytes are verified'*) : ;;
        *) say_fail "live: the sentence does not say the deployment is live and its bytes verified: $out" ;;
      esac
      case "$out" in
        *'9e063c7d8643'*) : ;;
        *) say_fail "live: the sentence does not name the build the deployment serves: $out" ;;
      esac
      case "$out" in
        *'360x740'*) : ;;
        *) say_fail "live: the sentence does not name the size that could not be measured: $out" ;;
      esac
      case "$out" in
        *'No tag was written'*) : ;;
        *) say_fail "live: the sentence does not say no tag was written: $out" ;;
      esac
      ;;
    blind)
      case "$out" in
        *'could not be read back'*) : ;;
        *) say_fail "blind: a failed read is not described as a failed read: $out" ;;
      esac
      ;;
    other)
      case "$out" in
        *'NOT this tree'*) : ;;
        *) say_fail "other: a deployment serving another build is not named as such: $out" ;;
      esac
      ;;
    nostate)
      case "$out" in
        *'not bytes-live-untagged'*) : ;;
        *) say_fail "nostate: an outcome file without its state word is not refused: $out" ;;
      esac
      ;;
    deployed)
      # The success shape written beside exit 3: the file and the exit code disagree, and the step may not
      # name a deployment from it.
      case "$out" in
        *'not bytes-live-untagged'*) : ;;
        *) say_fail "deployed: a success-shaped outcome file beside exit 3 is not refused: $out" ;;
      esac
      ;;
  esac
  # In every state, the sentence a reader would quote to prove the deploy failed may not appear when
  # the read is what failed.
  case "$name" in
    live|blind)
      case "$out" in
        *'serves nothing readable'*) say_fail "$name: the sentence still claims the deployment serves nothing readable: $out" ;;
      esac
      case "$out" in
        *'NOTHING IS KNOWN TO BE LIVE'*) say_fail "$name: the sentence still claims nothing is known to be live: $out" ;;
      esac
      ;;
  esac
  printf '%-8s %s\n' "$name" "$out"
}

run_case live    'bytes-live-untagged https://21b5b62e.orion-2t5.pages.dev' 9e063c7d8643 same
run_case blind   'bytes-live-untagged https://21b5b62e.orion-2t5.pages.dev' 9e063c7d8643 blind
run_case other   'bytes-live-untagged https://35906245.orion-2t5.pages.dev' b4f6be8383df diff
run_case nostate 'https://21b5b62e.orion-2t5.pages.dev'                     9e063c7d8643 same
run_case deployed 'deployed https://21b5b62e.orion-2t5.pages.dev
commit f2c6bbf914fd24a2dfd9235d605b4562542cb8e0' 9e063c7d8643 same

# The writer's side of the same contract, narrowly: ship.sh may not write an outcome file whose first field
# is the word "deployment" (the 2026-12-25 shape, which is what let a reader treat the line as a bare URL).
if grep -q "printf 'deployment %s" "$here/../ship.sh"; then
  say_fail "ship.sh still writes 'deployment <url>' as the success shape, so field one is not the state in both shapes"
fi

if [ "$fail" != 0 ]; then
  echo "caller-unmeasured-sentence: FAILED - the deploy caller misdescribes a could-not-measure"
  exit 1
fi
echo "caller-unmeasured-sentence: ok (five states, each with its own sentence, exit 3 throughout)"
exit 0
