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
import { HealthController } from './health.controller'
import { CronTasks } from './jobs/cron'
import { ImageProcessor } from './jobs/images'
import { MailProcessor } from './jobs/mail'
import { VideoProcessor } from './jobs/video'
import { ExportsController, ExportService } from './media/exports'
import { UploadService } from './media/upload.service'
import { GuestUploadsController, StudioUploadsController } from './media/uploads.controller'
import { Notifier } from './notify/notifier'
import { AlbumService } from './studio/album.service'
import { AlbumsController } from './studio/albums.controller'
import { AuthController } from './studio/auth.controller'
import { BrandController } from './studio/brand.controller'
import { ModerationController } from './studio/moderation.controller'
import { ModerationService } from './studio/moderation.service'

const services = [Notifier, AlbumService, ModerationService, FacesService, UploadService, ExportService, BillingService, { provide: PaymentProvider, useClass: env.BILLING_DRIVER === 'creem' ? CreemProvider : FakeProvider }]
@Module({
  imports: [CoreModule],
  controllers: [HealthController, AuthController, AlbumsController, ModerationController, BrandController, StudioUploadsController, GuestUploadsController, ExportsController, FacesController, GuestController, PublicController, BillingController],
  providers: services,
})
export class ApiModule {}
@Module({ imports: [CoreModule], providers: [...services, ImageProcessor, VideoProcessor, MailProcessor, CronTasks] })
export class WorkerModule {}
