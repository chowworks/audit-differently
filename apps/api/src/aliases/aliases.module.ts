import { Module } from '@nestjs/common'
import { AliasesController } from './aliases.controller'
import { AliasesService } from './aliases.service'
import { SpendingKindsController } from './kinds.controller'
import { SpendingKindsService } from './kinds.service'

@Module({
  controllers: [AliasesController, SpendingKindsController],
  providers: [AliasesService, SpendingKindsService],
  exports: [AliasesService],
})
export class AliasesModule {}
