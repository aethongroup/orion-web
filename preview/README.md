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
