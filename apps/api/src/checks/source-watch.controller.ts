import { BadRequestException, Body, Controller, Get, Post, UseGuards } from '@nestjs/common'
import type { SourceWatchDto } from '@ad/types'
import { AdminGuard } from '../auth/admin.guard'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { SourceWatchService } from './source-watch.service'

/** Admin tools → Rule sets: what the weekly check of the official sources found (#228). */
@Controller('admin/source-watch')
@UseGuards(AuthenticatedGuard, AdminGuard)
export class AdminSourceWatchController {
  constructor(
    private readonly watch: SourceWatchService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async list(@UserId() userId: string): Promise<SourceWatchDto> {
    await this.callers.loadAdmin(userId)
    return this.watch.list()
  }

  @Post('reviewed')
  async reviewed(@UserId() userId: string, @Body() body: unknown): Promise<SourceWatchDto> {
    const { citation, hash } = (body ?? {}) as { citation?: unknown; hash?: unknown }
    if (typeof citation !== 'string' || typeof hash !== 'string' || !citation || !hash)
      throw new BadRequestException('Say which source and which change were reviewed')
    return this.watch.markReviewed(await this.callers.loadAdmin(userId), citation, hash)
  }
}
