import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import type { ExplanationMonth, ForecastData, ForecastWatch } from '@ad/types'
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

  /** One engagement's forecast page. */
  @Get('engagements/:id/forecast')
  async get(@UserId() userId: string, @Param('id') id: string): Promise<ForecastData> {
    return this.forecasts.get(await this.callers.load(userId), id)
  }

  /** Writes, edits or confirms one budget line's explanation for the latest counted month (#115). */
  @Put('engagements/:id/explanations/:lineId')
  async explain(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown
  ): Promise<ExplanationMonth> {
    const b = new BodyReader(body)
    const text = b.string('text')
    b.done()
    return this.forecasts.saveExplanation(await this.callers.load(userId), id, lineId, text)
  }

  /** Drafts with AI the lines with nothing written yet, when the person pressed the button (#115). */
  @Post('engagements/:id/explanations/draft')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async draft(@UserId() userId: string, @Param('id') id: string): Promise<ExplanationMonth> {
    return this.forecasts.draftExplanations(await this.callers.load(userId), id)
  }
}
