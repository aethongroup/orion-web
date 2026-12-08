# Build notes (web layer)

Facts about the artifact that a later change can quietly break. One entry per trap, with the reason
written out, so nobody has to rediscover it by shipping the mistake.

## The share card is cached by URL, not by content

`og:image` and `twitter:image` point at `/og.png`. Crawlers (WhatsApp, Slack, X, iMessage) keep their
own copy against that URL, so replacing the file in place can leave the old card showing for weeks
while the deploy itself is correct and the page carries the new tags.

When the mark or the card changes: write a new file (`og-2.png`), point both tags at it, and leave the
old file in place. Gate 21 reads the PNG header directly and fails the build if the referenced file is
missing from the tree, is not a PNG, is not 1200x630, or if `og:image:width`/`height` disagree with the
pixels.

The card is rendered, never hand-drawn: `orion-mark.png` centred on the site's own ground (`#07090f`
with the shell's radial treatment), the name in the site's own font stack, at exactly 1200x630. A card
that only reads at full size is decoration - check it at 320 wide before shipping a new one.

## The build stamp is written, not typed

`tools/stamp-build.mjs` reads the build from `version.json` - the single source - and writes
`<meta name="build" content="...">` into `index.html` as the last step before the gates; `ship.sh`
runs it. Gate 20 fails the build if the stamp and `version.json` disagree, which can only happen if
someone edits the page by hand afterwards.

The service worker's cache is named with the same build and its `CORE` list includes `index.html`, so
a stale cache cannot pass itself off as a new build: read the precached copy back out and its stamp
matches the page.

## Phone desktop grid: what "fits" means (decided 2026-12-08, build orion-web-v241)

The desktop grid `.homegrid` holds 21 app tiles. On a phone it must never show a row that is cut:
a half-painted row reads as a missing app.

- The grid's visible height is snapped to a whole number of rows at runtime (`fit()` in the phone
  block at the end of the page): the first tile whose label would not fully fit sets the grid's
  max-height to that tile's top. No row is ever half-painted, so no icon sliver shows below the
  grid and no label is clipped by the grid's own edge.
- The "there is more below" affordance is a 14px chevron with no background, in the gap between the
  grid and the orion-pc/Notes cards. It never overlaps a tile and it never dims one. It is shown only
  when the grid can actually scroll.
- Where all 21 tiles fit, they all show and the chevron hides (390x844, 360x800).
- Where they cannot fit, the grid scrolls and the chevron stays visible (412x700). That is the
  accepted answer for short viewports: 21 tiles at a readable size do not fit in 420px of grid
  height, and shrinking every phone's tiles to force it would hurt the common case.

Gate conditions this is meant to satisfy: no control hidden at rest under either card; no control
that stays hidden after scrolling it into view; no chip overlapping a control; no empty reading.
At 412 the correct outcome is a visible chevron plus a scrollable grid, not a shorter row.


## Launcher label contrast: measured, not chased (2026-12-08, build orion-web-v252)

White launcher labels over a bright wallpaper do not reach 4.5:1 with any shadow, and two other
answers were tried and rejected on the user's word: a plate behind each label (reads as a form with
twenty-one fields) and a scrim over the wallpaper (dulls his wallpapers). What ships is a stronger
text shadow, no plate and no scrim, and the numbers below are recorded as they are.

Measured by `tools/check-walls.mjs --contrast=all` at 360 and 390 in both languages and both themes,
sampling each label's own box with glyph pixels excluded. Baseline: `tools/wall-contrast-baseline.json`
(924 measurements, 136 under 4.5:1). Worst label per wall:

| wall | dark | light |
|---|---|---|
| 201 | 1.14 Camera @390 | 4.34 Network @360 |
| 202 | 3.40 Screenshot @360 | 12.75 Files @360 |
| 203 | 2.08 Screenshot @360 | 8.97 Media player @390 |
| 204 | 2.23 Image viewer @360 | 11.86 Files @390 |
| 205 | 2.65 Product @390 | 10.26 Files @390 |
| 206 | 15.65 Files @360 | 12.85 Files @360 |
| 207 | 2.03 Screenshot @360 | 11.34 Files @360 |
| 208 | 2.10 mushar alwasait @390 | 11.05 Files @360 |
| 209 | 4.34 Settings @390 | 10.90 Files @360 |
| 210 | 13.01 Files @360 | 11.00 Files @390 |

Walls 206 and 210 keep their bright areas away from the label band and clear 13:1 in the dark theme;
the low numbers are walls whose bright corner lands under the labels. That is the wallpaper's
composition, not the label's styling, and it is why the ten wallpapers the user picks from are drawn
with the bright part of the image away from the label bands.

