import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FilesInterceptor } from '@nestjs/platform-express'
import { Throttle } from '@nestjs/throttler'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import type {
  AuditPackagePartsDto,
  AwardPrefillResult,
  EngagementDetail,
  EngagementRetention,
  EngagementInUse,
  EngagementSummary,
  ParticipantDto,
  ReportSummary,
  SetupFlag,
} from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { BodyReader } from '../core/body'
import { CallerService, UserId } from '../core/caller'
import { AuditPackageService } from './audit-package.service'
import { parseEngagementBody, parseParticipantBody, parseReportBody } from './engagement-body'
import { EngagementsService } from './engagements.service'
import { MAX_PREFILL_BYTES, MAX_PREFILL_FILES } from './read-award'

@Controller('engagements')
@UseGuards(AuthenticatedGuard)
export class EngagementsController {
  constructor(
    private readonly engagements: EngagementsService,
    private readonly audit: AuditPackageService,
    private readonly callers: CallerService
  ) {}

  // `again=1` is the header fetching them after the person's own change, which is not another read.
  @Get()
  async list(
    @UserId() userId: string,
    @Query('again') again?: string
  ): Promise<EngagementSummary[]> {
    return this.engagements.list(await this.callers.load(userId), again === '1')
  }

  @Post()
  async create(@UserId() userId: string, @Body() body: unknown): Promise<EngagementDetail> {
    const input = parseEngagementBody(body, false)
    return this.engagements.create(await this.callers.load(userId), input)
  }

  // #113 — read uploaded award/contract/proposal documents to pre-fill a new engagement. Nothing is stored;
  // the files are read in memory. `ai` is the person's opt-in on the path card (the form sends "true").
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('prefill')
  @UseInterceptors(
    FilesInterceptor('files', MAX_PREFILL_FILES, {
      limits: { fileSize: MAX_PREFILL_BYTES, files: MAX_PREFILL_FILES },
    })
  )
  async prefill(
    @UserId() userId: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Body() body: unknown
  ): Promise<AwardPrefillResult> {
    // #107: check each field's type and answer 400 with every problem, never 500 on a bad type.
    const b = new BodyReader(body)
    const workspaceId = b.string('workspaceId')
    const ai = b.string('ai', { optional: true })
    b.done()
    return this.engagements.prefillFromDocuments(
      await this.callers.load(userId),
      workspaceId,
      files ?? [],
      ai === 'true'
    )
  }

  /** Which engagement of the workspace already uses a contract number, `inUse` null when none (#196): the New engagement page asks. */
  @Get('number-in-use')
  async numberInUse(
    @UserId() userId: string,
    @Query('workspaceId') workspaceId: string | undefined,
    @Query('number') number: string | undefined
  ): Promise<{ inUse: EngagementInUse | null }> {
    if (!workspaceId) throw new BadRequestException('Name the workspace')
    const caller = await this.callers.load(userId)
    return { inUse: await this.engagements.numberInUse(caller, workspaceId, number ?? '') }
  }

  @Get(':id')
  async get(
    @UserId() userId: string,
    @Param('id') id: string,
    @Query('again') again?: string
  ): Promise<EngagementDetail> {
    return this.engagements.get(await this.callers.load(userId), id, again === '1')
  }

