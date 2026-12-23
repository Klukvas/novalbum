# Design system: Journal

Approved by the owner on 2026-12-23 (stop 1 of the brief). Source of truth for every UI package.
Overviews of directions A and B are in `design/directions/` for reference only.

## Principles
1. The photo leads. Interface chrome is type and hairlines, nothing else.
2. Asymmetry is reserved for spreads. Forms, workspace and dense rows sit on a strict grid.
3. Forbidden: gradients, glass, shadows, decorative illustration, emoji in the interface. Reaction glyphs are user content, not interface.

## Tokens
`tokens.css` is the only place with raw values. It has light and dark themes.
- **Accent.** The default is ink, not red. The photographer's colour overrides `--accent` and `--on-accent`. Accept it only if it reaches 4.5:1 with `--on-accent` (choose white or ink automatically) and 3:1 with `--bg`; otherwise suggest the nearest shade that passes.
- **Danger** is separate from the accent and always comes with an icon and a sentence that says what to do.
- **Fonts.** Spectral 200/300 for names, headings and large counters; Commissioner 400/500 for everything else. Self-hosted latin, latin-ext and cyrillic subsets, preload only the display weight. Never set Spectral 200 below 28 px.
- **Names** are the hero and must never overflow: use `fitNames` from `render.mjs`, then verify with real text measurement. Checked with a 19-letter name at 360.

## Feed
`journal-layout.mjs` is the reference algorithm, covered by `journal-layout.test.mjs`.
- One spread, then 4 dense rows on phones or 3 on wider screens, repeating. Order is always capture time.
- Boxes come from aspect ratios, so the API must return width and height for every photo. No layout shift; only boxes near the viewport are mounted (at most 90 in the test).
- 3000 photos lay out in well under a millisecond on the desktop CPU used here. Not measured on a phone.
- Capture time is shown under spreads only. If EXIF has no time, omit the caption.
- Spreads request the large preview, dense rows the grid preview.

## Behaviour (specified, not prototyped)
- Grid to lightbox: shared element, 320 ms `--spring`. Swipe down closes; velocity decides, not distance alone.
- Sheets: 320 ms, draggable by the handle, focus is trapped and returns to the trigger, Escape closes.
- Reduced motion: opacity only, 0 ms movement.
- Touch targets are at least 44 px. Visible focus: 2 px accent outline with 3 px offset.
- Lightbox arrow keys move, Escape closes, the counter is announced politely.

## Screens
`screens/`: feed at 360, 768, 1440; dark theme; brand accent; long names; empty states for guests, my photos and favourites; name sheet; lead sheet with an error.
`design/directions/c/`: lightbox, upload, my photos, empty album, workspace, landing, components. These still show the red example accent; use the default from `tokens.css`.

## Still to design in the Morse Design stage
Onboarding, sign in, brand settings with live preview, couple's selection, moderation, leads list, billing, face search consent, slideshow, PDF card, emails, and 360/768 versions of the workspace and landing.
