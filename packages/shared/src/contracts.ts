import { z } from 'zod'
import { PROFILE_MAX } from './slug'
import { ANIMALS, FONT_PAIRS, LEAD_CURRENCIES, LOCALES, REACTIONS, type Animal, type Locale } from './constants'
import { NAME_MAX, stripInvisible } from './identity'
import { QR_CAPTION_MAX, QR_CENTRES, QR_SHAPES, qrUnprintable } from './qr'

export const locale = z.enum(LOCALES)
export const SECTIONS = ['photographer', 'guests', 'couple'] as const
export type Section = (typeof SECTIONS)[number]

const text = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null)
export const email = z.string().trim().toLowerCase().pipe(z.email().max(254))
const httpUrl = z.string().trim().max(500).pipe(z.url({ protocol: /^https?$/ }))
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(v)), 'date')

/** Who the account is for. It only changes what the studio shows, never rights, plans, prices or limits; none (older accounts) reads as a photographer. */
export const ACCOUNT_KINDS = ['EVENT', 'PHOTOGRAPHER'] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]
export const accountKind = z.enum(ACCOUNT_KINDS)
export const registerInput = z.object({ email, termsVersion: z.string().optional(), password: z.string().min(10).max(200), studio: text(80), locale, country: z.string().length(2).toUpperCase().default('UA'), ref: z.string().max(40).optional(),
  /** The hosts themselves, without a photographer: nothing to book, so no enquiry button. */
  own: z.boolean().optional(),
  /** Optional: a sign-up page opened before the question existed does not send it, and the account then stays without one. */
  kind: accountKind.optional() })
export const loginInput = z.object({ email, password: z.string().max(200) })
export const forgotInput = z.object({ email })
export const resetInput = z.object({ token: text(100), password: z.string().min(10).max(200) })
export const tokenInput = z.object({ token: text(100) })

export const notifyPrefs = z.object({ firstUpload: z.boolean(), digest: z.boolean(), reports: z.boolean(), leads: z.boolean(), quota: z.boolean() })
export type NotifyPrefs = z.infer<typeof notifyPrefs>
export const defaultNotify: NotifyPrefs = { firstUpload: true, digest: true, reports: true, leads: true, quota: true }
export const accountInput = z.object({ locale: locale.optional(), country: z.string().length(2).toUpperCase().optional(), notify: notifyPrefs.optional(), kind: accountKind.optional() })
export const deleteAccountInput = z.object({ password: z.string().max(200) })

