#!/usr/bin/env bash
# The rule that decides what is English on purpose, tested in both directions.
#
# provenance.py stops warning about a cell whose value is byte-identical to English when that
# value is a word tools/lang-allow.json declares English on purpose (UEFI, CPU, GB, a brand).
# The rule exists because 163 warnings that were 77 copies of "UEFI" is a wall nobody reads -
# but a rule that excuses too much is how a real gap stops being counted. So this fixture
# asserts BOTH: an allow-listed identical cell is not warned about, and an identical cell that
# is only English is still warned about.
#
# It runs the real script against a throwaway tree, so it cannot pass by reading this repository.
#
#   tools/tests/provenance-allow-list.sh [path-to-provenance.py]
#
# Exit codes, the three this repository uses: 0 pass, 1 the rule is wrong, 3 COULD-NOT-RUN.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PROV="${1:-$ROOT/tools/provenance.py}"
[ -f "$PROV" ] || { echo "COULD-NOT-RUN: no provenance.py at $PROV"; exit 3; }
command -v python3 >/dev/null || { echo "COULD-NOT-RUN: no python3"; exit 3; }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/lang" "$T/tools/provenance"
cp "$ROOT/tools/lang-allow.json" "$T/tools/lang-allow.json" 2>/dev/null || { echo "COULD-NOT-RUN: no tools/lang-allow.json to copy"; exit 3; }

python3 - "$T" <<'PY' || exit 3
import json, os, sys
t = sys.argv[1]
en = {"ab_boot_uefi": "UEFI", "ab_boot_legacy": "Legacy BIOS"}
json.dump(en, open(os.path.join(t, "lang", "en.json"), "w"))
# The pack is English twice: once with a word the allow list declares English on purpose,
# once with a phrase that is only English.
json.dump({"ab_boot_uefi": "UEFI", "ab_boot_legacy": "Legacy BIOS"},
          open(os.path.join(t, "lang", "de.json"), "w"))
json.dump({"origin": {"ab_boot_uefi": "agent", "ab_boot_legacy": "agent"}, "reviewed": []},
          open(os.path.join(t, "tools", "provenance", "de.provenance.json"), "w"))
PY

OUT="$(python3 "$PROV" --lang-dir "$T/lang" --prov-dir "$T/tools/provenance" 2>&1)"
CODE=$?
if [ $CODE -eq 3 ] || printf '%s' "$OUT" | grep -q "COULD-NOT-RUN"; then
  echo "COULD-NOT-RUN: provenance.py did not run on the fixture"; echo "$OUT" | tail -3; exit 3
fi

FAIL=0
if printf '%s' "$OUT" | grep -q "ab_boot_uefi: value is byte-identical"; then
  echo "FAIL: an allow-listed word (UEFI) was warned about, so the allow list is not being read"; FAIL=1
fi
if ! printf '%s' "$OUT" | grep -q "ab_boot_legacy: value is byte-identical"; then
  echo "FAIL: an English phrase (Legacy BIOS) that is not on the allow list was NOT warned about, so the rule excuses too much"; FAIL=1
fi
if [ $FAIL -eq 0 ]; then echo "ok: allow-listed identical cell not warned, plain English cell still warned"; fi
exit $FAIL