A future change is judged against this baseline, not against 4.5: a label may sit at its recorded
ratio, may not get worse, and may not newly appear below 4.5.

## Wallpaper rules carry html.light on every selector (2026-12-08, build orion-web-v248)

Twenty wallpaper rules were written as `html.light #wall.wNNN,#wall.wxNNN,...`. Only the first
selector was scoped to the light theme, so `#wall.wxNNN` matched unconditionally and the LIGHT
wallpaper painted behind white labels in the dark theme. The state was never wrong: `S.settings.theme`
read `dark` and `<html>` had no `light` class while the computed background was the light file.

`tools/check-walls.mjs` now loads all ten walls in both themes at 360, 390 and 1440 and asserts the
resolved file matches the theme, naming the wall and the file when it does not. Any new wall needs a
dark file, a light file and, where a phone variant exists, the phone pair.

## Launcher labels: two lines, a 10px floor, and a re-recorded baseline (2026-12-08, build orion-web-v270)

German and Welsh app names are two to three times the English key, so a fixed-width tile either clipped
them or wrote them over the neighbour. The row is now a floor (`grid-auto-rows:minmax(100px,auto)`), the
tile grows with its label, and the label box takes two lines at the longest word.

The rule for a word that still does not fit, set by the parent and matched to CORTEX: a label wraps at
spaces only, never inside a word; it shrinks in half-pixel steps down to a 10px floor, measured with the
real font; only at that floor does it end in an ellipsis on one line. Measured with the German pack:
412x732 gives 0 mid-word breaks, 1 label at the floor, 1 two-line label; 360x800 gives 0 mid-word breaks,
4 at the floor, 1 two-line label; English at 360 gives 0 and 0. The fitter re-runs on grid, viewport and
language changes.

Because the label box moved, the recorded contrast numbers moved with it, and the gate correctly refused
the deploy on a deliberate geometry change ("System Monitor" 4.31:1 against a recorded 4.57:1). The
baseline was therefore re-recorded at v270 for all ten walls, in two halves via the new `--walls` filter,
which exists because the ten-wall sweep does not fit inside one command window. `--record` now merges its
entries into the existing baseline instead of replacing it, so a half run cannot delete the other half.
The baseline holds 930 measurements across all ten walls at v270, 138 of them under 4.5:1, recorded as
measured and not chased. Any future change to the label box or the tile geometry needs the same re-record.

## Settings: two scrolling columns and one close (2026-12-08, build orion-web-v262)

The sidebar scrolled but nothing constrained it, so its last rows ran under the window edge with no
scrollbar and no hint. Sidebar and card column are now flex children that own their scrolling, each with a
mask fade at the bottom edge that appears only while there is more below it and drops away at the true
end. The header's second close button was removed on the parent's instruction: the window closes from its
traffic lights, and a second x in the content header read as closing the section.

## Chinese Traditional pack: converted from the Simplified translation (2026-12-08, build orion-web-v274)

zh-TW was 223 of 962 values, which is a language people pick and then find a fifth translated. It is now
930. The 707 new values are converted from the Simplified pack with OpenCC's s2twp profile (Simplified to
Traditional, Taiwan phrases), installed as opencc-python-reimplemented so the pass can run again instead
of being a one-time hand edit.

The honest limit, and it belongs where a reader will find it: this is converted text, not hand-written
Traditional Chinese. Character forms and the common Taiwan terms are right (設定, 儲存, 瀏覽器, 解析度,
剪貼簿, 檔案, 網路 rather than 網絡), but the phrasing underneath is the Simplified translator's, so some
sentences read as converted rather than native. Two checks were run on the output before it went near a
pack: 0 placeholder mismatches (every {n}, {p}, {v1} token survives) and 0 brand losses (ORION and the
other Latin names stay Latin). When the Simplified pack improves, re-run the same pass.

43 keys remain empty in both Chinese packs: the plural-form keys (pl_*, more, more_settings) and a handful
of strings such as pdf_blocked and s3_awake. They are the next translation job, and they are the same
shape as the rest of the night's work: keys the app asks for that no pack carries.

Follow-on, so nobody tries it: the 43 keys still empty in both Chinese packs are the plural-form family
(pl_cores_one/_other, pl_f_items_*, pl_n_chars_*, pl_ws_windows_*, more, more_settings) plus pdf_blocked
and s3_awake. Plural forms are per-language and cannot be produced by conversion, so they do not belong in
an OpenCC pass: they go through the translation worker with Traditional Chinese's own plural categories.

