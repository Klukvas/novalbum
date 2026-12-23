import { Injectable } from '@nestjs/common'
import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Db } from '../core/db'
import { originalKey, Storage } from '../core/storage'
import { AlbumService, mediaPath } from '../studio/album.service'
import { cameraTime, header, ImageProcessor, sniff, Unprocessable } from './images'

/** ffmpeg runs at the lowest CPU priority, so photos are never held up. */
function exec(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('nice', ['-n', '19', cmd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs)
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err = (err + d).slice(-2000)))
    p.on('error', reject)
    p.on('close', (code) => { clearTimeout(t); if (code === 0) resolve(out); else reject(new Error(`${cmd} exited with ${code}: ${err}`)) })
  })
}
interface Probe { streams?: { codec_type: string; width?: number; height?: number; duration?: string }[]; format?: { duration?: string; tags?: Record<string, string> } }

@Injectable()
export class VideoProcessor {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly images: ImageProcessor, private readonly albums: AlbumService) {}
  async run(photoId: string) {
    const photo = await this.db.photo.findUnique({ where: { id: photoId }, include: { album: true } })
    if (!photo || photo.album.deletedAt || photo.archivedAt) return
    const album = photo.album, dir = await mkdtemp(join(tmpdir(), 'vid-'))
    try {
      const file = join(dir, 'in'), out = join(dir, 'v.mp4'), poster = join(dir, 'poster.png')
      await this.storage.download('originals', originalKey(album.id, photo.id), file)
      if (sniff(await header(file)) !== 'video') throw new Unprocessable('unsupported_type')
      let probe: Probe
      try { probe = JSON.parse(await exec('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], 30_000)) as Probe } catch { throw new Unprocessable('broken_file') }
      if (!probe.streams?.some((s) => s.codec_type === 'video')) throw new Unprocessable('broken_file')
      const seconds = Number(probe.format?.duration ?? 0)
      if (photo.source === 'GUEST' && seconds > album.videoSeconds + 1) throw new Unprocessable('video_too_long')
      // Shorter side capped at 1080 so portrait and landscape both end up as 1080p; dimensions stay even.
      const scale = "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)':flags=bicubic,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p"
      try {
        await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-vf', scale, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '6M', '-bufsize', '12M', '-profile:v', 'high', '-r', '30', '-g', '60', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', out], Math.max(120_000, seconds * 15_000))
        await exec('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.min(seconds * 0.1, 1.5)), '-i', out, '-frames:v', '1', poster], 60_000)
      } catch (e) { if (/Invalid data|moov atom|exited with 1:/.test(String(e))) throw new Unprocessable('broken_file'); throw e }
      const prefix = mediaPath(album, photo), hls = seconds > 60
      await this.storage.put('media', `${prefix}/v.mp4`, createReadStream(out), 'video/mp4')
      if (hls) {
        const h = join(dir, 'hls'); await mkdir(h)
        await exec('ffmpeg', ['-v', 'error', '-y', '-i', out, '-c', 'copy', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(h, '%03d.ts'), join(h, 'v.m3u8')], 120_000)
        for (const f of await readdir(h)) await this.storage.put('media', `${prefix}/${f}`, createReadStream(join(h, f)), f.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl')
      }
      const meta = await this.images.preview({ ...album, watermark: false }, photo, { file: poster, rotated: true })
      await this.images.scrub(photo, album, file, 'always')
      await this.images.ready(photo, album, { ...meta, takenAt: cameraTime(probe.format?.tags?.creation_time) ?? photo.takenAt, durationMs: Math.round(seconds * 1000), hls })
    } finally { await rm(dir, { recursive: true, force: true }); await this.albums.sweepAfterJob(photo) }
  }
}
