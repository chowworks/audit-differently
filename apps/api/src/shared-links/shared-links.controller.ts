import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common'
import type { SharedLinkCreated, SharedLinkDto } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { SystemSettingsService } from '../core/system-settings.service'
import {
  dayOfUntil,
  parseExtendBody,
  parseFunderLinkBody,
  parseSharedLinkBody,
} from './shared-link-body'
import { SharedLinksService } from './shared-links.service'

/** Shared links (#236), the owners' side: make, list, extend, resend and turn off. */
@Controller()
@UseGuards(AuthenticatedGuard)
export class SharedLinksController {
  constructor(
    private readonly links: SharedLinksService,
    private readonly callers: CallerService,
    private readonly settings: SystemSettingsService
  ) {}

  @Post('engagements/:id/shared-links')
  async create(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<SharedLinkCreated> {
    const input = parseSharedLinkBody(body, Date.now(), await this.settings.values())
    return this.links.create(await this.callers.load(userId), id, input)
  }

  /** A funder link (#237): whole months, with the funder's form of each. */
  @Post('engagements/:id/funder-links')
  async createForFunder(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<SharedLinkCreated> {
    const input = parseFunderLinkBody(body, Date.now(), await this.settings.values())
    return this.links.createForFunder(await this.callers.load(userId), id, input)
  }

  @Get('engagements/:id/shared-links')
  async list(@UserId() userId: string, @Param('id') id: string): Promise<SharedLinkDto[]> {
    return this.links.list(await this.callers.load(userId), id)
  }

  @Post('shared-links/:id/extend')
  async extend(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<SharedLinkDto> {
    const until = parseExtendBody(body, Date.now(), await this.settings.values())
    return this.links.extend(await this.callers.load(userId), id, until, dayOfUntil(body))
  }

  @Post('shared-links/:id/resend')
  async resend(
    @UserId() userId: string,
    @Param('id') id: string
  ): Promise<{ link: SharedLinkDto; emailed: boolean }> {
    return this.links.resend(await this.callers.load(userId), id)
  }

  @Post('shared-links/:id/turn-off')
  async turnOff(@UserId() userId: string, @Param('id') id: string): Promise<SharedLinkDto> {
    return this.links.turnOff(await this.callers.load(userId), id)
  }
}
