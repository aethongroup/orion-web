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
