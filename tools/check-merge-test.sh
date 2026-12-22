#!/usr/bin/env bash
# Does tools/check-merge.py actually fail on a merge that loses a rule?
#
# A guard that has never been shown red is not a guard, so this builds the fault in a scratch repo and
# requires the check to name it. Three cases: a merge resolution that drops a rule the branch introduced
# (must fail and name that selector), the same selector listed in an allow file (must pass and print the
# reason), and a resolution that keeps both rules (must pass).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
GUARD="$HERE/check-merge.py"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
fails=0

fail() { echo "FAIL: $*"; fails=$((fails+1)); }

build() {
  rm -rf "$WORK/repo" && mkdir -p "$WORK/repo/assets" && cd "$WORK/repo" || exit 1
  git init -q -b main . && git config user.email t@example.com && git config user.name t
  printf '<style>\n.a{color:red}\n</style>\n' > index.html
  printf '/* base */\n.b{color:blue}\n' > assets/x.css
  git add -A && git commit -qm base
  git checkout -qb feat
  printf '/* base */\n.b{color:blue}\nhtml[data-ui="linux"] .win .wctl{right:8px}\nhtml[data-ui="linux"] .win .menubar{right:46px}\n' > assets/x.css
  git commit -qam "feat: the linux half of the controls rule"
  git checkout -q main
  printf '<style>\n.a{color:red}\n.other{margin:0}\n</style>\n' > index.html
  git commit -qam "main: another rule"
  git merge --no-commit feat >/dev/null 2>&1 || true
}

# 1. the loss: the resolution keeps .wctl and drops .menubar
build
printf '/* base */\n.b{color:blue}\n.other2{color:green}\nhtml[data-ui="linux"] .win .wctl{right:8px}\n' > assets/x.css
git add -A && git commit -qm "merge feat"
out="$(python3 "$GUARD" --repo "$WORK/repo" 2>&1)"; rc=$?
[ "$rc" -eq 1 ] || fail "lossy merge exited $rc, wanted 1"
case "$out" in
  *"MISSING: html[data-ui=\"linux\"] .win .menubar"*) ;;
  *) fail "lossy merge did not name the selector it lost" ;;
esac
echo "$out" | grep -q 'MISSING$' || true

# 2. the same selector allowed, with a reason
printf 'html[data-ui="linux"] .win .menubar\tremoved on purpose in a later commit\n' > "$WORK/allow.txt"
out="$(python3 "$GUARD" --repo "$WORK/repo" --allow "$WORK/allow.txt" 2>&1)"; rc=$?
[ "$rc" -eq 0 ] || fail "allow-listed selector exited $rc, wanted 0"
case "$out" in
  *"allowed: html[data-ui=\"linux\"] .win .menubar"*) ;;
  *) fail "allow-listed selector was not printed as allowed" ;;
esac

# 3. a resolution that keeps both rules
printf '/* base */\n.b{color:blue}\n.other2{color:green}\nhtml[data-ui="linux"] .win .wctl{right:8px}\nhtml[data-ui="linux"] .win .menubar{right:46px}\n' > assets/x.css
git add -A && git commit -q --amend -m "merge feat, both rules kept"
out="$(python3 "$GUARD" --repo "$WORK/repo" 2>&1)"; rc=$?
[ "$rc" -eq 0 ] || fail "clean merge exited $rc, wanted 0"
case "$out" in
  *"2 present in the merged tree, 0 allowed gone, 0 MISSING"*) ;;
  *) fail "clean merge did not report both introduced selectors present: $out" ;;
esac

if [ "$fails" -ne 0 ]; then
  echo "check-merge-test: $fails failure(s)"
  exit 1
fi
echo "check-merge-test: 3 cases pass (loss named, allow honoured, clean merge green)"