  @Patch(':id')
  async update(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<EngagementDetail> {
    const input = parseEngagementBody(body, true)
    return this.engagements.update(await this.callers.load(userId), id, input)
  }

  /** The award's Accountant (#89): an owner names an owner or bookkeeper, or none (`userId: null`); logged. */
  @Patch(':id/accountant')
  async setAccountant(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<EngagementDetail> {
    const value = (body as { userId?: unknown } | null)?.userId
    if (value !== null && (typeof value !== 'string' || !value.trim()))
      throw new BadRequestException('Choose a person, or none')
    return this.engagements.setAccountant(await this.callers.load(userId), id, value)
  }

  /** "Mark as lost (not funded)" on a proposal, or its Undo (#89): `{ lost: true | false }`; logged. */
  @Post(':id/lost')
  async setLost(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<EngagementDetail> {
    const lost = (body as { lost?: unknown } | null)?.lost
    if (typeof lost !== 'boolean') throw new BadRequestException('Say whether it is lost')
    return this.engagements.setLost(await this.callers.load(userId), id, lost)
  }

  /**
   * How long this engagement's documents are kept (#238): `{ own: false }` follows the workspace's setting;
   * `{ own: true, years }` is its own, whole years or null for indefinitely. Owners only; logged.
   */
  @Patch(':id/retention')
  async setRetention(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<EngagementRetention> {
    const b = (body ?? {}) as { own?: unknown; years?: unknown }
    if (typeof b.own !== 'boolean')
      throw new BadRequestException('Say whether it has its own setting')
    if (Object.keys(b).some((k) => k !== 'own' && k !== 'years'))
      throw new BadRequestException('Send only own and years')
    return this.engagements.setRetention(
      await this.callers.load(userId),
      id,
      b.own,
      b.years ?? null
    )
  }

  /** "Mark reviewed" on an engagement an email made (#156): the flags shown (`seen`, as listed) are cleared; logged. */
  @Post(':id/reviewed')
  async reviewed(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<EngagementDetail> {
    const seen = (body as { seen?: unknown } | null)?.seen
    const flag = (f: unknown): f is SetupFlag =>
      !!f &&
      typeof f === 'object' &&
      typeof (f as SetupFlag).text === 'string' &&
      Object.keys(f).every(
        (k) => k === 'text' || (k === 'fileName' && typeof (f as SetupFlag).fileName === 'string')
      )
    if (!Array.isArray(seen) || seen.length > 1000 || !seen.every(flag))
      throw new BadRequestException('seen must be the flags shown')
    // Only the flag's own keys, as the engagement keeps it, so each matches exactly.
    const shown = seen.map((f) => ({
      text: f.text,
      ...(f.fileName !== undefined && { fileName: f.fileName }),
    }))
    return this.engagements.markReviewed(await this.callers.load(userId), id, shown)
  }

  /**
   * Everything the auditor will ask for, as one zip, organized by step and month. Logged as an export. A package
   * over about 1.5 GB of files is split: without `?part=` it answers with the list of parts, and `?part=n`
   * downloads part n. A package that fits in one zip is that zip, as ever.
   */
  @Get(':id/audit-package')
  async auditPackage(
    @UserId() userId: string,
    @Param('id') id: string,
    @Query('part') part: string | undefined,
    @Query('final') final: string | undefined,
    @Res() res: Response
  ): Promise<void> {
    const caller = await this.callers.load(userId)
    // `?final=1`: the final report's "Download all artifacts" (#187), the submitted months only for every member.
    const plan = await this.audit.plan(caller, id, { final: final === '1' })
    const layouts = this.audit.parts(plan)
    if (layouts.length > 1 && part === undefined) {
      const body: AuditPackagePartsDto = {
        parts: layouts.map((l) => ({ n: l.n, fileName: l.fileName, sourceBytes: l.sourceBytes })),
      }
      res.setHeader('Cache-Control', 'no-store')
      res.json(body)
      return
    }
    const n = part === undefined ? 1 : Number(part)
    if (!Number.isInteger(n) || n < 1 || n > layouts.length) throw new NotFoundException()
    await this.audit.logExport(
      caller,
      plan,
      layouts.length > 1 ? { layout: layouts[n - 1]!, total: layouts.length } : undefined
    )
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${layouts[n - 1]!.fileName.replace(/["\r\n]/g, '')}"`
    )
    res.setHeader('Cache-Control', 'no-store')
    try {
      await pipeline(Readable.from(this.audit.streamPart(plan, layouts, n)), res)
    } catch (e) {
      // Nothing was sent yet: answer with the error. Part way: cut the response so the download fails.
      if (!res.headersSent) throw e
      res.destroy()
    }
  }

  @Post(':id/reports')
  async createReport(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ReportSummary> {
    const { period } = parseReportBody(body)
    return this.engagements.createReport(await this.callers.load(userId), id, period)
  }

  @Post(':id/participants')
  async createParticipant(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<ParticipantDto> {
    const input = parseParticipantBody(body)
    return this.engagements.createParticipant(await this.callers.load(userId), id, input)
  }
}
