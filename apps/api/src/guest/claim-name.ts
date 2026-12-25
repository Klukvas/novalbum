import { nameKey, splitSuffix, withSuffix, type Animal } from '@app/shared'
import { isUnique, type Db } from '../core/db'
import { AppError, badRequest } from '../core/errors'

/** Attempts before giving up with 409 `name_busy`. Each attempt moves at least one number up, so this only runs out under a storm of equal names. */
export const CLAIM_TRIES = 10
/** The widest suffix withSuffix() can add (" 999"), so its cut base is a prefix of every suffixed form. */
const WIDEST = 999

/** What one guest row stores about its name. All three change together. */
export interface NameFields { name: string | null; nameKey: string | null; animal: Animal | null }
export interface NameWish { name: string | null; animal?: Animal | null }

/**
 * The single way a guest name is written. `selfId` is the guest being renamed: its own current name never counts as taken. `write` stores the fields (create or update); a clash on the album's
 * unique name key turns "Оля" into "Оля 2", "Оля 2" into "Оля 3", up to CLAIM_TRIES attempts.
 * Every P2002 counts as a name clash: the other unique columns of Guest are random tokens.
 */
export async function claimName<T>(db: Db, album: { id: string; nicknames: boolean }, wish: NameWish, write: (fields: NameFields) => Promise<T>, selfId?: string): Promise<{ result: T; fields: NameFields }> {
  if (!wish.name) {
    const fields: NameFields = { name: null, nameKey: null, animal: null }
    return { result: await write(fields), fields }
  }
  const animal = album.nicknames ? (wish.animal ?? null) : null
  const { base, n: wanted } = splitSuffix(wish.name)
  let n = wanted
  for (let attempt = 1; ; attempt++) {
    const name = withSuffix(base, n)
    const fields: NameFields = { name, nameKey: nameKey(name), animal }
    try {
      return { result: await write(fields), fields }
    } catch (e) {
      if (!isUnique(e)) throw e
      if (attempt >= CLAIM_TRIES) throw new AppError(409, 'name_busy')
      n = Math.max(n, await highestTaken(db, album.id, base, selfId)) + 1
    }
  }
}

/** Highest number already used with this base in the album: "оля" counts as 1, "оля 4" as 4. 1 when nothing matches. */
async function highestTaken(db: Db, albumId: string, base: string, selfId?: string): Promise<number> {
  const prefix = nameKey(withSuffix(base, WIDEST)).slice(0, -` ${WIDEST}`.length)
  // Prisma escapes % and _ in startsWith; the exact check below drops anything else the prefix lets through.
  const rows = await db.guest.findMany({ where: { albumId, nameKey: { startsWith: prefix }, ...(selfId ? { id: { not: selfId } } : {}) }, select: { nameKey: true } })
  const plain = nameKey(withSuffix(base, 1))
  let highest = 1
  for (const { nameKey: key } of rows) {
    if (!key) continue
    const n = key === plain ? 1 : splitSuffix(key).n
    if (n > highest && key === nameKey(withSuffix(base, n))) highest = n
  }
  return highest
}

/** Stored ids come from the ANIMALS enum, written only through claimName(). */
export const animalOf = (g: { animal: string | null } | null | undefined) => (g?.animal ?? null) as Animal | null

/** With ready-made names off, a guest types a name before adding a photo, a comment or a wish. */
export function requireName(album: { nicknames: boolean }, guest: { name: string | null }) {
  if (!album.nicknames && !guest.name) throw badRequest('name_required')
}
