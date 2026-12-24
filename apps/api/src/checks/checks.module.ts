import { Global, Module } from '@nestjs/common'
import { ChecksService } from './checks.service'
import { RuleSetsController } from './rule-sets.controller'

@Global()
@Module({
  controllers: [RuleSetsController],
  providers: [ChecksService],
  exports: [ChecksService],
})
export class ChecksModule {}
