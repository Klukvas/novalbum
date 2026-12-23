import { Injectable } from '@nestjs/common'
import { Prisma, type Brand, type Photographer, type ProfilePhoto } from '@prisma/client'
import type { z } from 'zod'
import { PROFILE_MIN, slugify, slugProblem, type Locale, type profileInput, type ProfilePublic, type StudioPublic } from '@app/shared'
import { randomToken } from '../core/crypto'
import { Cdn } from '../core/cdn'
import { Db, isUnique, Tx } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, notFound } from '../core/errors'
import { log } from '../core/log'
import { RedisService } from '../core/redis'
import { mediaPath, Storage } from '../core/storage'

/** The only pictures a public page may show: the photographer's own, not hidden by anyone, from an album that is open to every guest. */
const ALLOWED = { kind: 'PHOTO', source: 'PHOTOGRAPHER', status: { in: ['READY', 'PROCESSING'] }, visibility: 'VISIBLE', faceHidden: false, album: { deletedAt: null, pinHash: null } } satisfies Prisma.PhotoWhereInput
/** Ready to be copied: every size is there. */
const COPYABLE = { ...ALLOWED, status: 'READY', hasLarge: true } satisfies Prisma.PhotoWhereInput
const FILES = ['t.webp', 't.jpg', 'm.webp', 'g.webp', 'g.jpg', 'l.webp', 'l.jpg'], LIST = 'profiles:list', PAGE = 1000
const newKey = () => `p/${randomToken(18)}`
const ratio = (p: { width: number | null; height: number | null }) => Math.round((p.width! / p.height!) * 1000) / 1000
export const studioView = (b: Brand): StudioPublic => ({ name: b.studioName, about: b.about, logo: b.logoKey ? `${env.MEDIA_URL}/${b.logoKey}` : null, link: b.linkUrl, accent: b.accent, fontPair: b.fontPair as StudioPublic['fontPair'], theme: b.theme as 'light' | 'dark', leadMode: b.leadMode as 'FORM' | 'LINK' | 'OFF', leadUrl: b.leadUrl })
const pageUrl = (slug: string) => `${env.APP_URL}/s/${slug}`

/**
 * The public page shows copies of previews under keys of its own. An album key in a page that anyone can open would tie the album's photos together,
 * and a copy can be taken down while the album stays. A row outlives its photo (`photoId` becomes null) until its files are gone.
 */
