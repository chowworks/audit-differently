import { Controller, Get, Param, UseGuards } from '@nestjs/common'
import type { AwardFunds, ForecastData, ForecastWatch } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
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

  /** The Funds and budgets page's charts (#90): every award's budget and its spending by month. */
  @Get('forecasts/funds')
  async funds(@UserId() userId: string): Promise<AwardFunds[]> {
    return this.forecasts.funds(await this.callers.load(userId))
  }

  /** One engagement's forecast page. */
  @Get('engagements/:id/forecast')
  async get(@UserId() userId: string, @Param('id') id: string): Promise<ForecastData> {
    return this.forecasts.get(await this.callers.load(userId), id)
  }
}
