import { Global, Module } from '@nestjs/common'
import { ChecksService } from './checks.service'
import { AdminRuleSetsController, RuleSetsController } from './rule-sets.controller'

@Global()
@Module({
  controllers: [RuleSetsController, AdminRuleSetsController],
  providers: [ChecksService],
  exports: [ChecksService],
})
export class ChecksModule {}
