import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common'
import type { SpendingKindPreview, SpendingKindsDto } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { SpendingKindsService } from './kinds.service'

/** The kind of spending of each QuickBooks name (#116), kept beside the names list on the workspace page. */
@Controller('workspaces/:id/spending-kinds')
@UseGuards(AuthenticatedGuard)
export class SpendingKindsController {
  constructor(
    private readonly kinds: SpendingKindsService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async list(@UserId() userId: string, @Param('id') id: string): Promise<SpendingKindsDto> {
    return this.kinds.list(await this.callers.load(userId), id)
  }

  /** The months a change to a name's kind checks again, before it is saved. */
  @Post('preview')
  async preview(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<SpendingKindPreview> {
    return this.kinds.previewOf(await this.callers.load(userId), id, body)
  }

  @Put()
  async choose(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<SpendingKindsDto> {
    return this.kinds.choose(await this.callers.load(userId), id, body)
  }
}
