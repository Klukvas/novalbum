import type { Photo } from '@prisma/client'
import { execFile } from 'node:child_process'
import { rename } from 'node:fs/promises'
import { promisify } from 'node:util'
import { exec } from './exec'

const run = promisify(execFile)
export class Unprocessable extends Error {}

const options = { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }
const facts = new Set(('Orientation DateTimeOriginal CreateDate OffsetTimeOriginal OffsetTimeDigitized SubSecTimeOriginal SubSecTimeDigitized ' +
  'Make Model LensMake LensModel ExposureTime FNumber ISO FocalLength FocalLengthIn35mmFormat Flash ExposureProgram ExposureMode ExposureCompensation ' +
  'MeteringMode WhiteBalance LightSource ShutterSpeedValue ApertureValue MaxApertureValue ExifImageWidth ExifImageHeight ColorSpace Copyright').split(' '))
const restore = ['-ICC_Profile', '-PNG:Gamma', '-PNG:SRGBRendering', '-PNG:PixelsPerUnitX', '-PNG:PixelsPerUnitY', '-PNG:PixelUnits', '-EXIF:Copyright<IPTC:CopyrightNotice', '-EXIF:Copyright<XMP-dc:Rights',
  ...Array.from(facts, (tag) => '-EXIF:' + tag + '<' + (tag.endsWith('Original') ? 'EXIF:' : '') + tag)]
// ExifTool adds mandatory EXIF fields when creating an IFD.
const defaults = /^(XResolution|YResolution|ResolutionUnit|YCbCrPositioning|ExifVersion|ComponentsConfiguration|FlashpixVersion)$/

// HEIF JPEG items are inspected separately from their container.
export const heifPreview = /:MOV-Meta-ItemInformation:(PreviewImage|ThumbnailImage|OtherImage)$/
// PNG text keywords can have the same names as structural fields.
function structure(key: string, name: string) {
  if (/^(ICC_Profile|Composite|APP14:Adobe):/.test(key)) return true
  if (/^(File|JFIF):/.test(key)) return !/^(Unknown|Comment|Thumbnail(Image|TIFF)|PreviewImage|EmbeddedVideo)/i.test(name)
  if (key.startsWith('PNG:')) return !/PNG-(TextualData|InternationalText|CompressedText):/.test(key)
  return key.startsWith('RIFF:') && !key.includes('UserText') && !/^(GPS|Comment|EmbeddedVideo)/i.test(name)
}

const technical = /^(ISOSpeedLatitude(yyy|zzz)|OmenROICoordinates|Channel\d+Coordinates|ImageCoordinateSystem)$/i
function coordinateTag(key: string, name: string) {
  return !key.startsWith('DICOM:') && !technical.test(name) && /GPS|Latitude|Longitude|Coordinates|GeoTag/i.test(name)
}

function allowed(key: string, name: string, rebuilt: boolean) {
  if (heifPreview.test(key)) return true
  if (/^EXIF:(IFD0|ExifIFD):/.test(key)) return facts.has(name) || defaults.test(name)
  if (coordinateTag(key, name) || /Comment|Thumbnail(?:Image|TIFF)|PreviewImage|EmbeddedVideo/i.test(name)) return false
  if (/^(File|QuickTime|Photoshop):/.test(key) && rebuilt &&
    !/Location|Owner|Serial|Author|Artist|Caption|Description|Title|Keywords|IPTC|XMP|MakerNote|Trailer|Embedded|Preview|Thumbnail|OtherImage|UserData|ItemList|:Keys:/.test(key)) return true
  if (key.startsWith('QuickTime:')) return /:MOV-(FileType|Meta-ItemPropertyContainer)(?:-|:)/.test(key) ||
    /^(HandlerType|MediaData(Size|Offset)?|PrimaryItemReference|MetaImageSize|ImageGrid|ImageRotation|ImageMirror|Rotation|AuxiliaryImageType)$/.test(name)
  return key.startsWith('Photoshop:') && key.includes('-ResolutionInfo:')
}

// Latitude and Coordinates also match camera facts. Delete those tags only by their inspected group and name.
const coordinates = ['-GPS:all', '-*GPS*', '-*GeoTag*']
const place = /^(?:(?:LocationShown|LocationCreated)(?:City|CountryCode|CountryName|Identifier|LocationId|LocationName|ProvinceState|Sublocation|WorldRegion)|City|CountryCode|LocationName|Country|Country-PrimaryLocation(?:Name|Code)|State|Province-State|Location|Sub-location|ContentLocation(?:Name|Code)|ShotLocation|LocationInformation|DCTermsLocation|DC(?:Continent|Country|CountryCode|StateProvince|County|Municipality|Locality|VerbatimLocality|HigherGeography|Island|IslandGroup|WaterBody))(?:-[a-z]{2,3}(?:-\w+)*)?$/i
function hasCoordinates(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasCoordinates)
  const text = String(value).replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return /:\/\/|\bwww\.|\bgeo:|°|[+-]\d{2}(?:\d{2}){0,2}(?:[.,]\d+)?[+-]\d{3}/i.test(text) ||
    (text.match(/\d+[.,]\d+/g)?.length ?? 0) >= 2
}

