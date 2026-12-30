import { beforeEach, expect, test, vi } from 'vitest'
import { cleanMetadata, Unprocessable } from './metadata'

const { run, exec, rename } = vi.hoisted(() => ({ run: vi.fn(), exec: vi.fn(), rename: vi.fn() }))
vi.mock('./exec', () => ({ exec }))
vi.mock('node:fs/promises', () => ({ rename }))
vi.mock('node:child_process', () => ({ execFile: Object.assign(() => {}, { [Symbol.for('nodejs.util.promisify.custom')]: run }) }))

const photo = { kind: 'PHOTO', source: 'GUEST' } as const
const video = { kind: 'VIDEO', source: 'GUEST' } as const
const report = (tags = {}) => ({ stdout: JSON.stringify([{ 'File:FileType': 'JPEG', ...tags }]), stderr: '' })
beforeEach(() => { vi.resetAllMocks() })

test('a non-metadata warning can remain after rebuilding the metadata', async () => {
  const warning = report({ 'ExifTool:Warning': 'Unknown JPEG process' })
  run.mockResolvedValue(warning)
  expect((await cleanMetadata('in', photo, false)).changed).toBe(true)
  expect(run.mock.calls.some(([, args]) => args.includes('-all='))).toBe(true)
})

const telemetry = report({ 'File:FileType': 'MOV', 'QuickTime:Track1:GPSLatitude': 50 })
const probe = (audio = true, duration = 2, total = 2) => JSON.stringify({
  streams: [{ codec_type: 'video', duration: 2 }, ...(audio ? [{ codec_type: 'audio', duration }] : [])], format: { duration: total },
})

test('video telemetry requires a second tag cleanup and inspection', async () => {
  run.mockResolvedValueOnce({}).mockResolvedValueOnce(telemetry).mockResolvedValueOnce({}).mockResolvedValueOnce(report())
  exec.mockResolvedValue(probe())
  expect((await cleanMetadata('in', video, false)).changed).toBe(true)
  expect(rename).toHaveBeenCalledOnce()
  expect(run).toHaveBeenCalledTimes(4)
})

test('unreadable metadata requires one stream copy even if the warning persists', async () => {
  run.mockResolvedValue(report({ 'ExifTool:Warning': "Truncated 'abcd' data" }))
  exec.mockResolvedValue(probe())
  await cleanMetadata('in', video, false)
  expect(rename).toHaveBeenCalledOnce()
  expect(exec.mock.calls[1]![1]).toEqual(expect.arrayContaining(['-map_metadata', '-map_metadata:s', '-c', 'copy']))
})

test('a video reference box warning requires stream copy', async () => {
  run.mockResolvedValue(report({ 'ExifTool:Warning': 'Ignored extra values in ContentDescribes box' }))
  exec.mockResolvedValue(probe())
  await cleanMetadata('in', video, false)
  expect(rename).toHaveBeenCalledOnce()
})

test('a failed tag write retries on the copied streams', async () => {
  exec.mockResolvedValue(probe())
  run.mockRejectedValueOnce(new Error('Error: Truncated mdat atom')).mockResolvedValue(report())
  await cleanMetadata('in', video, false)
  expect(rename).toHaveBeenCalledOnce()
  expect(run).toHaveBeenCalledTimes(3)
})

test('picture and sound alone need only a large-file tag write and check', async () => {
  exec.mockResolvedValue(probe())
  run.mockResolvedValue(report())
  await cleanMetadata('in', video, false)
  expect(exec).toHaveBeenCalledOnce()
  expect(run).toHaveBeenCalledTimes(2)
  for (const [, args, options] of run.mock.calls) {
    expect(args).toEqual(expect.arrayContaining(['-api', 'LargeFileSupport=1']))
    expect(options.timeout).toBeGreaterThan(120_000)
  }
})

test.each(['cover', 'chapter', 'unknown', 'attachment'])('video stream copy excludes %s', async (kind) => {
  const input = JSON.parse(probe())
  if (kind === 'chapter') input.chapters = [{ id: 0 }]
  else input.streams.push(kind === 'cover' ? { codec_type: 'video', disposition: { attached_pic: 1 } } : { codec_type: kind })
  exec.mockResolvedValueOnce(JSON.stringify(input)).mockResolvedValueOnce('').mockResolvedValueOnce(probe())
  run.mockResolvedValue(report())
  await cleanMetadata('in', video, false)
  expect(rename).toHaveBeenCalledOnce()
  expect(run).toHaveBeenCalledTimes(2)
})

test('a failed stream copy prevents replacement', async () => {
  run.mockResolvedValue(report({ 'ExifTool:Warning': 'Error reading metadata' }))
  exec.mockResolvedValueOnce(probe()).mockRejectedValueOnce(new Error('ffmpeg exited with 1: Invalid data'))
  await expect(cleanMetadata('in', video, false)).rejects.toBeInstanceOf(Unprocessable)
  expect(rename).not.toHaveBeenCalled()
})

