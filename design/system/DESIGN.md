# Design system: Journal

Approved by the owner on 2026-12-23 (stop 1 of the brief). Source of truth for every UI package.
Overviews of directions A and B are in `design/directions/` for reference only.

## Principles
1. The photo leads. Interface chrome is type, hairlines and quiet elevation on things you can press.
2. Asymmetry is reserved for spreads. Forms, workspace and dense rows sit on a strict grid.
3. Forbidden: gradients, glass, coloured shadows, decorative illustration, emoji in the interface. Reaction glyphs are user content, not interface.

## Tokens
`tokens.css` is the only place with raw values. It has light and dark themes.
- **Accent.** The default is ink, not red. The photographer's colour overrides `--accent` and `--on-accent`. Accept it only if it reaches 4.5:1 with `--on-accent` (choose white or ink automatically) and 3:1 with `--bg`; otherwise suggest the nearest shade that passes.
- **Danger** is separate from the accent and always comes with an icon and a sentence that says what to do.
- **Fonts.** Spectral 200/300 for names, headings and large counters; Commissioner 400/500 for everything else. Self-hosted latin, latin-ext and cyrillic subsets, preload only the display weight. Never set Spectral 200 below 28 px.
- **Names** are the hero and must never overflow: use `fitNames` from `render.mjs`, then verify with real text measurement. Checked with a 19-letter name at 360.

- **Elevation** (owner's request, 2026-12-23). Neutral ink only, never the accent, and only on controls and floating layers; photos and text stay flat. `--e1` rests on the page (buttons, plan cards), `--e2` is under the pointer, `--e3` floats over content (add button, sheets, toast, action bar). `--edge` is the light line on the top of a filled button. The dark theme has its own values.
- **Radius.** 6 px for controls, 8 px for sheets and cards. Photos in the feed have none.

## Motion
- Two curves. `--spring` moves layers and pages. `--pop` passes its end by 6 % and is for small things under the finger: buttons, ticks, hearts, switches.
- A press answers within 80 ms: the button sinks and loses its shadow. Hover lifts it by 1 px.
- A voice is drawn as 48 bars in the field colour, the heard part in the accent. The record button changes shape (circle to rounded square), not only colour.
- Motion reports something: the heart rings after a tap, a tick is drawn when the upload is done, the add button folds from text to a plus once the guest scrolls and fills a ring while uploading.
- The main photo and names settle once on opening. They are painted from the first frame, so LCP does not wait for them.
- Landing sections rise with scrolling through CSS scroll timelines; browsers without them show the sections at once.

## Feed
`journal-layout.mjs` is the reference algorithm, covered by `journal-layout.test.mjs`.
- One spread, then 4 dense rows on phones or 3 on wider screens, repeating. Order is always capture time.
- Boxes come from aspect ratios, so the API must return width and height for every photo. No layout shift; only boxes near the viewport are mounted (at most 90 in the test).
- 3000 photos lay out in well under a millisecond on the desktop CPU used here. Not measured on a phone.
- Capture time is shown under spreads only. If EXIF has no time, omit the caption.
- Spreads request the large preview, dense rows the grid preview.

## Sharing
- One sheet for every link: Telegram, Viber, WhatsApp, copy, other apps. Plain links with icons from our set, no logos or colours of the messengers.
- The story card is 1080×1920 and is drawn on the phone from the album's own fonts, theme and accent. Text stays between 250 and 1590 px, where apps do not cover it. Portraits lean on the right edge, landscapes run edge to edge.

## Behaviour (specified, not prototyped)
- Grid to lightbox: shared element, 320 ms `--spring`. Swipe down closes; velocity decides, not distance alone.
- Sheets: 320 ms. On phones they rise from the bottom and are draggable by the handle; from 640 px they are a window in the middle with a close button. In both, focus is trapped and returns to the trigger, Escape closes.
- Reduced motion: no movement, every transition and animation ends at once.
- Touch targets are at least 44 px. Visible focus: 2 px accent outline with 3 px offset.
- Lightbox arrow keys move, Escape closes, the counter is announced politely.

## Screens
`screens/`: feed at 360, 768, 1440; dark theme; brand accent; long names; empty states for guests, my photos and favourites; name sheet; lead sheet with an error.
`design/directions/c/`: lightbox, upload, my photos, empty album, workspace, landing, components. These still show the red example accent; use the default from `tokens.css`.

## Still to design in the Morse Design stage
Onboarding, sign in, brand settings with live preview, couple's selection, moderation, leads list, billing, face search consent, slideshow, PDF card, emails, and 360/768 versions of the workspace and landing.
