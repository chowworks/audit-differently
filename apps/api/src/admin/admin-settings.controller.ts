import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common'
import type { SystemSettingsDto } from '@ad/types'
import { AdminGuard } from '../auth/admin.guard'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { SystemSettingsService } from '../core/system-settings.service'
import { parseSettingsBody } from './admin-body'

/** Admin tools → System settings: the numbers that hold for every workspace. */
@Controller('admin/settings')
@UseGuards(AuthenticatedGuard, AdminGuard)
export class AdminSettingsController {
  constructor(
    private readonly settings: SystemSettingsService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async get(@UserId() userId: string): Promise<SystemSettingsDto> {
    await this.callers.loadAdmin(userId)
    return this.settings.get()
  }

  @Put()
  async set(@UserId() userId: string, @Body() body: unknown): Promise<SystemSettingsDto> {
    const value = parseSettingsBody(body)
    return this.settings.setMaxFunders(await this.callers.loadAdmin(userId), value)
  }
}
