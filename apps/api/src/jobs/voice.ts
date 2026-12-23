import { Injectable } from '@nestjs/common'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { limits } from '@app/config'
import type { Locale } from '@app/shared'
import { Db } from '../core/db'
import { env } from '../core/env'
import { Quota } from '../core/quota'
import { Storage } from '../core/storage'
import { Notifier } from '../notify/notifier'
import { albumTitle } from '../studio/album.service'
import { exec } from './exec'

/** Under the album's own prefix, so deleting the album takes the recordings with it. */
export const wishKey = (albumId: string, id: string, raw = false) => `a/${albumId}/w/${id}${raw ? '.raw' : '.m4a'}`
const BARS = 48, RATE = 8000
/** Loudness of equal slices, scaled to the loudest one so a quiet voice still draws a picture. */
export function bars(pcm: Buffer, n = BARS) {
  const samples = Math.floor(pcm.length / 2), step = Math.max(1, Math.floor(samples / n)), rms: number[] = []
  for (let i = 0; i < n; i++) { let sum = 0, c = 0; for (let j = i * step; j < Math.min(samples, (i + 1) * step); j++) { sum += pcm.readInt16LE(j * 2) ** 2; c++ } rms.push(c ? Math.sqrt(sum / c) : 0) }
  const top = Math.max(...rms, 1)
  return rms.map((v) => Math.round((v / top) * 100))
}

@Injectable()
export class VoiceProcessor {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly quota: Quota, private readonly notifier: Notifier) {}
  async run(id: string) {
    const w = await this.db.wish.findUnique({ where: { id }, include: { album: true } })
    if (!w || w.status !== 'PROCESSING' || w.album.deletedAt) return
    const dir = await mkdtemp(join(tmpdir(), 'voice-')), raw = wishKey(w.albumId, id, true), key = wishKey(w.albumId, id)
    try {
      const file = join(dir, 'in'), out = join(dir, 'v.m4a'), pcm = join(dir, 'v.pcm')
      await this.storage.download('originals', raw, file)
      // Browsers record WebM, Ogg or MP4. Evening out the loudness matters more than fidelity: people whisper at a loud party.
      // The list of formats keeps playlists out, which could make ffmpeg open other files.
      try {
        await exec('ffmpeg', ['-v', 'error', '-y', '-protocol_whitelist', 'file', '-format_whitelist', 'matroska,webm,ogg,mov,mp4,m4a,3gp,3g2,mj2,mp3,wav,aac,caf,amr', '-i', file, '-map', '0:a:0', '-map_metadata', '-1', '-t', String(limits.wishSeconds + 1), '-af', 'highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '44100', '-ac', '1', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out], 90_000)
        await exec('ffmpeg', ['-v', 'error', '-y', '-i', out, '-f', 's16le', '-ar', String(RATE), '-ac', '1', pcm], 60_000)
      } catch (e) { if (/exited with (1|183|234):/.test(String(e))) return await this.fail(id); throw e }
      const samples = await readFile(pcm), durationMs = Math.round((samples.length / 2 / RATE) * 1000)
      if (durationMs < 700) return await this.fail(id)
      await this.storage.put('originals', key, createReadStream(out), 'audio/mp4')
      const done = await this.db.wish.updateMany({ where: { id, status: 'PROCESSING' }, data: { status: 'READY', durationMs, peaks: bars(samples) } })
      // The author changed their mind while it was being prepared.
      if (!done.count) { await this.storage.remove('originals', [key, raw]); return }
      await this.storage.remove('originals', [raw])
      await this.db.album.update({ where: { id: w.albumId }, data: { version: { increment: 1 } } })
      if ((await this.db.wish.count({ where: { albumId: w.albumId, status: 'READY' } })) !== 1) return
      for (const s of await this.db.subscriber.findMany({ where: { albumId: w.albumId, role: 'COUPLE', unsubscribed: false } })) {
        const locale = s.locale as Locale
        await this.notifier.send({ kind: 'wish', to: s.email, locale, albumId: w.albumId, unsubToken: s.unsubToken, data: { album: albumTitle(w.album, locale), url: `${env.APP_URL}/a/${w.album.token}?tab=wishes` } }, `wish-${s.id}`)
      }
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  async fail(id: string) {
    const w = await this.db.$transaction(async (tx) => {
      const [row] = await tx.wish.updateManyAndReturn({ where: { id, status: 'PROCESSING' }, data: { status: 'FAILED' } })
      if (row) await this.quota.release(tx, { albumId: row.albumId, bytes: row.bytes, guestId: row.guestId, source: 'GUEST', archivedAt: null })
      return row
    })
    if (w) await this.storage.remove('originals', [wishKey(w.albumId, id, true)])
  }
}
