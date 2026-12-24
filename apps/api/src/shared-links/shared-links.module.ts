import { Module } from '@nestjs/common'
import { DocumentsModule } from '../documents/documents.module'
import { EngagementsModule } from '../engagements/engagements.module'
import { PayrollModule } from '../payroll/payroll.module'
import { ReportsModule } from '../reports/reports.module'
import { SharedController } from './shared.controller'
import { SharedLinkMail } from './shared-link-mail'
import { SharedLinksController } from './shared-links.controller'
import { SharedLinksService } from './shared-links.service'
import { SharedViewService } from './shared-view.service'

/** Shared links: chosen transactions of a final report (#236) or whole months with the funder's form (#237), for one named person with no account. */
@Module({
  imports: [DocumentsModule, EngagementsModule, PayrollModule, ReportsModule],
  controllers: [SharedLinksController, SharedController],
  providers: [SharedLinksService, SharedViewService, SharedLinkMail],
})
export class SharedLinksModule {}
