import { Global, Module } from '@nestjs/common'
import { ChecksService } from './checks.service'
import { AdminRuleSetsController, RuleSetsController } from './rule-sets.controller'
import { AdminSourceWatchController } from './source-watch.controller'
import { SourceWatchService } from './source-watch.service'
import { SourceWatchSweeper } from './source-watch.sweeper'
import { WorkspaceRuleSetsController } from './workspace-rule-sets.controller'
import { WorkspaceRuleSetsService } from './workspace-rule-sets.service'

@Global()
@Module({
  controllers: [
    RuleSetsController,
    AdminRuleSetsController,
    AdminSourceWatchController,
    WorkspaceRuleSetsController,
  ],
  providers: [ChecksService, SourceWatchService, SourceWatchSweeper, WorkspaceRuleSetsService],
  exports: [ChecksService],
})
export class ChecksModule {}