test('coordinates remaining after stream copy prevent publication', async () => {
  run.mockResolvedValue(telemetry)
  exec.mockResolvedValue(probe())
  await expect(cleanMetadata('in', video, false)).rejects.toBeInstanceOf(Unprocessable)
  expect(run).toHaveBeenCalledTimes(4)
})

test.each([probe(false), probe(true, 1), probe(true, 2, 1)])('a changed track count or duration prevents replacement: %s', async (after) => {
  run.mockResolvedValue(telemetry)
  exec.mockResolvedValueOnce(probe()).mockResolvedValueOnce('').mockResolvedValueOnce(after)
  await expect(cleanMetadata('in', video, false)).rejects.toBeInstanceOf(Unprocessable)
  expect(rename).not.toHaveBeenCalled()
})

test.each(['https%3A%2F%2Fmaps.app.goo.gl%2Fabc', 'north 50%C2%B0', 'lat 50,45 / east 30,52', 'Point +5027+03031/', 'https://maps.example/?q=-50.45%2C30.52', 'https://maps.example/?ll=50.45,30.52', 'https://maps.example/?lat=50.45&lng=30.52', 'https://maps.google.com/data=!3d50.4500!4d30.5200', 'https://www.openstreetmap.org/#map=14/50.4500/30.5200', '50.4500° N, 30.5200° E', '50°27.00′ 30°31.20′'])('coordinates in a photographer place field: %s', async (value) => {
  run.mockResolvedValueOnce(report({ 'XMP:XMP-iptcCore:Location': value })).mockResolvedValueOnce({}).mockResolvedValueOnce(report())
  expect((await cleanMetadata('in', { kind: 'PHOTO', source: 'PHOTOGRAPHER' }, false)).changed).toBe(true)
  expect(run.mock.calls[1]![1]).toContain('-XMP-iptcCore:Location=')
})

test.each(['District 12, 34 Main Street', 'Studio 50 30 West', 'Kyiv', 'Hall 3', 'Khreshchatyk St 12'])('ordinary place name stays: %s', async (value) => {
  run.mockResolvedValue(report({ 'XMP:XMP-iptcCore:Location': value }))
  expect((await cleanMetadata('in', { kind: 'PHOTO', source: 'PHOTOGRAPHER' }, false)).changed).toBe(false)
})

test('a guest original with only camera facts needs no write', async () => {
  run.mockResolvedValue(report({ 'EXIF:IFD0:Make': 'Canon', 'EXIF:ExifIFD:ISO': 400, 'EXIF:ExifIFD:ExposureTime': '1/125' }))
  expect((await cleanMetadata('in', photo, true)).changed).toBe(false)
  expect(run).toHaveBeenCalledTimes(1)
})

test('a guest HEIC with additional metadata needs a verified rebuild', async () => {
  const tagged = report({ 'File:FileType': 'HEIC', 'QuickTime:Meta:Location': 'Town' })
  run.mockResolvedValue(tagged)
  await expect(cleanMetadata('in', photo, true)).rejects.toBeInstanceOf(Unprocessable)
})

test.each(['File:JPEG-SOF0:UnknownProcess', 'PNG:PNG-cHRM:NewColourField', 'RIFF:WebP:NewFrameField', 'QuickTime:MOV-Meta:NewCodecField', 'Photoshop:JPEG-APP13:NewRenderingField'])('technical field survives a verified rebuild: %s', async (key) => {
  const technical = { [key]: 1 }
  run.mockResolvedValueOnce(report({ ...technical, 'EXIF:GPS:GPSLatitude': 50 })).mockResolvedValueOnce({}).mockResolvedValueOnce(report(technical))
  expect((await cleanMetadata('in', photo, false)).changed).toBe(true)
})

test('camera regions, ISO latitude and audio channels are not locations', async () => {
  run.mockResolvedValue(report({
    'MakerNotes:KodakIFD:OmenROICoordinates': '10 20',
    'EXIF:ExifIFD:ISOSpeedLatitudeyyy': 100, 'XMP:XMP-exifEX:ISOSpeedLatitudezzz': 800,
    'QuickTime:Track1:Channel1Coordinates': '1 0 0', 'MISB:ImageCoordinateSystem': 'WGS84',
    'DICOM:ReferenceCoordinates': '10 20',
  }))
  expect((await cleanMetadata('in', { kind: 'PHOTO', source: 'PHOTOGRAPHER' }, false)).changed).toBe(false)
})

test.each(['ICC_Profile:ICC-clrt', 'File', 'JFIF', 'APP14:Adobe', 'PNG:PNG-cHRM', 'RIFF:WebP', 'Composite'])('image structure in %s is not location metadata', async (group) => {
  run.mockResolvedValue(report({ [group + ':Colorant1Coordinates']: '1 2 3' }))
  for (const source of ['GUEST', 'PHOTOGRAPHER'] as const) {
    expect((await cleanMetadata('in', { ...photo, source }, false)).changed).toBe(false)
  }
})
