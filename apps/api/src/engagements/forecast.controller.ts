import { Body, Controller, Delete, Get, Param, Put, Query, UseGuards } from '@nestjs/common'
import type { AwardFunds, ExplanationMonth, ForecastData, ForecastWatch } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { BodyReader } from '../core/body'
import { CallerService, UserId } from '../core/caller'
import { ForecastService } from './forecast.service'

/** Burn rate and forecast (#97): owners and bookkeepers only. */
@Controller()
@UseGuards(AuthenticatedGuard)
export class ForecastController {
  constructor(
    private readonly forecasts: ForecastService,
    private readonly callers: CallerService
  ) {}

  /** The Overview's "Forecasts to watch". */
  @Get('forecasts')
  async watch(@UserId() userId: string): Promise<ForecastWatch[]> {
    return this.forecasts.watch(await this.callers.load(userId))
  }

  /** The burn rate on a workspace's Budgets tab (#90): each of its awards' budget and spending by month. */
  @Get('workspaces/:id/funds')
  async funds(@UserId() userId: string, @Param('id') id: string): Promise<AwardFunds[]> {
    return this.forecasts.funds(await this.callers.load(userId), id)
  }

  /** One engagement's forecast page. */
  @Get('engagements/:id/forecast')
  async get(
    @UserId() userId: string,
    @Param('id') id: string,
    @Query('month') month?: string,
    @Query('again') again?: string
  ): Promise<ForecastData> {
    // ?month=<report id>: the month the Why boxes explain (the month page's Explain button, #115).
    return this.forecasts.get(
      await this.callers.load(userId),
      id,
      typeof month === 'string' ? month : undefined,
      again === '1'
    )
  }

  /** Writes, edits or confirms one budget line's explanation for the closed month the page showed (#115). */
  @Put('engagements/:id/explanations/:lineId')
  async explain(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown
  ): Promise<ExplanationMonth> {
    const b = new BodyReader(body)
    const reportId = b.string('reportId')
    const text = b.string('text')
    b.done()
    return this.forecasts.saveExplanation(
      await this.callers.load(userId),
      id,
      lineId,
      reportId,
      text
    )
  }

  /** Sets one budget line's spend plan (#233): `months`, each month of the award to what it expects spent. */
  @Put('engagements/:id/spend-plans/:lineId')
  async savePlan(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown
  ): Promise<ForecastData> {
    const b = new BodyReader(body)
    const months = b.any('months')
    const ok =
      typeof months === 'object' &&
      months !== null &&
      !Array.isArray(months) &&
      Object.values(months).every((v) => typeof v === 'number' && Number.isFinite(v))
    if (!ok) b.problem('months', 'months must be an object of month to amount')
    // What the page planned against (#233 review): the approved amount, and when the plan it loaded was saved.
    const total = b.has('total') ? b.any('total') : undefined
    if (total !== undefined && !(typeof total === 'number' && Number.isFinite(total)))
      b.problem('total', 'total must be a number')
    const savedAt = b.has('savedAt') ? b.string('savedAt', { nullable: true }) : undefined
    b.done()
    return this.forecasts.savePlan(
      await this.callers.load(userId),
      id,
      lineId,
      months as Record<string, number>,
      { total: total as number | undefined, savedAt }
    )
  }

  /** Removes one budget line's spend plan (#233): back to an even pace. */
  @Delete('engagements/:id/spend-plans/:lineId')
  async removePlan(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('lineId') lineId: string
  ): Promise<ForecastData> {
    return this.forecasts.removePlan(await this.callers.load(userId), id, lineId)
  }
}
