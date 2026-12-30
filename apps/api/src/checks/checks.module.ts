import { Global, Module } from '@nestjs/common'
import { ChecksService } from './checks.service'
import { AdminRuleSetsController, RuleSetsController } from './rule-sets.controller'
import { WorkspaceRuleSetsController } from './workspace-rule-sets.controller'
import { WorkspaceRuleSetsService } from './workspace-rule-sets.service'

@Global()
@Module({
  controllers: [RuleSetsController, AdminRuleSetsController, WorkspaceRuleSetsController],
  providers: [ChecksService, WorkspaceRuleSetsService],
  exports: [ChecksService],
})
export class ChecksModule {}
