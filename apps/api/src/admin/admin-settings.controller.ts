import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common'
import type { SystemSettingsDto, SystemValues } from '@ad/types'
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

  /** The page's one Save: every value that changed, saved together or not at all. */
  @Put()
  async set(@UserId() userId: string, @Body() body: unknown): Promise<SystemSettingsDto> {
    const values = parseSettingsBody(body)
    return this.settings.save(await this.callers.loadAdmin(userId), values)
  }
}

/**
 * The values in force, for any signed-in page that shows or checks one (a link's longest day, the longest grace
 * period). The same for every workspace, so it reads no workspace's records and logs nothing.
 */
@Controller('settings')
@UseGuards(AuthenticatedGuard)
export class SystemValuesController {
  constructor(private readonly settings: SystemSettingsService) {}

  @Get()
  values(): Promise<SystemValues> {
    return this.settings.values()
  }
}