## The launcher grid must be built by the desktop render (2026-12-08, build orion-web-v279)

A first-run profile had wallpaper and no launcher at all: no tiles, no error in the console. The cause was
ordering. buildHomeGrid() ran at DOMContentLoaded and again at 400ms, but desktop() renders the shell by
setting #desktop's innerHTML to empty and then appending the wall, the widget stack, #wins, the top bar and
the bar, so on a first-run profile the grid was built first and then discarded by that render, and nothing
rebuilt it afterwards because resize and language change never fired. A returning profile happened to build
after the wipe, which is why every returning-user check passed and the defect survived until a fresh
profile was measured.

The fix is that buildHomeGrid() is called inside desktop(), right after buildChrome(), so the grid belongs
to the render that owns #desktop instead of racing it; a small ensure loop rebuilds the grid whenever it is
missing as a second layer. buildHomeGrid now logs on each failure path (no #desktop, empty APPDEF, what
threw), because a total loss of the launcher used to produce no console output at all.

The gate now measures a first-run user: tools/check-walls.mjs asserts at least ten launcher tiles at the
first phone size, in the fresh profile it launches with, before any hook runs. And the lesson that found
this is worth more than the fix: a browser harness that reuses one profile is testing a returning user
only, and the profile that matters most is the one nobody has used yet. Probes now run both cases.

Follow-on: every versioned reference comes from the build id (2026-12-08, build orion-web-v283)

Every ?v= token in index.html is written by tools/stamp-build.mjs from the build string, and it prints how
many it stamped (21 at the time of writing). This exists because manifest.webmanifest sat at ?v=218 for
about sixty builds: a token that nothing owns drifts, and it drifts silently because nothing reads it. If
you add a versioned reference, write it as ?v=<anything> and let the stamp own the number; do not type one.

The Latin-leak gate is a ratchet (2026-12-08, build orion-web-v283)

tools/check-tree.mjs flags Latin runs inside non-Latin-script packs, whole-token, exempting the shared
latin-exemptions.json list plus ORION's own always-Latin names. The backlog was recorded in
tools/latin-leak-baseline.json: those entries may stay, a new one fails the build, and the list prunes
itself as leaks are fixed so it can only tighten. The rule that keeps it honest is the audit's: a token is
exempt only with a reason in the exemptions file, and the _not_exempt words (browser, handle, listing,
directory, online, email, settings) are deliberately not exempt.

Launcher grouped by function, not by system (2026-12-08, build orion-web-v284)

The launcher grid now draws a heading per category and the tiles sit under it: Work, Tools, Media,
System. A tile's category is one word in APP_CAT next to the app registry, so a new app is placed by
adding an entry there rather than editing the grid, and a category with no app is not drawn at all -
an empty heading would claim a group the system does not have. The headings are a shadow-only label,
no plate, like every other launcher label.

Two defects the change exposed, both fixed here rather than shipped around:
- the grid's own scroll-snap treated only tiles as snap points, so the browser snapped the first tile
  to the top on load and scrolled the first heading out of the box (measured: heading at y=25 in a box
  whose top was y=44). The heading is a snap point now.
- the grid's top was a fixed offset from the bar and put the first heading behind the bar's glass on a
  phone (measured: heading top 44, bar bottom 56). The top is measured from the bar's real bottom edge
  at every width now, 10px on a phone and 24px on a desktop.

## Product windows cannot be framed (found 2026-12-08, build orion-web-v317)

`_headers` sets `frame-src 'self'`, so no product window can load its own site in an iframe: the frame
stays blank and `renderProduct`'s 8 s fallback swaps in the card. Two products refuse framing on their
own side as well - `sentrix.aethongroup.workers.dev` and `cortex-datum.pages.dev` send
`X-Frame-Options: SAMEORIGIN`. A product entry that shows its app inside the window needs both sides
changed. Until then `frame:false` with `why_en`/`why_ar` is the honest entry, which is what CORTEX uses.

## /api/chat is a Pages Function, and it does not proxy LUCID (2026-12-08, build orion-web-v317)

LUCID inside the shell had no model: `lucidAnswer` is a rule engine. `functions/api/chat.js` gives the
page a same-origin endpoint, and `connect-src 'self'` in `_headers` already allows that fetch.

Do not point it at `https://lucid-aethon.pages.dev/api/chat`: that project deploys no functions at all
(GET on any `/api/*` returns the app page, POST returns 405), so a proxy there would answer 405 and the
badge would sit on "rule engine" forever. The function calls the free chain LUCID's own web app falls
back to and returns an OpenAI-shaped body.
