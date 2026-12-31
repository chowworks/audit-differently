import { Controller, Get, NotFoundException, Param, Res, UseGuards } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import type { Response } from 'express'
import type { MonitoredEngagement, SharedReport } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { UserId } from '../core/caller'
import { sendInline } from '../payroll/payroll-match.controller'
import { MonitorService } from './monitor.service'
import { sendZip, target } from './shared.controller'

/**
 * A funder's monitor (#237): their home and the funder page of each engagement a workspace's owner confirmed for them.
 * The only routes that answer a monitor's records; anyone else gets an empty list and 404s. Throttled as the shared
 * link's page is.
 */
@Controller('monitor/engagements')
@UseGuards(AuthenticatedGuard)
export class MonitorController {
  constructor(private readonly monitor: MonitorService) {}

  @Get()
  list(@UserId() userId: string): Promise<MonitoredEngagement[]> {
    return this.monitor.list(userId)
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':id/report')
  report(@UserId() userId: string, @Param('id') id: string): Promise<SharedReport> {
    return this.monitor.report(userId, id)
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':id/documents/:documentId/file')
  async file(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Res() res: Response
  ): Promise<void> {
    sendInline(res, await this.monitor.file(userId, id, documentId))
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':id/proof/:target/:itemId/:documentId')
  async proof(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('target') t: string,
    @Param('itemId') itemId: string,
    @Param('documentId') documentId: string,
    @Res() res: Response
  ): Promise<void> {
    const kind = target(t)
    if (!kind) throw new NotFoundException()
    sendInline(res, await this.monitor.proof(userId, id, kind, itemId, documentId))
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Get(':id/export')
  async export(
    @UserId() userId: string,
    @Param('id') id: string,
    @Res() res: Response
  ): Promise<void> {
    await sendZip(res, await this.monitor.export(userId, id))
  }
}
