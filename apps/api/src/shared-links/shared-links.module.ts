import { Module } from '@nestjs/common'
import { DocumentsModule } from '../documents/documents.module'
import { EngagementsModule } from '../engagements/engagements.module'
import { PayrollModule } from '../payroll/payroll.module'
import { ReportsModule } from '../reports/reports.module'
import { MonitorController } from './monitor.controller'
import { MonitorService } from './monitor.service'
import { SharedController } from './shared.controller'
import { SharedLinkMail } from './shared-link-mail'
import { SharedLinksController } from './shared-links.controller'
import { SharedLinksService } from './shared-links.service'
import { SharedRecords } from './shared-records.service'
import { SharedViewService } from './shared-view.service'

/** Shared links: chosen transactions of a final report (#236) or whole months with the funder's form (#237), for one named person with no account; and the funder's monitor, who has one and reads the same page (#237). */
@Module({
  imports: [DocumentsModule, EngagementsModule, PayrollModule, ReportsModule],
  controllers: [SharedLinksController, SharedController, MonitorController],
  providers: [SharedLinksService, SharedViewService, SharedRecords, SharedLinkMail, MonitorService],
})
export class SharedLinksModule {}
