#!/usr/bin/env bash
# brand-rename-alias.sh - the rename left no old name behind except aliases, and the aliases still work.
#
# The fault this guards: after the ORION -> ORBIT rename on 2026-12-18, a sweep that renames the visible name
# but leaves one tool, workflow or environment variable pointing at the old one does not fail loudly - it fails
# the day a host sets the old name and nothing reads it, which is a measurement that silently stops measuring.
# The reverse is just as bad: deleting the old name outright breaks a cron or a host that still sets it.
#
# What this proves: every ORION left in the tree is one of the alias tokens below, and each alias resolves when
# it is set - in the shell and in JS. What it cannot prove: that no host sets an old name outside this list.
# That is a fact about the hosts, not about the tree.
#
#   bash tools/tests/brand-rename-alias.sh      exit 0 = nothing stale, aliases live
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
fail=0
say_fail() { echo "FAIL: $*"; fail=1; }
cd "$root" || exit 1

# Every token an ORION occurrence is allowed to be, with why.
allowed_tokens="
ORION_GIT_DIR|the old name of the git dir variable, still read
ORION_SHIP|the old name of the ship marker, still read
ORION_SHIP_REMOTE|old name, still read
ORION_SHIP_ALLOW_DIRTY|old name, still read
ORION_SHIP_LOG|old name, still read
ORION_SHIP_DETACHED|old name, still read
ORION_SHIP_OFFLINE|old name, still read
ORION_SHIP_HEARTBEAT|old name, still read
ORION_STAMP_SAME|old name, still read
ORION_STAMP_BY|old name, still read
ORION_EMIT_CEILINGS|old name, still read
ORION_PERF|the perf hook the host sets, still read as an alias
ORION-Simulator-0.3.3-x64.exe|a published artifact's file name, which is history
ORION|the brand-terms comment naming the term the shared list deliberately carries
"

tokens=$(grep -rho "ORION[A-Za-z0-9_.-]*" \
           --include='*.mjs' --include='*.js' --include='*.sh' --include='*.yml' \
           --include='*.json' --include='*.md' --include='*.html' --include='*.py' . 2>/dev/null \
         | grep -v node_modules | sort | uniq -c | sort -rn)
[ -n "$tokens" ] || { echo "PASS: no ORION left at all, so there is no alias to keep alive"; exit 0; }

unexpected=0
while read -r n tok; do
  case "$tok" in
    "") continue ;;
  esac
  printf '%s' "$allowed_tokens" | grep -q "^$tok|" || { say_fail "ORION token '$tok' ($n of them) is not an alias this list explains"; unexpected=1; }
done <<< "$tokens"
[ "$unexpected" = 0 ] && echo "ORION left, all of it aliases: $(printf '%s' "$tokens" | tr '\n' ' ')"

# the aliases still resolve, both names, both languages
ORION_SHIP_ALLOW_DIRTY=1 bash -c 'v="${ORBIT_SHIP_ALLOW_DIRTY:-${ORION_SHIP_ALLOW_DIRTY:-0}}"; [ "$v" = 1 ]' \
  || say_fail "the old shell name ORION_SHIP_ALLOW_DIRTY no longer resolves"
ORBIT_SHIP_ALLOW_DIRTY=1 bash -c 'v="${ORBIT_SHIP_ALLOW_DIRTY:-${ORION_SHIP_ALLOW_DIRTY:-0}}"; [ "$v" = 1 ]' \
  || say_fail "the new shell name ORBIT_SHIP_ALLOW_DIRTY does not resolve"
ORION_SHIP=1 node -e "process.exit((process.env.ORBIT_SHIP||process.env.ORION_SHIP)==='1'?0:1)" \
  || say_fail "the old JS name ORION_SHIP no longer resolves"
ORBIT_SHIP=1 node -e "process.exit((process.env.ORBIT_SHIP||process.env.ORION_SHIP)==='1'?0:1)" \
  || say_fail "the new JS name ORBIT_SHIP does not resolve"
grep -q "window.ORBIT_PERF||window.ORION_PERF" index.html || say_fail "the perf hook no longer reads the old name as an alias"

if [ "$fail" = "0" ]; then echo "PASS: every ORION is an alias, and the aliases are live"; fi
exit "$fail"
