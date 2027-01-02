import { ArgumentsHost, CallHandler, CanActivate, Catch, createParamDecorator, ExceptionFilter, ExecutionContext, HttpException, Injectable, NestInterceptor } from '@nestjs/common'
import type { Album, Guest, Photographer } from '@prisma/client'
import type { CookieOptions, Request, Response } from 'express'
import { map } from 'rxjs'
import { hash, verifySigned } from './crypto'
import { Db } from './db'
import { env } from './env'
import { AppError, notFound } from './errors'
import { capture } from './log'

export interface AppRequest extends Request { me?: Photographer; album?: Album; guest?: Guest | null; rawBody?: Buffer }
const secure = env.APP_URL.startsWith('https:')
export const cookie = (days: number): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: days * 86_400_000 })
export const SESSION = 'sid'
export const guestCookie = (album: { token: string }) => `g_${album.token.slice(0, 10)}`
export const pinCookie = (album: { token: string }) => `p_${album.token.slice(0, 10)}`
export const pinProof = (album: Album) => hash(`${album.id}:${album.pinHash}:${env.APP_SECRET}`)

export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().me!)
export const AlbumParam = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().album!)
export const GuestParam = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().guest!)

export function checkStudioWrite(req: Request, me: Photographer) {
  if (me.deletionStartedAt && req.method !== 'GET' && req.method !== 'HEAD') throw new AppError(409, 'deletion_started')
}

/** Signed-in photographer. When the route has `:albumId` the album must belong to them. */
@Injectable()
export class StudioGuard implements CanActivate {
  constructor(private readonly db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>()
    const token = verifySigned(req.cookies?.[SESSION])
    const session = token && (await this.db.session.findUnique({ where: { id: hash(token) }, include: { photographer: true } }))
    if (!session || session.expiresAt < new Date()) throw new AppError(401, 'signed_out')
    req.me = session.photographer
    if (req.route.path !== '/api/auth/me/restore') checkStudioWrite(req, req.me)
    const albumId = req.params.albumId as string | undefined
    if (albumId) {
      if (!/^[0-9a-f-]{36}$/i.test(albumId)) throw notFound()
      const album = await this.db.album.findFirst({ where: { id: albumId, photographerId: req.me.id, deletedAt: null } })
      if (!album) throw notFound()
      req.album = album
    }
    return true
  }
}

/** The album stays open through its last day. */
export const expired = (a: { expiresAt: Date | null }) => !!a.expiresAt && a.expiresAt.getTime() + 86_400_000 < Date.now()

/** Resolves the album by its public token, checks PIN and expiry, attaches the guest if one is known. */
@Injectable()
export class AlbumGuard implements CanActivate {
  constructor(protected readonly db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>()
    const album = await this.db.album.findUnique({ where: { token: String(req.params.token) } })
    if (!album || album.deletedAt || expired(album)) throw notFound()
    req.album = album
    const token = verifySigned(req.cookies?.[guestCookie(album)])
    const guest = token ? await this.db.guest.findUnique({ where: { tokenHash: hash(token) } }) : null
    req.guest = guest?.albumId === album.id ? guest : null
    if (album.pinHash && req.guest?.role !== 'COUPLE' && req.cookies?.[pinCookie(album)] !== pinProof(album)) throw new AppError(401, 'pin_required')
    return true
  }
}
@Injectable()
export class GuestGuard extends AlbumGuard {
  constructor(db: Db) { super(db) }
  override async canActivate(ctx: ExecutionContext) {
    await super.canActivate(ctx)
    if (!ctx.switchToHttp().getRequest<AppRequest>().guest) throw new AppError(401, 'guest_required')
    return true
  }
}
@Injectable()
export class CoupleGuard extends GuestGuard {
  constructor(db: Db) { super(db) }
  override async canActivate(ctx: ExecutionContext) {
    await super.canActivate(ctx)
    if (ctx.switchToHttp().getRequest<AppRequest>().guest!.role !== 'COUPLE') throw new AppError(403, 'couple_only')
    return true
  }
}

/** Cookie auth plus JSON: a cross-site write is stopped by checking Origin. */
export function originCheck(req: Request, res: Response, next: () => void) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/api/webhooks/') || req.path.startsWith('/api/unsubscribe/')) return next()
  const origin = req.headers.origin
  if (origin && origin !== new URL(env.APP_URL).origin) {
    // Custom studio domains are served by the same proxy, so same-host requests are fine.
    if (new URL(origin).host !== (req.headers['x-forwarded-host'] ?? req.headers.host)) { res.status(403).json({ error: 'bad_origin' }); return }
  }
  next()
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>(), req = host.switchToHttp().getRequest<AppRequest>()
    if (res.headersSent) { res.end(); return }
    if (err instanceof AppError) { if (err.details?.retryAfter) res.setHeader('Retry-After', String(err.details.retryAfter)); res.status(err.getStatus()).json(err.getResponse()); return }
    if (err instanceof HttpException) { res.status(err.getStatus()).json({ error: err.getStatus() === 404 ? 'not_found' : 'bad_request' }); return }
    const type = (err as { type?: string })?.type
    if (type === 'entity.too.large') { res.status(413).json({ error: 'too_large' }); return }
    if (type === 'entity.parse.failed') { res.status(400).json({ error: 'invalid_input' }); return }
    const ref = capture(err, { path: req.route?.path, method: req.method })
    res.status(500).json({ error: 'server_error', ref })
  }
}
/** BigInt byte counters are far below 2^53, so plain numbers are safe on the wire. */
export const plain = (v: unknown): unknown =>
  typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v
@Injectable()
export class PlainInterceptor implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler) { return next.handle().pipe(map((v) => (Buffer.isBuffer(v) ? v : v === undefined ? { ok: true } : plain(v)))) }
}
