import { Injectable } from '@nestjs/common'
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CopyObjectCommand, CreateBucketCommand, CreateMultipartUploadCommand, DeleteObjectsCommand,
  GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, ListPartsCommand, PutBucketCorsCommand, PutBucketLifecycleConfigurationCommand,
  PutBucketPolicyCommand, PutObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { env } from './env'
import { log } from './log'

export type Bucket = 'originals' | 'media' | 'archive'
const names: Record<Bucket, string> = { originals: env.S3_BUCKET_ORIGINALS, media: env.S3_BUCKET_MEDIA, archive: env.S3_BUCKET_ARCHIVE }
const IMMUTABLE = 'public, max-age=31536000, immutable'

/** S3-compatible storage. RustFS locally, Hetzner Object Storage in production: only env differs. */
@Injectable()
export class Storage {
  private readonly s3 = this.make(env.S3_ENDPOINT)
  private readonly pub = this.make(env.S3_PUBLIC_ENDPOINT)
  private make(endpoint: string) {
    return new S3Client({
      endpoint, region: env.S3_REGION, forcePathStyle: env.S3_PATH_STYLE, credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
      requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', maxAttempts: 4,
    })
  }

  async put(bucket: Bucket, Key: string, Body: Buffer | Readable, ContentType: string) {
    const CacheControl = bucket === 'media' ? IMMUTABLE : undefined
    if (Buffer.isBuffer(Body)) await this.s3.send(new PutObjectCommand({ Bucket: names[bucket], Key, Body, ContentType, CacheControl }))
    else await new Upload({ client: this.s3, params: { Bucket: names[bucket], Key, Body, ContentType, CacheControl }, partSize: 16 << 20, queueSize: 3 }).done()
  }
  async stream(bucket: Bucket, Key: string) { return (await this.s3.send(new GetObjectCommand({ Bucket: names[bucket], Key }))).Body as Readable }
  async download(bucket: Bucket, key: string, file: string) { await pipeline(await this.stream(bucket, key), createWriteStream(file)) }
  async size(bucket: Bucket, Key: string): Promise<number | null> {
    try { return (await this.s3.send(new HeadObjectCommand({ Bucket: names[bucket], Key }))).ContentLength ?? 0 } catch (e) { if (isMissing(e)) return null; throw e }
  }
  async copy(from: Bucket, key: string, to: Bucket) { await this.s3.send(new CopyObjectCommand({ Bucket: names[to], Key: key, CopySource: `${names[from]}/${encodeURI(key)}` })) }
  async remove(bucket: Bucket, keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: names[bucket], Delete: { Quiet: true, Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) } }))
      if (r.Errors?.length) throw new Error(`delete failed: ${r.Errors[0]!.Key} ${r.Errors[0]!.Message}`)
    }
  }
  async list(bucket: Bucket, Prefix: string) {
    const keys: string[] = []
    let ContinuationToken: string | undefined
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: names[bucket], Prefix, ContinuationToken }))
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
    return getSignedUrl(this.pub, new PutObjectCommand({ Bucket: names.originals, Key: key, ContentLength: size, ContentType: type }), { expiresIn: 3600, signableHeaders: new Set(['content-type', 'content-length', 'host']) })
  }
  presignPart(key: string, uploadId: string, part: number) {
    return getSignedUrl(this.pub, new UploadPartCommand({ Bucket: names.originals, Key: key, UploadId: uploadId, PartNumber: part }), { expiresIn: 3600 })
  }
  presignGet(key: string, filename: string, bucket: Bucket = 'originals', expiresIn = 300) {
    const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_')
    return getSignedUrl(this.pub, new GetObjectCommand({ Bucket: names[bucket], Key: key, ResponseContentDisposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}` }), { expiresIn })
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
    await this.s3.send(new CompleteMultipartUploadCommand({ Bucket: names.originals, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) } }))
  }
  async abortMultipart(key: string, uploadId: string) {
    try { await this.s3.send(new AbortMultipartUploadCommand({ Bucket: names.originals, Key: key, UploadId: uploadId })) } catch (e) { if (!isMissing(e)) throw e }
  }

  /** Creates buckets, CORS, lifecycle and the public read policy. Safe to run on every start. */
  async ensureBuckets() {
    for (const [id, Bucket] of Object.entries(names)) {
      try { await this.s3.send(new HeadBucketCommand({ Bucket })) } catch { await this.s3.send(new CreateBucketCommand({ Bucket })) }
      await this.s3.send(new PutBucketLifecycleConfigurationCommand({ Bucket, LifecycleConfiguration: { Rules: [{ ID: 'abort-stale-multipart', Status: 'Enabled', Filter: { Prefix: '' }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 3 } }] } }))
      if (id === 'archive') continue
      await this.s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: [new URL(env.APP_URL).origin], AllowedMethods: id === 'media' ? ['GET', 'HEAD'] : ['PUT', 'GET', 'HEAD'], AllowedHeaders: ['*'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 86400 }] } }))
      if (id === 'media') await this.s3.send(new PutBucketPolicyCommand({ Bucket, Policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { AWS: ['*'] }, Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${Bucket}/*`] }] }) }))
    }
    log.info('storage ready')
  }
}
const isMissing = (e: unknown) => { const x = e as { name?: string; $metadata?: { httpStatusCode?: number } }; return x?.$metadata?.httpStatusCode === 404 || x?.name === 'NoSuchKey' || x?.name === 'NoSuchUpload' || x?.name === 'NotFound' }

export const originalKey = (albumId: string, photoId: string) => `a/${albumId}/o/${photoId}`
export const albumPrefix = (albumId: string) => `a/${albumId}/`

/** Removes cached previews from the CDN edge after deletion. No-op without Cloudflare credentials. */
export async function purgeCdn(keys: string[]) {
  if (!env.CLOUDFLARE_ZONE_ID || !env.CLOUDFLARE_API_TOKEN) return
  for (let i = 0; i < keys.length; i += 30) {
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CLOUDFLARE_ZONE_ID}/purge_cache`, {
      method: 'POST', headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ files: keys.slice(i, i + 30).map((k) => `${env.MEDIA_URL}/${k}`) }), signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`cdn purge ${res.status}`)
  }
}
