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
- On the landing only marked pictures and step rows rise with scrolling (see Landing).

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

## Public site
Styles live in `apps/web/src/app/[locale]/(site)/site.css`, every new selector prefixed `site-`. Shared pieces (`.brand`, `.top`, `.prose`, `.phone`, `.plan`) stay in `studio.css`.
- **Header.** A skip link comes first. From 1100 px: brand, section links (how it works, photographers, events, pricing, blog), language, a quiet "Sign in" text link and one accent button "Create an album". Below 1100 px: brand, language and Menu only, because nothing else fits next to "Українська" at 360. 1100 is the studio's own breakpoint, so both headers change together. Menu opens the same sheet and `.menu` rows as the studio; without JavaScript it is a link to the footer, which repeats the way around the site. Section links carry the locale (`/uk#prices`), so they work from every page.
- **Flags.** Inline SVG, 20×14, 1 px `--line` border, radius 2, hidden from screen readers. They are the only coloured marks allowed outside photos, and only next to the language's native name, never alone: the name carries the meaning, the flag only helps the eye find it. SVG because emoji are forbidden and Windows does not draw flag emoji. English uses the UK flag.
- **Language.** A native `<details>` with the current flag and name, so it opens and its links work without JavaScript. Items are links to the same page in the other language (`hreflang`, `lang`, the current one has `aria-current` and a check). Choosing one sets the `locale` cookie, so `/` remembers it. Escape closes and returns focus to the summary; an outside click closes.
- **Cookie notice.** Information only: the site keeps what it needs to work and nothing for analytics or advertising, so there is nothing to consent to and no consent wall. A slim bar fixed to the bottom, a region that never takes focus: short text on the left, one quiet OK button at the far right, both centred on one row. The 44 px button sets the height (55 px with padding), so the bar is one line on desktop and at most two text lines at 360 and 390; it respects the bottom safe area and its height goes into `scroll-padding-bottom`. A Privacy link only once `legal/` is published. It appears only after the page has loaded in the browser (reading a cookie on the server would make every public page dynamic) and stays closed via localStorage `cookie-note`. A spacer at the end of the footer keeps it from covering the last links. It rises in 320 ms; with reduced motion it simply appears.

## Landing
- **Hero.** Nothing is written over the photo or the phone. From 640 px the phone floats over the photo's lower left corner; on phones it stands beside the photo, which takes its height. Caveats such as EU/EEA face search live in their own section and FAQ answer, never in the hero.
- **Carousel** ("What guests see"). A section named by its heading, then a list that is a horizontal track with mandatory x snap; it takes focus with Tab and has its own name. Slides are plain list items with a figure, alt text and a caption in the site phone frame, sized so the next slide always peeks in. Without JavaScript the track scrolls, swipes and shows every slide. The island adds a bar below the track: previous and next (44 px, lucide chevrons, `aria-disabled` at the ends so focus stays put), a visible counter `2 / 5` hidden from screen readers, and a polite status that speaks "Screen 2 of 5" only after a button or an arrow key, never during a swipe. Arrow keys on the focused track move one slide. When the last slides fit together (wide screens), the first of them is the last stop: next is disabled there, so one press never jumps the counter to the end. Smooth scrolling, instant under reduced motion. No autoplay, no loop. Only the first screen loads at once. The bar keeps its 44 px before the island wakes, so nothing shifts.
- **Motion.** What moves: pictures and the how-it-works step rows marked `.reveal`, from `opacity 0` and 16 px lower, over the first 40 % of their entry, on CSS scroll timelines; and the hero photo settles once. What never moves: headings, prices, plan cards, the FAQ and body text. Browsers without scroll timelines and visitors with reduced motion see everything in place at once. No ambient animation, no autoplay, no glow.
- **Hover.** Buttons keep their 1 px lift; cards never lift. Text links stay underlined; on hover the line moves lower and keeps its 1 px thickness. FAQ chevrons and the language chevron turn 180° with `--spring`. Carousel buttons get a darker border; disabled ones fade to 38 % and do not react. All of it only where the pointer can hover.

## Screens
`screens/`: feed at 360, 768, 1440; dark theme; brand accent; long names; empty states for guests, my photos and favourites; name sheet; lead sheet with an error.
`design/directions/c/`: lightbox, upload, my photos, empty album, workspace, landing, components. These still show the red example accent; use the default from `tokens.css`.

## Still to design in the Morse Design stage
Onboarding, sign in, brand settings with live preview, couple's selection, moderation, leads list, billing, face search consent, slideshow, PDF card, emails, and 360/768 versions of the workspace.
