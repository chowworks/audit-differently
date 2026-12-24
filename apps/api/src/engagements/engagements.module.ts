import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { ChecksModule } from '../checks/checks.module'
import { CoreModule } from '../core/core.module'
import { PrismaModule } from '../prisma/prisma.module'
import { StorageModule } from '../storage/storage.module'
import { AuditPackageService } from './audit-package.service'
import {
  BudgetController,
  BudgetModificationController,
  PayrollRollupController,
} from './budget.controller'
import { BudgetService } from './budget.service'
import { BudgetModificationService } from './budget-modification.service'
import { ForecastController } from './forecast.controller'
import { ForecastService } from './forecast.service'
import { PortfolioController } from './portfolio.controller'
import { PortfolioService } from './portfolio.service'
import { PayrollRollupService } from './payroll-rollup.service'
import { EngagementsController } from './engagements.controller'
import { EngagementsService } from './engagements.service'

@Module({
  imports: [PrismaModule, CoreModule, ChecksModule, AuthModule, StorageModule],
  controllers: [
    EngagementsController,
    BudgetController,
    BudgetModificationController,
    PayrollRollupController,
    ForecastController,
    PortfolioController,
  ],
  providers: [
    EngagementsService,
    AuditPackageService,
    BudgetService,
    BudgetModificationService,
    PayrollRollupService,
    ForecastService,
    PortfolioService,
  ],
  exports: [EngagementsService, AuditPackageService, BudgetService, ForecastService],
})
export class EngagementsModule {}
