import { Module } from '@nestjs/common'
import { ExpensesModule } from '../expenses/expenses.module'
import { PayrollModule } from '../payroll/payroll.module'
import { AdminExpenseMatchingController } from './admin-expense-matching.controller'
import { AdminHistoryController } from './admin-history.controller'
import { AdminHistoryService } from './admin-history.service'
import { AdminHighlightsController } from './admin-highlights.controller'
import { AdminInboundController } from './admin-inbound.controller'
import { AdminInboundService } from './admin-inbound.service'
import { AdminMatchStatsController } from './admin-match-stats.controller'
import { AdminMatchStatsService } from './admin-match-stats.service'
import { AdminPayrollReadingController } from './admin-payroll-reading.controller'
import { AdminReceiptsAddressesController } from './admin-receipts-addresses.controller'
import { AdminReceiptsAddressesService } from './admin-receipts-addresses.service'
import { AdminSettingsController, SystemValuesController } from './admin-settings.controller'
import { AdminUsersController } from './admin-users.controller'
import { AdminUsersService } from './admin-users.service'

@Module({
  imports: [PayrollModule, ExpensesModule],
  controllers: [
    AdminUsersController,
    AdminInboundController,
    AdminHighlightsController,
    AdminPayrollReadingController,
    AdminExpenseMatchingController,
    AdminMatchStatsController,
    AdminReceiptsAddressesController,
    AdminSettingsController,
    SystemValuesController,
    AdminHistoryController,
  ],
  providers: [
    AdminUsersService,
    AdminInboundService,
    AdminMatchStatsService,
    AdminReceiptsAddressesService,
    AdminHistoryService,
  ],
})
export class AdminModule {}
