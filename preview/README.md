# Reference-based shell preview

`ref-shell.html` is a standalone preview of the desktop shell direction the user picked
(his link, reviewed 2026-12-15). It is not wired into the app and does not replace
`index.html`. Nothing links to it, and no build step touches it.

Open it directly:

    file:///.../preview/ref-shell.html          desktop
    file:///.../preview/ref-shell.html#start    with the start menu open
    file:///.../preview/ref-shell.html#win      with one window open

## What it takes from the reference

- A taskbar that is not full width: one rounded capsule, centred, floating off the
  bottom edge, holding the apps plus the start control and the theme control.
- Desktop shortcuts as a labelled column pinned top-left, not a scattered grid.
- A single system mark at the centre of the screen, behind everything.
- One control flips the whole shell between dark and light.
- Deep glass panels with large radii, over a photographic wallpaper.

## What is ours, on purpose

- The wallpapers: `wall/` (208-orbit-arcs here), as the user asked. The reference's own
  wallpaper and artwork are not used.
- The icons: `assets/1/*-d.svg` and `*-l.svg`, our set, swapped by theme.
- Every look value is a token in `:root` / `[data-theme="light"]`. No radius, blur,
  colour or spacing is written at a use site.
- Every string goes through `t()` with `en` and `ar` (RTL-safe: the layout uses logical
  properties, so `dir="rtl"` mirrors it without extra rules).
- No third-party code, no network requests, no fonts beyond the system stack.
- The clock reads the real time; nothing on the page is invented data.

## The app list is the real registry

Both builds read `apps.d/registry.json` and render the twelve programs it lists with
their own names (en/ar), their own icons from `assets/progs` or `assets/1`, and their
own `exec` and `kind`. A program with no icon in `assets/` gets the neutral geometric
placeholder, the same treatment the shipped shell gives a program without a tile. The
window shows the program's registry entry and says plainly that the program runs on the
installed system, not in the browser build; it does not invent a fake app surface.

## Self test

Open with `#selftest` to run fourteen assertions against the live page: registry load,
dock and desktop counts, start menu contents, search narrowing, window open/focus/
maximise/minimise/close, Escape closing the menu, and the theme toggle persisting. It
prints pass/fail on the page. All fourteen pass in both builds.

## Single-file review build

`python3 preview/build-standalone.py` writes `preview/orion-shell-review.html`: one file,
about 0.26 MB, with the two wallpapers downscaled to 1600 px JPEG data URIs, every app
icon inlined as an SVG data URI, and the registry inlined as JSON. It opens from a chat
attachment on a phone with no network and no sibling files. Rebuild it after changing
`ref-shell.html`.

## Not done yet

- Drag, resize, snap, and taskbar grouping.
- Wiring to the app registry in `apps.d/`; the app list here is a local table.
- The window contents are a placeholder sentence, not a real app surface.
- Verified at 1440x900, 1366x768 and 390x844 by rendering with headless Chrome.
  390 is a safety check only: ORION OS is computer-only.

## License note

The reference is a build of `tjy-gitnub/win12`, EPL-2.0 (checked 2026-12-15). No code or
asset from it is used here; only the layout and interaction ideas, implemented in our own
markup and CSS.
