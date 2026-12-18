#!/usr/bin/env bash
# The gate must fire on a plate and stay quiet on a removal. A gate that cannot tell them apart is the defect
# it exists to catch.
set -u
root=$(mktemp -d); ok=1
mkdir -p "$root"
for s in 16 24 32 48 96; do : > "$root/orion-bar-mark-$s.png"; done
mk(){ cat > "$root/index.html"; }
# 1. a plate: must FAIL
mk <<'HTML'
<style>html[data-bar="9"] #mdock .tb-start .mdk{background:#24272f;border:1px solid #fff}</style>
<script>const ORBIT_MARK=(sz)=>{const f='orion-bar-mark-48.png';return f};</script>
<script>SPECIAL.launcher.icon=()=>'<img src="orion-bar-mark-48.png">';</script>
HTML
if node tools/check-taskbar-plates.mjs "$root" >/dev/null 2>&1; then echo "FAIL: a plate passed the gate"; ok=0; else echo "PASS: a plate fails the gate"; fi
# 2. a removal: must PASS
mk <<'HTML'
<style>html[data-bar="9"] #mdock .tb-start .mdk{background:none;border:0;box-shadow:none}</style>
<script>const LOGO='<img src="orion-bar-mark-96.png">';</script>
<script>const ORBIT_MARK=(sz)=>{const f='orion-bar-mark-48.png';return f};</script>
<script>SPECIAL.launcher.icon=()=>'<img src="orion-bar-mark-48.png">';</script>
HTML
if node tools/check-taskbar-plates.mjs "$root" >/dev/null 2>&1; then echo "PASS: background:none is quiet"; else echo "FAIL: a removal was called a plate"; ok=0; fi
# 2b. the bar's own mark drawing the plated glyph set: must FAIL
mk <<'HTML'
<style>html[data-bar="9"] #mdock .tb-start .mdk{background:none}</style>
<script>const LOGO='<img src="orion-bar-glyph-96.png">';</script>
<script>const ORBIT_MARK=(sz)=>{const f='orion-bar-mark-48.png';return f};</script>
<script>SPECIAL.launcher.icon=()=>'<img src="orion-bar-mark-48.png">';</script>
HTML
if node tools/check-taskbar-plates.mjs "$root" >/dev/null 2>&1; then echo "FAIL: the plated bar glyph passed"; ok=0; else echo "PASS: the plated bar glyph fails"; fi
# 3. the app-icon artwork on the taskbar: must FAIL
mk <<'HTML'
<style>html[data-bar="9"] #mdock .tb-start .mdk{background:none}</style>
<script>const LOGO='<img src="orion-bar-mark-96.png">';</script>
<script>const ORBIT_MARK=(sz)=>{const f='orion-mark-48.png';return f};</script>
<script>SPECIAL.launcher.icon=()=>'<img src="orion-mark-48.png">';</script>
HTML
if node tools/check-taskbar-plates.mjs "$root" >/dev/null 2>&1; then echo "FAIL: the plated artwork passed on the taskbar"; ok=0; else echo "PASS: the plated artwork fails on the taskbar"; fi
rm -rf "$root"
[ "$ok" = "1" ] && echo "taskbar-plate gate: fires on a plate, quiet on a removal, fires on the plated artwork" || exit 1
