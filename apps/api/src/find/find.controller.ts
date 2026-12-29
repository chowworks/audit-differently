import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import type { FindResult } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { BodyReader } from '../core/body'
import { FindService } from './find.service'

/**
 * Find anything's records (#258). The words go in the body, never the address, so a person's name typed here stays
 * out of every log of addresses. A read, so 200 and no change.
 */
@Controller()
@UseGuards(AuthenticatedGuard)
export class FindController {
  constructor(
    private readonly finder: FindService,
    private readonly callers: CallerService
  ) {}

  @Post('workspaces/:id/find')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async find(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<FindResult> {
    const r = new BodyReader(body)
    const q = r.string('q')
    r.done()
    return this.finder.find(await this.callers.load(userId), id, q)
  }
}
