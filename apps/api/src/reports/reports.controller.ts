import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import type { FinalReport, ReportDetail } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { AuditPackageService, packageListing } from '../engagements/audit-package.service'
import { MonthBundleService } from './month-bundle.service'
import {
  parseAttachBody,
  parseClosingBody,
  parseCommentBody,
  parseExpenseBody,
  parseDecisionBody,
  parseReasonBody,
  parseWexBody,
} from './report-body'
import { ReportsService } from './reports.service'

@Controller()
@UseGuards(AuthenticatedGuard)
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly bundles: MonthBundleService,
    private readonly callers: CallerService,
    private readonly audit: AuditPackageService
  ) {}

  /** The engagement's final report (#187): its submitted months and the records they cite, for every member to read. */
  @Get('engagements/:id/final-report')
  async finalReport(@UserId() userId: string, @Param('id') id: string): Promise<FinalReport> {
    const caller = await this.callers.load(userId)
    const report = await this.reports.finalReport(caller, id)
    // What "Download all artifacts" holds, from the package's own plan (#214): the same paths and records the zip has.
    // The report's read line covers it; the plan writes none.
    const plan = await this.audit.plan(caller, id, { final: true, listOnly: true })
    return { ...report, package: packageListing(plan) }
  }

  @Get('reports/:id')
  async get(
    @UserId() userId: string,
    @Param('id') id: string,
    @Query('again') again?: string
  ): Promise<ReportDetail> {
    return this.reports.get(await this.callers.load(userId), id, again === '1')
  }

  /**
   * The month's bundle: the signed report, the ledger summary and the supporting records in one zip, for any member
   * of the workspace (no link to share). Personal records never go in. Logged once per download. Each one is built
   * in memory, so a client gets three a minute.
   */
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Get('reports/:id/bundle')
  async bundle(
    @UserId() userId: string,
    @Param('id') id: string,
    @Res() res: Response
  ): Promise<void> {
    const caller = await this.callers.load(userId)
    const bundle = await this.bundles.make(caller, id)
    await this.bundles.logDownload(caller, bundle)
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${bundle.name.replace(/[^\x20-\x7e]|["\\]/g, '')}"`
    )
    res.setHeader('Cache-Control', 'no-store')
    try {
      await pipeline(Readable.from(this.bundles.stream(bundle)), res)
    } catch (e) {
      // Nothing was sent yet: answer with the error. Part way: cut the response so the download fails.
      if (!res.headersSent) throw e
      res.destroy()
    }
  }

  @Post('reports/:id/expenses')
  async addExpense(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const input = parseExpenseBody(body)
    return this.reports.addExpense(await this.callers.load(userId), id, input)
  }

  @Patch('expenses/:id')
  async updateExpense(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const input = parseExpenseBody(body)
    return this.reports.updateExpense(await this.callers.load(userId), id, input)
  }

  @Delete('expenses/:id')
  async deleteExpense(@UserId() userId: string, @Param('id') id: string): Promise<ReportDetail> {
    return this.reports.deleteExpense(await this.callers.load(userId), id)
  }

  @Post('expenses/:id/documents')
  async attach(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const { documentId, purpose } = parseAttachBody(body)
    return this.reports.attachToExpense(await this.callers.load(userId), id, purpose, documentId)
  }

  @Delete('expenses/:id/documents/:documentId')
  async detach(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('documentId') documentId: string
  ): Promise<ReportDetail> {
    return this.reports.detachFromExpense(await this.callers.load(userId), id, documentId)
  }

  @Post('reports/:id/wex')
  async addWex(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const input = parseWexBody(body)
    return this.reports.addWexPayment(await this.callers.load(userId), id, input)
  }

  @Patch('wex/:id')
  async updateWex(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const input = parseWexBody(body)
    return this.reports.updateWexPayment(await this.callers.load(userId), id, input)
  }

  @Delete('wex/:id')
  async deleteWex(@UserId() userId: string, @Param('id') id: string): Promise<ReportDetail> {
    return this.reports.deleteWexPayment(await this.callers.load(userId), id)
  }

  @Post('wex/:id/documents')
  async attachWex(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const { documentId, purpose } = parseAttachBody(body)
    return this.reports.attachToWex(await this.callers.load(userId), id, purpose, documentId)
  }

  /**
   * Runs the month's checks again as the rules now stand: a change to the rules shows without a change to the month.
   * The cost rule check's Check again (#116) uses it too, so a client gets ten a minute.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reports/:id/recheck')
  async recheck(@UserId() userId: string, @Param('id') id: string): Promise<ReportDetail> {
    return this.reports.recheck(await this.callers.load(userId), id)
  }

  /** Keep it or Exclude it on a cost rule check, with its reason (#116). Fix the data saves nothing. */
  @Post('reports/:id/checks/:checkId/decision')
  async decideCheck(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('checkId') checkId: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    return this.reports.decideCheck(
      await this.callers.load(userId),
      id,
      checkId,
      parseDecisionBody(body)
    )
  }

  @Post('reports/:id/submit')
  async submit(@UserId() userId: string, @Param('id') id: string): Promise<ReportDetail> {
    return this.reports.submit(await this.callers.load(userId), id)
  }

  @Post('reports/:id/closing')
  async approveClosing(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const input = parseClosingBody(body)
    return this.reports.approveClosing(await this.callers.load(userId), id, input)
  }

  @Post('reports/:id/send-back')
  async sendBack(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const reason = parseReasonBody(body)
    return this.reports.sendBack(await this.callers.load(userId), id, reason)
  }

  @Post('reports/:id/request-edits')
  async requestEdits(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const comment = parseCommentBody(body)
    return this.reports.requestEdits(await this.callers.load(userId), id, comment)
  }

  /** A month with nothing in it: there is nothing to submit, so an owner deletes it. */
  @Delete('reports/:id')
  async deleteEmptyMonth(
    @UserId() userId: string,
    @Param('id') id: string
  ): Promise<{ engagementId: string }> {
    return this.reports.deleteEmptyMonth(await this.callers.load(userId), id)
  }

  @Post('reports/:id/reopen')
  async reopen(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportDetail> {
    const reason = parseReasonBody(body)
    return this.reports.reopen(await this.callers.load(userId), id, reason)
  }
}
