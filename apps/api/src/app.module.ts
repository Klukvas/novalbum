import { Module } from '@nestjs/common'
import { BillingController } from './billing/billing.controller'
import { BillingService } from './billing/billing.service'
import { CreemProvider } from './billing/creem'
import { FakeProvider } from './billing/fake'
import { PaymentProvider } from './billing/provider'
import { CoreModule } from './core/core.module'
import { env } from './core/env'
import { FacesController } from './faces/faces.controller'
import { FacesService } from './faces/faces.service'
import { GuestController } from './guest/guest.controller'
import { PublicController } from './guest/public.controller'
import { WishesController } from './guest/wishes.controller'
import { HealthController } from './health.controller'
import { CronTasks } from './jobs/cron'
import { ImageProcessor } from './jobs/images'
import { ImportProcessor } from './jobs/import'
import { MailProcessor } from './jobs/mail'
import { VideoProcessor } from './jobs/video'
import { VoiceProcessor } from './jobs/voice'
import { ExportsController, ExportService } from './media/exports'
import { ImportsController } from './media/imports.controller'
import { UploadService } from './media/upload.service'
import { GuestUploadsController, StudioUploadsController } from './media/uploads.controller'
import { Notifier } from './notify/notifier'
import { AlbumService } from './studio/album.service'
import { AlbumsController } from './studio/albums.controller'
import { AuthController } from './studio/auth.controller'
import { BrandController } from './studio/brand.controller'
import { AppKeyGuard, LightroomController, LightroomKeysController } from './studio/lightroom.controller'
import { ModerationController } from './studio/moderation.controller'
import { ModerationService } from './studio/moderation.service'
import { ProfileController, PublicProfileController } from './studio/profile.controller'
import { ProfileService } from './studio/profile.service'

const services = [Notifier, AppKeyGuard, ProfileService, AlbumService, ModerationService, FacesService, UploadService, ExportService, BillingService, { provide: PaymentProvider, useClass: env.BILLING_DRIVER === 'creem' ? CreemProvider : FakeProvider }]
@Module({
  imports: [CoreModule],
  controllers: [HealthController, LightroomKeysController, LightroomController, AuthController, AlbumsController, ModerationController, BrandController, ProfileController, PublicProfileController, StudioUploadsController, GuestUploadsController, ExportsController, FacesController, GuestController, WishesController, ImportsController, PublicController, BillingController],
  providers: services,
})
export class ApiModule {}
@Module({ imports: [CoreModule], providers: [...services, ImageProcessor, VideoProcessor, VoiceProcessor, ImportProcessor, MailProcessor, CronTasks] })
export class WorkerModule {}