@Injectable()
export class ProfileService {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly redis: RedisService, private readonly cdn: Cdn) {}

  // --- workspace
  async mine(me: Photographer) {
    const [p, brand, albums, counts] = await Promise.all([
      this.db.profile.findUnique({ where: { photographerId: me.id }, include: { photos: { where: { photo: ALLOWED }, orderBy: { position: 'asc' }, include: { photo: { include: { album: true } } } } } }),
      this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } }),
      this.db.album.findMany({ where: { photographerId: me.id, deletedAt: null }, orderBy: { eventDate: 'desc' }, select: { id: true, nameA: true, nameB: true, eventDate: true, pinHash: true } }),
      this.db.photo.groupBy({ by: ['albumId'], where: { ...COPYABLE, album: { ...COPYABLE.album, photographerId: me.id } }, _count: true }),
    ])
    const seen = new Set<string>(), rows = (p?.photos ?? []).filter((x) => !seen.has(x.photoId!) && seen.add(x.photoId!))
    return {
      enabled: p?.enabled ?? false, slug: p?.slug ?? null, suggested: await this.suggest(brand.studioName, me.id), city: p?.city ?? null, consentAt: p?.consentAt ?? null, url: p?.slug ? pageUrl(p.slug) : null, base: pageUrl(''),
      photos: rows.map(({ photo: f }) => ({ id: f!.id, k: mediaPath(f!.album, f!), r: ratio(f!), h: f!.thumbhash, name: f!.filename })),
      albums: albums.map((a) => ({ id: a.id, nameA: a.nameA, nameB: a.nameB, eventDate: a.eventDate, pin: !!a.pinHash, photos: counts.find((c) => c.albumId === a.id)?._count ?? 0 })),
    }
  }
  private async suggest(name: string, id: string) {
    const v = slugify(name)
    return v && !(await this.db.profile.count({ where: { slug: v, photographerId: { not: id } } })) ? v : ''
  }
  async choice(albumId: string) {
    const rows = await this.db.photo.findMany({ where: { ...COPYABLE, albumId }, orderBy: [{ sortAt: 'asc' }, { id: 'asc' }], include: { album: true } })
    return rows.map((f) => ({ id: f.id, k: mediaPath(f.album, f), r: ratio(f), h: f.thumbhash, name: f.filename }))
  }

  async save(me: Photographer, v: z.infer<typeof profileInput>) {
    if (v.slug) { const problem = slugProblem(v.slug); if (problem) throw badRequest(problem) }
    if (v.enabled && !v.slug) throw badRequest('slug_format')
    await this.db.profile.createMany({ data: { photographerId: me.id }, skipDuplicates: true })
    try {
      await this.db.$transaction(async (tx) => {
        await this.lock(tx, me.id)
        const now = await tx.profile.findUniqueOrThrow({ where: { photographerId: me.id }, include: { photos: { where: { photoId: { not: null } }, orderBy: { ready: 'desc' } } } })
        const own = await tx.photo.count({ where: { ...ALLOWED, id: { in: v.photoIds }, album: { ...ALLOWED.album, photographerId: me.id } } })
        if (own !== v.photoIds.length) throw new AppError(409, 'profile_photos')
        const row = (id: string) => now.photos.find((p) => p.photoId === id), added = v.photoIds.filter((id) => !row(id))
        const consentAt = v.consent ? new Date() : added.length ? null : now.consentAt
        // Fewer are allowed only on a page that is already open: taking a photo down must never be refused.
        if (v.enabled && !now.enabled && v.photoIds.length < PROFILE_MIN) throw badRequest('profile_few')
        if (v.enabled && !consentAt) throw badRequest('profile_consent')
        // A public page that search engines read must belong to a real address, or it becomes a place for spam.
        if (v.enabled && !now.enabled && !me.emailVerifiedAt) throw badRequest('profile_email')
        await tx.profile.update({ where: { photographerId: me.id }, data: { enabled: v.enabled, slug: v.slug, city: v.city, consentAt } })
        // A closed page keeps the choice but no public files: the old rows go to the bin, new ones wait without a copy.
        const fresh = v.enabled ? added : v.photoIds, keep = v.enabled ? v.photoIds.filter(row) : []
        await tx.profilePhoto.updateMany({ where: { profileId: me.id, id: { notIn: keep.map((id) => row(id)!.id) } }, data: { photoId: null } })
        for (const id of keep) await tx.profilePhoto.update({ where: { id: row(id)!.id }, data: { position: v.photoIds.indexOf(id) } })
        await tx.profilePhoto.createMany({ data: fresh.map((photoId) => ({ profileId: me.id, photoId, key: newKey(), position: v.photoIds.indexOf(photoId) })) })
        // Open albums show or lose the link to the page.
        if (now.enabled !== v.enabled || now.slug !== v.slug) await tx.album.updateMany({ where: { photographerId: me.id }, data: { version: { increment: 1 } } })
      })
    } catch (e) { if (isUnique(e)) throw new AppError(409, 'slug_taken'); throw e }
    await this.redis.client.del(LIST)
    await this.fill({ profileId: me.id })
    await this.tidy()
  }

  // --- public side
  private open(slug: string) { return this.db.profile.findFirst({ where: { slug, enabled: true, photographer: { deleteAfter: null } }, include: { photographer: { include: { brand: true } } } }) }
  async page(slug: string): Promise<ProfilePublic> {
    const p = await this.open(slug)
    if (!p) throw notFound()
    const rows = await this.db.profilePhoto.findMany({ where: { profileId: p.photographerId, ready: true, photo: ALLOWED }, orderBy: { position: 'asc' }, select: { key: true, photo: { select: { width: true, height: true, thumbhash: true } } } })
    return { slug: p.slug, url: pageUrl(p.slug!), locale: p.photographer.locale as Locale, city: p.city, studio: studioView(p.photographer.brand!), index: rows.length >= PROFILE_MIN, preview: false, photos: rows.map((r) => ({ k: r.key, r: ratio(r.photo!), h: r.photo!.thumbhash ?? '' })) }
  }
  /** The saved draft, for its owner only. Nothing is copied for it. */
  async preview(me: Photographer): Promise<ProfilePublic> {
    const [m, brand] = await Promise.all([this.mine(me), this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } })])
    return { slug: m.slug, url: m.url, locale: me.locale as Locale, city: m.city, studio: studioView(brand), index: false, preview: true, photos: m.photos.map((p) => ({ k: p.k, r: p.r, h: p.h ?? '' })) }
  }
  async owner(slug: string) { const p = await this.open(slug); if (!p) throw notFound(); return p.photographer }
  /** Pages worth a place in the sitemap, a thousand at a time. */
  async list(page: number) {
    const known = await this.redis.client.hget(LIST, String(page))
    if (known) return JSON.parse(known) as { items: { slug: string; locale: Locale; updatedAt: string }[]; next: number | null }
    const rows = await this.db.$queryRaw<{ slug: string; locale: Locale; updatedAt: Date }[]>`
      SELECT p.slug, u.locale, p."updatedAt" FROM "Profile" p JOIN "Photographer" u ON u.id = p."photographerId"
      WHERE p.enabled AND p.slug IS NOT NULL AND u."deleteAfter" IS NULL AND (
        SELECT count(*) FROM "ProfilePhoto" x JOIN "Photo" f ON f.id = x."photoId" JOIN "Album" a ON a.id = f."albumId"
        WHERE x."profileId" = p."photographerId" AND x.ready AND f.kind = 'PHOTO' AND f.source = 'PHOTOGRAPHER' AND f.status IN ('READY', 'PROCESSING') AND f.visibility = 'VISIBLE' AND NOT f."faceHidden" AND a."deletedAt" IS NULL AND a."pinHash" IS NULL) >= ${PROFILE_MIN}
      ORDER BY p."photographerId" LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`
    const out = { items: rows.slice(0, PAGE).map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })), next: rows.length > PAGE ? page + 1 : null }
    await this.redis.client.multi().hset(LIST, String(page), JSON.stringify(out)).expire(LIST, 300).exec()
    return out
  }

  // --- copies
  private lock(tx: Tx, id: string) { return tx.$executeRaw`SELECT 1 FROM "Profile" WHERE "photographerId" = ${id}::uuid FOR UPDATE` }
  private async wipe(...prefixes: string[]) { await this.cdn.forget(...prefixes); const keys = prefixes.flatMap((k) => FILES.map((f) => `${k}/${f}`)); await this.storage.remove('media', keys); await this.cdn.forget(...prefixes) }
  /** Copies whatever waits for it. A failure leaves the row for the next sweep, and the page simply shows one photo less. */
  private async fill(where: Prisma.ProfilePhotoWhereInput) {
    const rows = await this.db.profilePhoto.findMany({ where: { ...where, ready: false, profile: { enabled: true }, photo: COPYABLE }, orderBy: { position: 'asc' }, take: 1000 })
    let i = 0
    await Promise.all(Array.from({ length: 6 }, async () => { for (let r = rows[i++]; r; r = rows[i++]) await this.copy(r).catch((err) => log.warn({ row: r!.id, err: String(err) }, 'profile copy will be retried')) }))
    return rows.length
  }
  private async copy(row: ProfilePhoto) {
    const photo = await this.db.photo.findFirst({ where: { ...COPYABLE, id: row.photoId! }, include: { album: true } })
    if (!photo) return
    const from = mediaPath(photo.album, photo)
    await Promise.all(FILES.map((f) => this.storage.copyMedia(`${from}/${f}`, `${row.key}/${f}`)))
    const used = await this.db.$transaction(async (tx) => {
      await this.lock(tx, row.profileId!)
      // Taken out, hidden or closed while the files were on their way.
      const now = await tx.profilePhoto.findFirst({ where: { id: row.id, photo: ALLOWED, profile: { enabled: true } } })
      if (!now) return false
      await tx.profilePhoto.updateMany({ where: { profileId: row.profileId, photoId: row.photoId, id: { not: row.id } }, data: { photoId: null } })
      await tx.profilePhoto.update({ where: { id: row.id }, data: { ready: true, secret: photo.secret } })
      return true
    })
    if (!used) await this.wipe(row.key)
  }
  /** The picture behind a photo changed: a new edit from Lightroom, a watermark. The page gets it under a new key. */
  async refresh(photoId?: string) {
    const rows = await this.db.profilePhoto.findMany({ where: { photoId: photoId ?? { not: null }, ready: true, profile: { enabled: true }, photo: COPYABLE }, include: { photo: { select: { secret: true } } } })
    const old = rows.filter((r) => r.secret !== r.photo!.secret)
    for (const r of old) await this.db.$transaction(async (tx) => {
      await this.lock(tx, r.profileId!)
      if ((await tx.profilePhoto.count({ where: { id: r.id, photoId: r.photoId } })) && !(await tx.profilePhoto.count({ where: { profileId: r.profileId, photoId: r.photoId, ready: false } }))) await tx.profilePhoto.create({ data: { profileId: r.profileId, photoId: r.photoId, key: newKey(), position: r.position } })
    })
    const n = await this.fill(photoId ? { photoId } : {})
    if (n) await this.tidy()
    return n
  }

  /** Called after anything that hides, closes or deletes. Photos that may not be shown leave the choice for good, their files right away. */
  async tidy(albumId?: string) {
    try { await this.drop(albumId) } catch (err) { log.error({ err: String(err) }, 'profile files will be removed by the next sweep') }
  }
  private async drop(albumId?: string) {
    const bad: Prisma.ProfilePhotoWhereInput = { photo: { is: { ...(albumId && { albumId }), NOT: ALLOWED } } }
    const hit = await this.db.profilePhoto.findMany({ where: { photoId: { not: null }, ...bad }, select: { id: true, profileId: true } })
    if (hit.length) await this.db.profilePhoto.updateMany({ where: { id: { in: hit.map((h) => h.id) } }, data: { photoId: null } })
    const bin = await this.db.profilePhoto.findMany({ where: { OR: [{ photoId: null }, { profileId: null }] }, take: 2000 })
    if (!bin.length) return 0
    await this.wipe(...bin.map((r) => r.key))
    await this.db.profilePhoto.deleteMany({ where: { id: { in: bin.map((r) => r.id) } } })
    await this.db.profile.updateMany({ where: { photographerId: { in: [...new Set(bin.flatMap((r) => r.profileId ?? []))] } }, data: { updatedAt: new Date() } })
    await this.redis.client.del(LIST)
    return bin.length
  }
  /** Every five minutes: finishes what a crash or a storage error left behind. */
  async sweep() { const removed = await this.drop(), copied = await this.refresh(); return { removed, copied } }
}