// ExifTool numbers duplicate names across namespaces. Match the source group too.
function guestCapture(entries: [string, unknown][]) {
  const get = (group: string, tag: string) => String(entries.find(([key]) => key.startsWith(group + ':') && key.endsWith(':' + tag))?.[1] ?? '')
  let date = get('EXIF:ExifIFD', 'DateTimeOriginal')
  let offset = date && get('EXIF:ExifIFD', 'OffsetTimeOriginal'), fraction = date && get('EXIF:ExifIFD', 'SubSecTimeOriginal')
  const fields: string[] = []
  const instant = (stamp: string, zone: string) => Date.parse(stamp.slice(0, 10).replaceAll(':', '-') + 'T' + stamp.slice(11) + zone)
  for (const value of [get('XMP:XMP-exif', 'DateTimeOriginal'), get('XMP:XMP-photoshop', 'DateCreated'), get('IPTC', 'DateCreated') + ' ' + get('IPTC', 'TimeCreated')]) {
    const match = /^(\d{4}:\d\d:\d\d \d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)?$/.exec(value)
    if (!match) continue
    const [, stamp, digits = '', zone = ''] = match
    // With an unknown zone only the camera wall clocks can be compared.
    if (date && (offset && zone ? instant(date, offset) !== instant(stamp!, zone) : date !== stamp)) continue
    if (fraction && digits && fraction.replace(/0+$/, '') !== digits.replace(/0+$/, '')) continue
    if (!date) fields.push('-EXIF:DateTimeOriginal=' + stamp)
    if (!offset && zone) fields.push('-EXIF:OffsetTimeOriginal=' + (zone === 'Z' ? '+00:00' : zone))
    if (!fraction && digits) fields.push('-EXIF:SubSecTimeOriginal=' + digits)
    date ||= stamp!
    offset ||= zone
    fraction ||= digits
  }
  return { date: date && date + (fraction ? '.' + fraction : ''), fields }
}

const videoOptions = { ...options, timeout: 600_000 }
const largeFile = ['-api', 'LargeFileSupport=1']

async function inspect(file: string, guest: boolean, video = false, rebuilt = false) {
  // One occurrence per video tag suffices, even for high-frequency telemetry.
  const groups = video ? [...largeFile, '-G0:1'] : ['-a', guest ? '-G0:1:4:5' : '-G:0:1:4:5']
  const { stdout, stderr } = await run('exiftool', ['-j', ...groups, '-ee', ...(guest ? ['-u', '-all', '-XMP', '-IPTC', '-MakerNotes'] : []), '-x', 'System:all', file], video ? videoOptions : options)
  const [report] = JSON.parse(stdout) as Record<string, unknown>[]
  if (!report || !Object.keys(report).some((key) => key.startsWith('File:') && key.endsWith(':FileType') && report[key])) throw new Unprocessable('broken_file')
  const entries = Object.entries(report), remove = new Set<string>()
  let unreadable = !!stderr.trim()
  for (const [key, value] of entries) {
    const parts = key.split(':'), name = parts.pop()!
    if (name === 'Warning') {
      const w = String(value)
      if (video) { unreadable = true; continue }
      if (guest && /MakerNotes?/i.test(w)) remove.add('-all')
      if (!/^\[minor\] Improper EXIF header$|MakerNotes?|entries out of order|tags out of sequence|trailing (?:garbage|data)/i.test(w) &&
        (!rebuilt || /EXIF|IFD|XMP|IPTC|GPS|metadata/i.test(w))) unreadable = true
    }
    if (name === 'Error') unreadable = true
    if (key === 'SourceFile' || key.startsWith('ExifTool:') || structure(key, name)) continue
    if (guest) {
      if (!allowed(key, name, rebuilt)) remove.add('-all')
      continue
    }
    const group = parts[1] && !parts[1].startsWith('Copy') ? parts[1] : parts[0]
    const location = place.test(name)
    if (group === 'GPS' || coordinateTag(key, name) || (location && (video || hasCoordinates(value)))) {
      // Removing an unqualified LangAlt field also deletes every translation.
      const tag = '-' + group + ':' + name + (group === 'XMP-iptcExt' && name.endsWith('LocationName') ? '-x-default' : '')
      if (!video && location && Array.isArray(value)) {
        for (const item of value.filter(hasCoordinates)) remove.add(tag + '-=' + item)
      } else remove.add(parts[0] === 'MakerNotes' ? '-MakerNotes:all' : group === 'Keys' || group === 'ItemList' ? '-' + group + ':all' : tag)
    }
  }
  const date = (name: string) => entries.find(([key]) => key.startsWith('EXIF:ExifIFD:') && key.endsWith(':' + name))?.[1] ?? entries.find(([key]) => key.endsWith(':' + name))?.[1]
  const capture = guest ? guestCapture(entries) : undefined
  return { fields: capture?.fields, date: (capture?.date || date('DateTimeOriginal')) ?? date('CreateDate'), remove, clean: !unreadable && !remove.size, unreadable }
}

