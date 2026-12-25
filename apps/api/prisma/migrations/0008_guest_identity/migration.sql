-- Guest identity: ready-made names, one name per album, avatars. Only adds: the previous release never writes "nameKey",
-- and NULL keys never clash, so it keeps working against this schema.
ALTER TABLE "Album" ADD COLUMN "nicknames" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Guest" ADD COLUMN "nameKey" TEXT, ADD COLUMN "animal" TEXT;

-- Backfill as close to nameKey() in @app/shared as SQL allows: drop invisible characters (tabs and line breaks stay), NFKC, one apostrophe,
-- single spaces, trim, lower case, and Latin look-alikes turned Cyrillic in Cyrillic names.
-- The earliest holder of each name keeps the key; later duplicates stay NULL until they rename (none expected before launch).
WITH cleaned AS (
  SELECT id, "albumId", "createdAt",
    lower(btrim(regexp_replace(
      translate(normalize(regexp_replace(name, E'[\\x01-\\x08\\x0E-\\x1F\\x7F-\\x9F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF]', '', 'g'), NFKC), '''ʼ‘`', '’’’’'),
      '\s+', ' ', 'g'))) AS key
  FROM "Guest" WHERE name IS NOT NULL
), keyed AS (
  SELECT id, "albumId", "createdAt",
    CASE WHEN key ~ '[а-яёіїєґ]' THEN translate(key, 'aeopcyxkmtbi', 'аеорсухкмтбі') ELSE key END AS key
  FROM cleaned
), ranked AS (
  SELECT id, key, row_number() OVER (PARTITION BY "albumId", key ORDER BY "createdAt", id) AS n FROM keyed WHERE key <> ''
)
UPDATE "Guest" g SET "nameKey" = r.key FROM ranked r WHERE g.id = r.id AND r.n = 1;

CREATE UNIQUE INDEX "Guest_albumId_nameKey_key" ON "Guest"("albumId", "nameKey");
CREATE INDEX "Photo_albumId_guestId_idx" ON "Photo"("albumId", "guestId");
