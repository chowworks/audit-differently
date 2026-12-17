import { Body, Controller, Delete, Get, Param, Post, Query, Res, UseGuards } from '@nestjs/common'
import type { Response } from 'express'
import type { AwardListSettings, SavedAwardView } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { PortfolioService } from './portfolio.service'

/** The award list (#89): a person's own saved views, and the Excel export. */
@Controller()
@UseGuards(AuthenticatedGuard)
export class PortfolioController {
  constructor(
    private readonly portfolio: PortfolioService,
    private readonly callers: CallerService
  ) {}

  @Get('award-views')
  async views(@UserId() userId: string): Promise<SavedAwardView[]> {
    return this.portfolio.views(await this.callers.load(userId))
  }

  @Post('award-views')
  async save(@UserId() userId: string, @Body() body: unknown): Promise<SavedAwardView> {
    const b = (body ?? {}) as { name?: unknown; settings?: unknown }
    return this.portfolio.saveView(
      await this.callers.load(userId),
      typeof b.name === 'string' ? b.name : '',
      (b.settings ?? {}) as AwardListSettings
    )
  }

  @Delete('award-views/:id')
  async remove(@UserId() userId: string, @Param('id') id: string): Promise<void> {
    await this.portfolio.removeView(await this.callers.load(userId), id)
  }

  /** The awards shown, in their order (`ids`, comma separated), as an Excel file. */
  @Get('award-list/export')
  async export(
    @UserId() userId: string,
    @Query('ids') ids: string | undefined,
    @Query('today') today: string | undefined,
    @Query('missing') missing: string | undefined,
    @Res() res: Response
  ): Promise<void> {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(today ?? '')
      ? today!
      : new Date().toISOString().slice(0, 10)
    const file = await this.portfolio.export(
      await this.callers.load(userId),
      (ids ?? '').split(',').filter(Boolean),
      day,
      missing === undefined ? undefined : missing.split(',').map(Number)
    )
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    res.setHeader('Content-Disposition', `attachment; filename="Awards ${day}.xlsx"`)
    res.setHeader('Cache-Control', 'no-store')
    res.send(file)
  }
}