function fileError(e: unknown) {
  const err = e as { code?: number; stderr?: string; stdout?: string }
  return e instanceof Unprocessable || err.code === 1 && /Error: |"ExifTool:Error"/.test((err.stderr ?? '') + (err.stdout ?? ''))
}

export async function metadataClean(file: string, guest = false, rebuilt = false) {
  try { return (await inspect(file, guest, false, rebuilt)).clean } catch (e) {
    if (!fileError(e)) throw e
    return false
  }
}

async function videoTracks(file: string) {
  const json = await exec('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration:stream_disposition=attached_pic:chapter=id:format=duration:format_tags=major_brand,creation_time', '-of', 'json', file], 30_000)
  const { streams, chapters, format } = JSON.parse(json) as { streams: { codec_type: string; duration?: string; disposition?: { attached_pic?: number } }[]; chapters?: unknown[]; format: { duration: string; tags?: { major_brand?: string; creation_time?: string } } }
  const tracks = streams.filter((s) => (s.codec_type === 'video' && !s.disposition?.attached_pic) || s.codec_type === 'audio')
  if (!tracks.some((s) => s.codec_type === 'video') || !Number.isFinite(Number(format.duration))) throw new Unprocessable('broken_file')
  return { extra: tracks.length !== streams.length || !!chapters?.length, created: format.tags?.creation_time, mov: format.tags?.major_brand?.trim() === 'qt', duration: Number(format.duration), tracks }
}

async function copyVideo(file: string, before: Awaited<ReturnType<typeof videoTracks>>) {
  const out = file + (before.mov ? '.mov' : '.mp4')
  const date = before.created ? ['-metadata', 'creation_time=' + before.created] : []
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-map', '0:V', '-map', '0:a?', '-map_chapters', '-1', '-map_metadata', '-1', '-map_metadata:s', '-1', '-c', 'copy', ...date, '-write_tmcd', '0', '-movflags', '+faststart', out], videoOptions.timeout)
  const after = await videoTracks(out)
  // Container timescales can round the last sample to a millisecond.
  const durations = (info: typeof before, type: string) => info.tracks.filter((s) => s.codec_type === type).map((s) => Number(s.duration ?? info.duration))
  for (const type of ['video', 'audio']) {
    const a = durations(before, type), b = durations(after, type)
    if (a.length !== b.length || a.some((d, i) => !(Math.abs(d - b[i]!) <= 0.001))) throw new Unprocessable('broken_file')
  }
  if (after.extra || Math.abs(before.duration - after.duration) > 0.001) throw new Unprocessable('broken_file')
  // Release the worker's input before ExifTool creates its temporary copy.
  await rename(out, file)
}

export async function cleanMetadata(file: string, photo: Pick<Photo, 'source' | 'kind'>, keepGps: boolean) {
  const guest = photo.source === 'GUEST', clean = guest || !keepGps
  const write = (...args: string[]) => run('exiftool', ['-overwrite_original', ...args, file], options)
  if (photo.kind === 'VIDEO') {
    if (!clean) return { date: undefined, changed: false }
    const before = await videoTracks(file)
    const scrub = async () => {
      const { stderr } = await run('exiftool', [...largeFile, '-overwrite_original', '-m', '-gps:all=', '-xmp:all=', '-Keys:all=', '-UserData:all=', '-ItemList:all=', file], videoOptions)
      const result = await inspect(file, false, true)
      return { clean: result.clean && !stderr?.trim(), coordinates: result.remove.size }
    }
    // Opaque tracks may carry location even when no tag identifies it.
    if (before.extra || !(await scrub().catch(() => undefined))?.clean) {
      try { await copyVideo(file, before) } catch { throw new Unprocessable('broken_file') }
      // A persistent warning alone is harmless after copying only picture and sound.
      if ((await scrub()).coordinates) throw new Unprocessable('broken_file')
    }
    return { date: undefined, changed: true }
  }
  let date: unknown
  const copy = guest ? [...restore] : ['-all:all', '-ICC_Profile', '-MakerNotes']
  try {
    const before = await inspect(file, guest)
    date = before.date
    if (!clean || before.clean) return { date, changed: false }
    if (before.fields) copy.push(...before.fields)
    if (!guest) copy.push(...[...coordinates, ...before.remove].map((tag) => '-' + tag.split('-=')[0]))
    if (!guest && !before.unreadable) {
      await write('-m', ...[...coordinates, ...before.remove].map((tag) => tag.includes('-=') ? tag : tag + '='))
      if ((await inspect(file, false)).clean) return { date, changed: true }
    }
  } catch (e) {
    if (!fileError(e)) throw e
    if (!clean) return { date, changed: false }
  }
  try {
    await write('-all=', ...(guest ? ['-trailer:all=', '-MPF:all='] : []), '-tagsFromFile', '@', ...copy)
    const after = await inspect(file, guest, false, true)
    if (!after.clean) throw new Unprocessable('broken_file')
    return { date: date ?? after.date, changed: true }
  } catch (e) {
    if (!fileError(e)) throw e
    throw new Unprocessable('broken_file')
  }
}
