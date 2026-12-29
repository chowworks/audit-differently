import { Controller, Get, UseGuards } from '@nestjs/common'
import type { AdminHistoryEntry } from '@ad/types'
import { AdminGuard } from '../auth/admin.guard'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { AdminHistoryService } from './admin-history.service'

/** Admin tools → Admin change history: every change a platform admin made, newest first. */
@Controller('admin/history')
@UseGuards(AuthenticatedGuard, AdminGuard)
export class AdminHistoryController {
  constructor(
    private readonly history: AdminHistoryService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async list(@UserId() userId: string): Promise<AdminHistoryEntry[]> {
    await this.callers.loadAdmin(userId)
    return this.history.list()
  }
}
