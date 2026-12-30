import { Global, Module } from '@nestjs/common'
import { ChecksService } from './checks.service'
import { AdminRuleSetsController, RuleSetsController } from './rule-sets.controller'
import { AdminSourceWatchController } from './source-watch.controller'
import { SourceWatchService } from './source-watch.service'
import { SourceWatchSweeper } from './source-watch.sweeper'

@Global()
@Module({
  controllers: [RuleSetsController, AdminRuleSetsController, AdminSourceWatchController],
  providers: [ChecksService, SourceWatchService, SourceWatchSweeper],
  exports: [ChecksService],
})
export class ChecksModule {}
