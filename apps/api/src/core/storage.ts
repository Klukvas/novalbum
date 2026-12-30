import { Injectable } from '@nestjs/common'
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CopyObjectCommand, CreateBucketCommand, CreateMultipartUploadCommand, DeleteObjectCommand, DeleteObjectsCommand,
  GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, ListPartsCommand, PutBucketCorsCommand, PutBucketLifecycleConfigurationCommand,
  PutBucketPolicyCommand, PutObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { createHmac, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { safeEqual } from './crypto'
import { env } from './env'
import { log } from './log'

export type Bucket = 'originals' | 'media' | 'archive'
const names: Record<Bucket, string> = { originals: env.S3_BUCKET_ORIGINALS, media: env.S3_BUCKET_MEDIA, archive: env.S3_BUCKET_ARCHIVE }
const IMMUTABLE = 'public, max-age=31536000, immutable'

function sourceSignature(key: string, source: string) {
  const secret = createHmac('sha256', env.S3_SECRET_KEY).update('novalbum:original-source:v1').digest()
  return createHmac('sha256', secret).update(`original:${key}:${source}`).digest('base64url')
}

/**
 * S3-compatible storage. RustFS locally; in production everything is in Cloudflare R2. Originals may move to another S3 storage later.
 * Cloudflare's terms allow a picture gallery and video on its CDN only from its own storage, hence the separate media client.
 */
@Injectable()
export class Storage {
  private readonly s3 = this.make(env.S3_ENDPOINT)
  private readonly pub = this.make(env.S3_PUBLIC_ENDPOINT)
  private readonly media = env.MEDIA_S3_ENDPOINT ? this.make(env.MEDIA_S3_ENDPOINT, env.MEDIA_S3_REGION, env.MEDIA_S3_ACCESS_KEY, env.MEDIA_S3_SECRET_KEY) : this.s3
  private of(bucket: Bucket) { return bucket === 'media' ? this.media : this.s3 }
  private make(endpoint: string, region = env.S3_REGION, accessKeyId = env.S3_ACCESS_KEY, secretAccessKey = env.S3_SECRET_KEY) {
    return new S3Client({
      endpoint, region, forcePathStyle: env.S3_PATH_STYLE, credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', maxAttempts: 4,
    })
  }

  async put(bucket: Bucket, Key: string, Body: Buffer | Readable, ContentType: string, source?: string, condition?: '*' | { IfMatch: string; ContentLength: number; etag?: string }) {
    const CacheControl = bucket === 'media' ? IMMUTABLE : undefined
    // Authenticate the source independently of how the S3 provider handles unsigned metadata headers.
    const Metadata = source ? { 'source-sha256': source, 'source-signature': sourceSignature(Key, source) } : undefined
    const params = { Bucket: names[bucket], Key, Body, ContentType, CacheControl, Metadata, IfNoneMatch: condition === '*' ? condition : undefined }
    if (condition && condition !== '*') {
      const { IfMatch, ContentLength } = condition
      condition.etag = (await this.of(bucket).send(new PutObjectCommand({ ...params, IfMatch, ContentLength }))).ETag
      return
    }
    if (Buffer.isBuffer(Body)) await this.of(bucket).send(new PutObjectCommand(params))
    else await new Upload({ client: this.of(bucket), params, partSize: 16 << 20, queueSize: 3 }).done()
  }
  private get(bucket: Bucket, Key: string) { return this.of(bucket).send(new GetObjectCommand({ Bucket: names[bucket], Key })) }
  async stream(bucket: Bucket, key: string) { return (await this.get(bucket, key)).Body as Readable }
  async download(bucket: Bucket, key: string, file: string, result?: { etag?: string }) {
    const { Body, Metadata, ETag } = await this.get(bucket, key)
    await pipeline(Body as Readable, createWriteStream(file))
    if (result) result.etag = ETag
    const source = Metadata?.['source-sha256']
    return source && safeEqual(Metadata?.['source-signature'] ?? '', sourceSignature(key, source)) ? source : undefined
  }
  async size(bucket: Bucket, Key: string): Promise<number | null> {
    try { return (await this.of(bucket).send(new HeadObjectCommand({ Bucket: names[bucket], Key }))).ContentLength ?? 0 } catch (e) { if (isMissing(e)) return null; throw e }
  }
  /** Server-side copy between the private buckets. */
  async copy(from: Exclude<Bucket, 'media'>, key: string, to: Exclude<Bucket, 'media'>) { await this.s3.send(new CopyObjectCommand({ Bucket: names[to], Key: key, CopySource: `${names[from]}/${encodeURI(key)}` })) }
  /** Copy inside the public bucket. Type and cache headers travel along. */
  async copyMedia(from: string, to: string) { await this.media.send(new CopyObjectCommand({ Bucket: names.media, Key: to, CopySource: `${names.media}/${encodeURI(from)}` })) }
  async checkOriginalIfMatch() {
    const Key = 'clean-records/' + randomUUID(), target = { Bucket: names.originals, Key }
    await this.s3.send(new PutObjectCommand({ ...target, Body: 'a', IfNoneMatch: '*' }))
    try {
      try { await this.s3.send(new PutObjectCommand({ ...target, Body: 'b', IfMatch: '"00000000000000000000000000000000"' })) }
      catch (e) {
        if (httpStatus(e) !== 412) throw e
        const { Body } = await this.get('originals', Key)
        return await Body?.transformToString() === 'a'
      }
      return false
    } finally { await this.s3.send(new DeleteObjectCommand(target)) }
  }
  async removeOriginalIfMatch(Key: string, IfMatch: string) {
    const target = { Bucket: names.originals, Key }
    try {
      if ((await this.s3.send(new HeadObjectCommand(target))).ETag !== IfMatch) return
      await this.s3.send(new DeleteObjectCommand({ ...target, IfMatch }))
    }
    catch (e) { if (!isMissing(e) && !isConflict(e)) throw e }
  }
  async remove(bucket: Bucket, keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const r = await this.of(bucket).send(new DeleteObjectsCommand({ Bucket: names[bucket], Delete: { Quiet: true, Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) } }))
      if (r.Errors?.length) throw new Error(`delete failed: ${r.Errors[0]!.Key} ${r.Errors[0]!.Message}`)
    }
  }
  async list(bucket: Bucket, Prefix: string) {
    const keys: string[] = []
    let ContinuationToken: string | undefined
    do {
      const r = await this.of(bucket).send(new ListObjectsV2Command({ Bucket: names[bucket], Prefix, ContinuationToken }))
      for (const o of r.Contents ?? []) keys.push(o.Key!)
      ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined
    } while (ContinuationToken)
    return keys
  }
  async removePrefix(bucket: Bucket, prefix: string) {
    if (prefix.length < 8) throw new Error('refusing to delete a short prefix')
    const keys = await this.list(bucket, prefix)
    await this.remove(bucket, keys)
    return keys
  }

  presignPut(key: string, size: number, type: string) {
    return getSignedUrl(this.pub, new PutObjectCommand({ Bucket: names.originals, Key: key, ContentLength: size, ContentType: type, IfNoneMatch: '*' }), { expiresIn: 3600, signableHeaders: new Set(['content-type', 'content-length', 'host', 'if-none-match']) })
  }
  presignPart(key: string, uploadId: string, part: number) {
    return getSignedUrl(this.pub, new UploadPartCommand({ Bucket: names.originals, Key: key, UploadId: uploadId, PartNumber: part }), { expiresIn: 3600 })
  }
  presignGet(key: string, filename: string, bucket: Bucket = 'originals', expiresIn = 300) {
    const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_')
    return getSignedUrl(bucket === 'media' && env.MEDIA_S3_ENDPOINT ? this.media : this.pub, new GetObjectCommand({ Bucket: names[bucket], Key: key, ResponseContentDisposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}` }), { expiresIn })
  }
  async createMultipart(key: string, type: string) { return (await this.s3.send(new CreateMultipartUploadCommand({ Bucket: names.originals, Key: key, ContentType: type }))).UploadId! }
  /** Uploaded parts according to the storage itself, or null when the upload no longer exists. */
  async parts(key: string, uploadId: string) {
    const out: { PartNumber: number; ETag: string; Size: number }[] = []
    let PartNumberMarker: string | undefined
    try {
      do {
        const r = await this.s3.send(new ListPartsCommand({ Bucket: names.originals, Key: key, UploadId: uploadId, PartNumberMarker }))
        for (const p of r.Parts ?? []) out.push({ PartNumber: p.PartNumber!, ETag: p.ETag!, Size: p.Size ?? 0 })
        PartNumberMarker = r.IsTruncated ? r.NextPartNumberMarker : undefined
      } while (PartNumberMarker)
      return out
    } catch (e) { if (isMissing(e)) return null; throw e }
  }
  async completeMultipart(key: string, uploadId: string, parts: { PartNumber: number; ETag: string }[]) {
    await this.s3.send(new CompleteMultipartUploadCommand({ Bucket: names.originals, Key: key, UploadId: uploadId, IfNoneMatch: '*', MultipartUpload: { Parts: parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) } }))
  }
  async abortMultipart(key: string, uploadId: string) {
    try { await this.s3.send(new AbortMultipartUploadCommand({ Bucket: names.originals, Key: key, UploadId: uploadId })) } catch (e) { if (!isMissing(e)) throw e }
  }

  /** Creates buckets, CORS, lifecycle and the public read policy. Safe to run on every start. */
  async ensureBuckets() {
    for (const id of ['originals', 'media', 'archive'] as const) {
      const Bucket = names[id], s3 = this.of(id), external = id === 'media' && !!env.MEDIA_S3_ENDPOINT
      // A storage key limited to objects cannot configure buckets. That is a sane production setup, so it only warns.
      const setup = async (what: string, run: () => Promise<unknown>) => { try { await run() } catch (e) { if (env.NODE_ENV !== 'production') throw e; log.warn({ bucket: Bucket, what, err: String(e) }, 'bucket setup skipped, see README') } }
      try { await s3.send(new HeadBucketCommand({ Bucket })) } catch { await setup('create', () => s3.send(new CreateBucketCommand({ Bucket }))) }
      await setup('lifecycle', () => s3.send(new PutBucketLifecycleConfigurationCommand({ Bucket, LifecycleConfiguration: { Rules: [{ ID: 'abort-stale-multipart', Status: 'Enabled', Filter: { Prefix: '' }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 3 } }] } })))
      if (id === 'archive') continue
      // Any origin: studios use their own domains, and a presigned URL is what authorises an upload.
      await setup('cors', () => s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: ['*'], AllowedMethods: id === 'media' ? ['GET', 'HEAD'] : ['PUT', 'GET', 'HEAD'], AllowedHeaders: ['*'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 86400 }] } })))
      // R2 is opened by attaching a custom domain, not by a bucket policy.
      if (id === 'media' && !external) await setup('policy', () => s3.send(new PutBucketPolicyCommand({ Bucket, Policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { AWS: ['*'] }, Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${Bucket}/*`] }] }) })))
    }
    log.info('storage ready')
  }
}
const httpStatus = (e: unknown) => (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode
export const isConflict = (e: unknown) => {
  const status = httpStatus(e)
  return status === 409 || status === 412
}
const isMissing = (e: unknown) => { const x = e as { name?: string; $metadata?: { httpStatusCode?: number } }; return x?.$metadata?.httpStatusCode === 404 || x?.name === 'NoSuchKey' || x?.name === 'NoSuchUpload' || x?.name === 'NotFound' }

export const originalKey = (albumId: string, photoId: string) => `a/${albumId}/o/${photoId}`
export const mediaPath = (album: { mediaKey: string }, photo: { secret: string }) => `${album.mediaKey}/${photo.secret}`
export const albumPrefix = (albumId: string) => `a/${albumId}/`

/**
 * Removes everything under these folders from the CDN edge. By folder, because the cache keeps a separate copy for every site
 * that asks with an Origin header, and a purge by address misses those. No-op without Cloudflare credentials.
 */
export async function purgeCdn(paths: string[]) {
  if (!env.CLOUDFLARE_ZONE_ID || !env.CLOUDFLARE_API_TOKEN) return
  const base = env.MEDIA_URL.replace(/^https?:\/\//, '')
  for (let i = 0; i < paths.length; i += 100) {
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CLOUDFLARE_ZONE_ID}/purge_cache`, {
      method: 'POST', headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prefixes: paths.slice(i, i + 100).map((p) => `${base}/${p.replace(/\/$/, '')}`) }), signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`cdn purge ${res.status}`)
  }
}
