import { Body, Controller, Delete, HttpCode, Param, Post, UseGuards } from '@nestjs/common'
import type { Album, Guest } from '@prisma/client'
import { partsInput, uploadInit, uploadStatusInput } from '@app/shared'
import { AppError, parse, uuid } from '../core/errors'
import { AlbumParam, GuestGuard, GuestParam, StudioGuard } from '../core/http'
import { RedisService } from '../core/redis'
import { requireName } from '../guest/claim-name'
import { UploadService } from './upload.service'

@Controller('api/studio/albums/:albumId/uploads')
@UseGuards(StudioGuard)
export class StudioUploadsController {
  constructor(private readonly uploads: UploadService) {}
  @Post() @HttpCode(200) init(@AlbumParam() album: Album, @Body() b: unknown) { return this.uploads.init({ album, guest: null }, parse(uploadInit, b).files) }
  @Post('status') @HttpCode(200) status(@AlbumParam() album: Album, @Body() b: unknown) { return this.uploads.statuses({ album, guest: null }, parse(uploadStatusInput, b).ids) }
  @Post(':id/parts') @HttpCode(200) parts(@AlbumParam() album: Album, @Param('id') id: string, @Body() b: unknown) { return this.uploads.parts({ album, guest: null }, uuid(id), parse(partsInput, b).parts) }
  @Post(':id/complete') @HttpCode(200) complete(@AlbumParam() album: Album, @Param('id') id: string) { return this.uploads.complete({ album, guest: null }, uuid(id)) }
  @Delete(':id') cancel(@AlbumParam() album: Album, @Param('id') id: string) { return this.uploads.cancel({ album, guest: null }, uuid(id)) }
}

@Controller('api/g/:token/uploads')
@UseGuards(GuestGuard)
export class GuestUploadsController {
  constructor(private readonly uploads: UploadService, private readonly redis: RedisService) {}
  @Post() @HttpCode(200)
  async init(@AlbumParam() album: Album, @GuestParam() guest: Guest, @Body() b: unknown) {
    if (!album.guestUploads) throw new AppError(403, 'uploads_off')
    // Only a new upload asks for a name; parts and complete of one already started go on.
    requireName(album, guest)
    const { files } = parse(uploadInit, b)
    // Per token only: a venue's guests usually share one public IP.
    await this.redis.limit('upload', [guest.id], 400, 3600, files.length)
    return this.uploads.init({ album, guest }, files)
  }
  @Post('status') @HttpCode(200) status(@AlbumParam() album: Album, @GuestParam() guest: Guest, @Body() b: unknown) { return this.uploads.statuses({ album, guest }, parse(uploadStatusInput, b).ids) }
  @Post(':id/parts') @HttpCode(200) parts(@AlbumParam() album: Album, @GuestParam() guest: Guest, @Param('id') id: string, @Body() b: unknown) { return this.uploads.parts({ album, guest }, uuid(id), parse(partsInput, b).parts) }
  @Post(':id/complete') @HttpCode(200) complete(@AlbumParam() album: Album, @GuestParam() guest: Guest, @Param('id') id: string) { return this.uploads.complete({ album, guest }, uuid(id)) }
  @Delete(':id') cancel(@AlbumParam() album: Album, @GuestParam() guest: Guest, @Param('id') id: string) { return this.uploads.cancel({ album, guest }, uuid(id)) }
}