export const brandInput = z.object({
  studioName: text(80),
  accent: hex.nullish(),
  fontPair: z.enum(FONT_PAIRS),
  theme: z.enum(['light', 'dark']),
  linkUrl: httpUrl.nullish().or(z.literal('').transform(() => null)),
  about: optionalText(240),
  leadMode: z.enum(['FORM', 'LINK', 'OFF']),
  leadUrl: httpUrl.nullish().or(z.literal('').transform(() => null)),
  customDomain: z.string().trim().toLowerCase().regex(/^(?=.{4,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,}$/).nullish().or(z.literal('').transform(() => null)),
})

export const profileInput = z.object({
  enabled: z.boolean(),
  slug: z.string().trim().toLowerCase().max(80).nullish().transform((v) => v || null),
  city: optionalText(60),
  photoIds: z.array(z.uuid()).max(PROFILE_MAX).refine((v) => new Set(v).size === v.length, 'repeated'),
  /** The people in the photos agreed to be shown. Asked again whenever photos are added. */
  consent: z.boolean().optional(),
})

export const albumCreate = z.object({ nameA: text(40), nameB: optionalText(40), eventDate: day, locale: locale.optional() })
export const albumUpdate = z.object({
  nameA: text(40), nameB: optionalText(40), eventDate: day,
  guestUploads: z.boolean(), premoderate: z.boolean(), comments: z.boolean(),
  download: z.enum(['OFF', 'WEB', 'ORIGINAL']), downloadScope: z.enum(['ALL', 'GUESTS']),
  watermark: z.boolean(), keepGps: z.boolean(), wishes: z.boolean(),
  /** Off for formal events: guests get no ready-made name and must type one. */
  nicknames: z.boolean(),
  selectionLimit: z.number().int().min(1).max(1000),
  guestAlbumGb: z.number().int().min(1).max(1000),
  videoSeconds: z.number().int().min(10).max(600),
  expiresAt: day.nullable(), coverId: z.uuid().nullable(),
}).partial()
/** What a template carries over. Names, dates, the code and face search belong to one event and stay out. */
export const TEMPLATE_KEYS = ['locale', 'guestUploads', 'premoderate', 'comments', 'wishes', 'download', 'downloadScope', 'watermark', 'keepGps', 'selectionLimit', 'guestAlbumGb', 'videoSeconds', 'nicknames', 'qrStyle'] as const
export const templateInput = albumUpdate.pick({ guestUploads: true, premoderate: true, comments: true, wishes: true, download: true, downloadScope: true, watermark: true, keepGps: true, selectionLimit: true, guestAlbumGb: true, videoSeconds: true, nicknames: true }).extend({ locale: locale.optional(), qrStyle: z.lazy(() => qrStyle).nullish() })
export type AlbumTemplate = z.infer<typeof templateInput> & { savedAt: string }
/** Every card design, in the order the studio offers them. `CardDesign` (card.ts) is derived from this list. */
export const CARD_DESIGNS = ['journal', 'classic', 'photo', 'colour', 'table'] as const
/** `sheet` is A4 with four A6 cards, for a printer at home. */
export const CARD_SIZES = ['A6', 'A5', 'A3', 'sheet'] as const
export const cardQuery = z.object({ size: z.enum(CARD_SIZES).catch('A6'), design: z.enum(CARD_DESIGNS).catch('journal') })
/** How the album's code looks; null puts back today's plain code. The caption draws a frame with it under the code. */
export const qrStyle = z.object({
  colour: hex, dots: z.enum(QR_SHAPES), corners: z.enum(QR_SHAPES), centre: z.enum(QR_CENTRES),
  // Refused, never quietly changed: a character the print cannot draw would be a box on paper (qrUnprintable).
  caption: z.string().transform(stripInvisible).pipe(z.string().trim().max(QR_CAPTION_MAX).refine((v) => !qrUnprintable(v), { message: 'qr_caption_char' })).nullish().transform((v) => v || null),
})
export const qrStyleInput = z.object({ qrStyle: qrStyle.nullable() })
export const pinInput = z.object({ pin: z.string().regex(/^\d{4,8}$/).nullable() })
export const facesEnable = z.object({ enabled: z.boolean(), coupleAgreed: z.boolean().optional(), guestsNotified: z.boolean().optional() })
export const inviteInput = z.object({ email: email.nullish() })
export const announceInput = z.object({ stage: z.enum(['PEEK', 'FULL']) })

export const fileInput = z.object({
  id: z.uuid(), name: text(255), size: z.number().int().positive(), mime: z.string().max(100),
  sha256: z.string().regex(/^[0-9a-f]{64}$/), takenAt: z.iso.datetime().nullish(),
})
export type FileInput = z.infer<typeof fileInput>
export const uploadInit = z.object({ files: z.array(fileInput).min(1).max(50) })
export const importInput = z.object({ url: z.string().trim().min(1).max(2000) })
export const lightroomUpload = z.object({ name: text(255), replace: z.uuid().optional() })
export const lightroomDelete = z.object({ ids: z.array(z.uuid()).min(1).max(500) })
export const partsInput = z.object({ parts: z.array(z.number().int().min(1).max(10000)).min(1).max(50) })
export const uploadStatusInput = z.object({ ids: z.array(z.uuid()).min(1).max(200) })
/** What the client must do next with one file. */
export type UploadPlan =
  | { id: string; photoId: string; action: 'put'; url: string; headers: Record<string, string> }
  | { id: string; photoId: string; action: 'multipart'; partSize: number; partCount: number; done: number[] }
  | { id: string; photoId: string; action: 'done'; duplicate: boolean }
  | { id: string; action: 'rejected'; reason: string }

/** Invisible characters go first, so the profanity filter and the uniqueness key see what a reader sees. */
const personName = z.string().transform((v) => stripInvisible(v).replace(/\s+/gu, ' ').trim()).pipe(z.string().max(NAME_MAX)).nullish().transform((v) => v || null)
/** `animal`: the avatar of a ready-made name, dropped by the client as soon as the guest edits the text. */
export const guestName = z.object({ name: personName, animal: z.enum(ANIMALS).nullish(), under16: z.boolean().optional() })
export const guestStart = guestName.extend({ turnstile: z.string().max(4000).nullish() })
export const pinTry = z.object({ pin: z.string().regex(/^\d{4,8}$/) })
export const commentInput = z.object({ body: text(500), parentId: z.uuid().nullish() })
export const reactionInput = z.object({ kind: z.enum(REACTIONS).nullable() })
export const reportInput = z.object({ target: z.enum(['PHOTO', 'COMMENT']), targetId: z.uuid(), reason: z.enum(['ME', 'OFFENSIVE', 'ILLEGAL', 'OTHER']), note: optionalText(500) })
export const subscribeInput = z.object({ email, consent: z.literal(true) })
export const leadInput = z.object({ name: text(80), contact: text(120), eventType: optionalText(60), eventDate: day.nullish().or(z.literal('').transform(() => null)), message: optionalText(1000), consent: z.literal(true) })
  .refine((v) => z.email().safeParse(v.contact).success || /^\+?[\d\s()-]{7,20}$/.test(v.contact), { path: ['contact'], message: 'contact' })
export const leadStatus = z.object({ status: z.enum(['NEW', 'IN_PROGRESS', 'WON', 'CLOSED']), amount: z.number().int().min(0).max(100_000_000).nullish(), currency: z.enum(LEAD_CURRENCIES).nullish() })
export const reportPeriod = z.object({ period: z.enum(['month', 'year', 'all']).default('year') })
export const moderateInput = z.object({ target: z.enum(['PHOTO', 'COMMENT']), ids: z.array(z.uuid()).min(1).max(500), action: z.enum(['APPROVE', 'HIDE', 'DELETE']), reason: optionalText(500) })
export const selectInput = z.object({ selected: z.boolean(), note: optionalText(500) })
export const exportInput = z.object({ scope: z.enum(['ALL', 'PHOTOGRAPHER', 'GUESTS', 'SELECTED', 'MINE']), ids: z.array(z.uuid()).max(1000).optional(), email: email.nullish() })
export const noticeInput = z.object({ url: httpUrl, reason: text(3000), name: optionalText(120), email, goodFaith: z.literal(true) })
export const checkoutInput = z.object({ planId: text(40), interval: z.enum(['month', 'year']).default('month') })

/** One gallery entry, sent for the whole section at once so the layout is known up front. Kept terse on purpose. */
export interface GalleryItem {
  id: string
  /** width / height, already rotated */
  r: number
  /** base64 thumbhash */
  h: string
  /** public path prefix on the media domain */
  k: string
  /** capture time, epoch ms, or null */
  t: number | null
  /** video duration in seconds */
  v?: number
  /** has HLS */
  s?: 1
  /** added by the viewer; never set on the projector */
  m?: 1
}
export interface StudioPublic { name: string; about: string | null; logo: string | null; link: string | null; accent: string | null; fontPair: (typeof FONT_PAIRS)[number]; theme: 'light' | 'dark'; leadMode: 'FORM' | 'LINK' | 'OFF'; leadUrl: string | null }
/** Everything the public page knows. No album, no couple, no photo id. */
export interface ProfilePublic { slug: string | null; url: string | null; locale: Locale; city: string | null; studio: StudioPublic; index: boolean; preview: boolean; photos: { k: string; r: number; h: string }[] }
export interface AlbumPublic {
  token: string; nameA: string; nameB: string | null; eventDate: string; locale: Locale
  stage: 'BEFORE' | 'PEEK' | 'FULL'; cover: { k: string; r: number; h: string } | null
  /** `profile`: name of the public page, when it is on. */
  studio: StudioPublic & { profile: string | null }
  guestUploads: boolean; comments: boolean; download: 'OFF' | 'WEB' | 'ORIGINAL'; downloadScope: 'ALL' | 'GUESTS'
  faces: boolean; premoderate: boolean; readOnly: boolean; videoSeconds: number
  counts: { photographer: number; guests: number }; version: string; pinRequired: boolean
  viewer: { role: 'GUEST' | 'COUPLE' | null; name: string | null; animal: Animal | null; started: boolean; under16: boolean; /** How many more files this guest may add. */ filesLeft: number }
  selection: { limit: number; count: number; sentAt: string | null } | null
  /** `on`: guests may record. The number is for the couple only. */
  wishes: { on: boolean; count: number }
  /** Guests start with a ready-made name; off means a name must be typed. */
  nicknames: boolean
}
export interface WishView { id: string; author: string | null; animal: Animal | null; mine: boolean; status: 'PROCESSING' | 'READY' | 'FAILED'; seconds: number; peaks: number[]; at: string }
export interface PhotoDetail {
  id: string; section: 'photographer' | 'guests'; author: string | null; authorAnimal: Animal | null; takenAt: string | null; mine: boolean; canDownload: boolean
  reactions: Record<string, number>; myReaction: string | null; comments: CommentView[]; selected: boolean; note: string | null
}
export interface CommentView { id: string; parentId: string | null; author: string | null; animal: Animal | null; role: 'GUEST' | 'COUPLE' | 'PHOTOGRAPHER'; body: string; at: string; mine: boolean }
/** One guest in the couple's "shared by" filter. Hidden photos are not counted. */
export interface GuestFilterItem { id: string; name: string | null; animal: Animal | null; count: number }
