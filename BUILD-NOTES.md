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
