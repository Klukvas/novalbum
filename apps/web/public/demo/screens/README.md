# Product screens for the landing carousel

Screenshots of the real guest album on a phone (390×780, DPR 2), one folder per language: `uk`, `pl`, `en`.

- `album`: the top of the album, with the title, date, cover and "Find me".
- `feed`: the photographer's photos.
- `lightbox`: one photo open, with no comments.
- `consent`: the face search sheet, with consent ticked.
- `upload`: a guest upload held at 2 of 6 files.

Each screen is saved as `{name}-390.avif`, `{name}-780.avif` and `{name}-780.webp`.

The album is fictional and event-neutral ("Marta's birthday", studio "Olena Hai"). Its six photos come from `design/synthetic-photos`, without any picture with a wedding cue (white dress, matching bridesmaid dresses, boutonnieres, ceremony rows, a tiered white cake); the list and the reasons are at the top of the script. The upload is held in the browser, so nothing reaches storage.

## Regenerate

With `pnpm infra`, `pnpm db:migrate` and `pnpm dev` running, and Playwright installed (as in CI):

```bash
node e2e/site-screens.mjs
```

The script replaces all three folders. It fails if a 780 px AVIF is over 80 KB, if the folder is over 3 MB, or if a screen shows text in the wrong language, wedding words, or the wrong title.
