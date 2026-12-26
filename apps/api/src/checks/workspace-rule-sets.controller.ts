import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common'
import type { WorkspaceRuleSetsDto, WorkspaceRuleSetsPreview } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { WorkspaceRuleSetsService } from './workspace-rule-sets.service'

/** The rule sets every engagement of a workspace follows (#116), on Configuration Data. */
@Controller('workspaces/:id/rule-sets')
@UseGuards(AuthenticatedGuard)
export class WorkspaceRuleSetsController {
  constructor(
    private readonly ruleSets: WorkspaceRuleSetsService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async list(@UserId() userId: string, @Param('id') id: string): Promise<WorkspaceRuleSetsDto> {
    return this.ruleSets.list(await this.callers.load(userId), id)
  }

  /** The engagements and months a change checks again, before it is saved. */
  @Post('preview')
  async preview(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<WorkspaceRuleSetsPreview> {
    return this.ruleSets.previewOf(await this.callers.load(userId), id, body)
  }

  @Put()
  async save(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<WorkspaceRuleSetsDto> {
    return this.ruleSets.save(await this.callers.load(userId), id, body)
  }
}
