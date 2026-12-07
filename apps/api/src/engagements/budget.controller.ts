import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { Throttle } from '@nestjs/throttler'
import type { Response } from 'express'
import {
  REPORT_LINES,
  type AwardBudgetDraft,
  type AwardBudgetSaveRow,
  type BudgetChange,
  type BudgetFileDto,
  type BudgetFileVersionDto,
  type BudgetModificationDto,
  type BudgetModificationInput,
  type BudgetModificationLineInput,
  type BudgetModificationRead,
  type BudgetModificationNewLineInput,
  type BudgetUploadChange,
  type PayrollRollupDto,
  type PayrollRollupPreviewDto,
  type PayrollRollupSaved,
  type ReportLine,
} from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { BodyReader } from '../core/body'
import { CallerService, UserId } from '../core/caller'
import { MAX_IMPORT_BYTES } from '../imports/table'
import { BudgetService } from './budget.service'
import { BudgetModificationService } from './budget-modification.service'
import { PayrollRollupService } from './payroll-rollup.service'
import { MAX_PREFILL_BYTES } from './read-award'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** A budget file is read in memory: one file, as small as an import's. */
const upload = FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } })
/**
 * A document for AI to read (a contract modification, or a budget to draft): as large as the documents the
 * new-engagement reader takes, since a scan is often bigger than an Excel budget's 5 MB.
 */
const documentUpload = FileInterceptor('file', {
  limits: { fileSize: MAX_PREFILL_BYTES, files: 1 },
})

function fileOf(file: Express.Multer.File | undefined): Express.Multer.File {
  if (!file) throw new BadRequestException('Choose a budget file to upload')
  return file
}

/**
 * The budget lines the person approved on the draft review (#113, A-05), checked into shape before saving. An amount
 * must be a number as sent (null, false or [] is not $0), and every problem is named in one answer.
 */
function parseDraftRows(body: unknown): AwardBudgetSaveRow[] {
  const rows = (body as { rows?: unknown })?.rows
  if (!Array.isArray(rows)) throw new BadRequestException('Send the budget lines to save')
  const problems: string[] = []
  const out = rows.map((r, i) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    const name = typeof o.name === 'string' ? o.name.trim() : ''
    const amount = typeof o.amount === 'number' ? o.amount : NaN
    if (!name) problems.push(`line ${i + 1} has no name`)
    const reportLine =
      typeof o.reportLine === 'string' && (REPORT_LINES as readonly string[]).includes(o.reportLine)
        ? (o.reportLine as ReportLine)
        : null
    if (!reportLine) problems.push(`line ${i + 1} has no monthly report line`)
    if (!Number.isFinite(amount) || amount < 0) problems.push(`line ${i + 1} has no amount`)
    const narrative =
      typeof o.narrative === 'string' && o.narrative.trim() ? o.narrative.trim() : null
    return { name, reportLine: reportLine!, amount, narrative }
  })
  if (problems.length) throw new BadRequestException(`Check the lines: ${problems.join('; ')}`)
  return out
}

/** Sends a file as a download, under a name the header can carry. */
function send(res: Response, name: string, contentType: string, bytes: Buffer) {
  res.setHeader('Content-Type', contentType)
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '')}"`
  )
  res.setHeader('Cache-Control', 'no-store')
  res.send(bytes)
}

/**
 * The approved budget's lines (step 4), set from an Excel file only (GitHub issue #98): the template, reading an
 * uploaded file, saving it, and the budget history. Owners and bookkeepers only. A save answers with the engagement as
 * its page shows it, and the closed or submitted months it put back to draft.
 */
@Controller('engagements/:id/budget-lines')
@UseGuards(AuthenticatedGuard)
export class BudgetController {
  constructor(
    private readonly budget: BudgetService,
    private readonly callers: CallerService
  ) {}

  /** The template, with the current lines. */
  @Get('file')
  async template(
    @UserId() userId: string,
    @Param('id') id: string,
    @Res() res: Response
  ): Promise<void> {
    const file = await this.budget.template(await this.callers.load(userId), id)
    send(res, file.name, XLSX, file.bytes)
  }

  /** An uploaded budget file, read in memory and checked: what Save would do, and every problem. Saves nothing. */
  @Post('file')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(upload)
  async readFile(
    @UserId() userId: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined
  ): Promise<BudgetFileDto> {
    return this.budget.readFile(await this.callers.load(userId), id, fileOf(file))
  }

  /** Saves an uploaded budget file: it replaces the whole budget, all or nothing, and is kept as the history. */
  @Post('upload')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(upload)
  async upload(
    @UserId() userId: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined
  ): Promise<BudgetUploadChange> {
    return this.budget.upload(await this.callers.load(userId), id, fileOf(file))
  }

  /** Reads an uploaded document with AI to draft the budget lines (#113, A-05). Saves nothing. */
  @Post('draft')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(documentUpload)
  async draft(
    @UserId() userId: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: unknown
  ): Promise<AwardBudgetDraft> {
    const chosen = fileOf(file)
    // #107: check the opt-in flag's type and answer 400, never 500.
    const b = new BodyReader(body)
    const ai = b.string('ai', { optional: true })
    b.done()
    return this.budget.draftFromDocument(
      await this.callers.load(userId),
      id,
      { buffer: chosen.buffer, originalname: chosen.originalname },
      ai === 'true'
    )
  }

  /** Saves a budget the person drafted from a document (#113, A-05): the approved lines become the budget. */
  @Post('draft-save')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async saveDraft(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<BudgetUploadChange> {
    return this.budget.saveDraft(await this.callers.load(userId), id, parseDraftRows(body))
  }

  /** The budget history: every budget file saved, newest first. */
  @Get('files')
  async history(
    @UserId() userId: string,
    @Param('id') id: string
  ): Promise<BudgetFileVersionDto[]> {
    return this.budget.history(await this.callers.load(userId), id)
  }

  /** An earlier budget file, as it was uploaded. Logged. */
  @Get('files/:fileId')
  async historyFile(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Res() res: Response
  ): Promise<void> {
    const file = await this.budget.historyFile(await this.callers.load(userId), id, fileId)
    send(res, file.name, file.contentType, file.bytes)
  }
}

/** The lines a budget modification changes (#93), checked for shape before the service checks the values. */
function parseLines(r: BodyReader): BudgetModificationLineInput[] {
  const raw = r.any('lines')
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    r.problem('lines', 'lines must be a list')
    return []
  }
  const out: BudgetModificationLineInput[] = []
  raw.forEach((item, i) => {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    if (!o) return r.problem(`lines[${i}]`, `lines[${i}] must be an object`)
    if (typeof o.budgetLineId !== 'string')
      r.problem(`lines[${i}].budgetLineId`, `lines[${i}].budgetLineId must be text`)
    if (typeof o.delta !== 'number' || !Number.isFinite(o.delta))
      r.problem(`lines[${i}].delta`, `lines[${i}].delta must be a number`)
    if (typeof o.budgetLineId === 'string' && typeof o.delta === 'number')
      out.push({ budgetLineId: o.budgetLineId, delta: o.delta })
  })
  return out
}

/** The new lines a budget modification adds (#93). */
function parseNewLines(r: BodyReader): BudgetModificationNewLineInput[] {
  const raw = r.any('newLines')
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    r.problem('newLines', 'newLines must be a list')
    return []
  }
  const out: BudgetModificationNewLineInput[] = []
  raw.forEach((item, i) => {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    if (!o) return r.problem(`newLines[${i}]`, `newLines[${i}] must be an object`)
    if (typeof o.name !== 'string')
      r.problem(`newLines[${i}].name`, `newLines[${i}].name must be text`)
    if (
      typeof o.reportLine !== 'string' ||
      !(REPORT_LINES as readonly string[]).includes(o.reportLine)
    )
      r.problem(
        `newLines[${i}].reportLine`,
        `newLines[${i}].reportLine must be a monthly report line`
      )
    if (typeof o.delta !== 'number' || !Number.isFinite(o.delta))
      r.problem(`newLines[${i}].delta`, `newLines[${i}].delta must be a number`)
    if (
      typeof o.name === 'string' &&
      typeof o.reportLine === 'string' &&
      (REPORT_LINES as readonly string[]).includes(o.reportLine) &&
      typeof o.delta === 'number'
    )
      out.push({ name: o.name, reportLine: o.reportLine as ReportLine, delta: o.delta })
  })
  return out
}

/** The body of create/update a budget modification (#93): types checked, every problem in one 400. */
function parseModificationBody(body: unknown): BudgetModificationInput {
  const r = new BodyReader(body)
  const effectiveDate = r.string('effectiveDate')
  const description = r.string('description')
  const documentId = r.string('documentId', { optional: true, nullable: true }) ?? null
  const lines = parseLines(r)
  const newLines = parseNewLines(r)
  if (typeof effectiveDate === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate))
    r.problem('effectiveDate', 'effectiveDate must be a date (YYYY-MM-DD)')
  r.done()
  return { effectiveDate, description, documentId, lines, newLines }
}

/**
 * Budget modifications (GitHub issue #93): funder-approved changes to the approved budget, kept separately and
 * never overwriting it. Owners and bookkeepers list, draft, save and discard them; a saved modification is
 * append-only. Saving answers with the engagement and the months it put back to draft.
 */
@Controller('engagements/:id/budget-modifications')
@UseGuards(AuthenticatedGuard)
export class BudgetModificationController {
  constructor(
    private readonly modifications: BudgetModificationService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async list(@UserId() userId: string, @Param('id') id: string): Promise<BudgetModificationDto[]> {
    return this.modifications.list(await this.callers.load(userId), id)
  }

  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async create(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<BudgetModificationDto> {
    return this.modifications.create(
      await this.callers.load(userId),
      id,
      parseModificationBody(body)
    )
  }

  /**
   * Reads a contract modification with AI to fill in the dialog (#93): only with the person's yes for this file
   * (`ai` = "true"). Saves nothing. Declared before `:modId` so "read" is never taken for an id.
   */
  @Post('read')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(documentUpload)
  async read(
    @UserId() userId: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: unknown
  ): Promise<BudgetModificationRead> {
    if (!file) throw new BadRequestException('Choose the contract modification to read')
    const b = new BodyReader(body)
    const ai = b.string('ai', { optional: true })
    b.done()
    return this.modifications.readFromDocument(
      await this.callers.load(userId),
      id,
      { buffer: file.buffer, originalname: file.originalname },
      ai === 'true'
    )
  }

  @Put(':modId')
  async update(
    @UserId() userId: string,
    @Param('modId') modId: string,
    @Body() body: unknown
  ): Promise<BudgetModificationDto> {
    return this.modifications.update(
      await this.callers.load(userId),
      modId,
      parseModificationBody(body)
    )
  }

  @Post(':modId/save')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async save(
    @UserId() userId: string,
    @Param('modId') modId: string,
    @Body() body: unknown
  ): Promise<BudgetChange> {
    const documentId = new BodyReader(body).string('documentId', { optional: true, nullable: true })
    return this.modifications.save(await this.callers.load(userId), modId, documentId ?? undefined)
  }

  @Delete(':modId')
  async remove(@UserId() userId: string, @Param('modId') modId: string): Promise<void> {
    await this.modifications.remove(await this.callers.load(userId), modId)
  }
}

/** Map Payroll Budget Line Items (#138): which budget lines hold each kind of payroll, on the workspace page. */
@Controller('workspaces/:id/payroll-rollup')
@UseGuards(AuthenticatedGuard)
export class PayrollRollupController {
  constructor(
    private readonly rollup: PayrollRollupService,
    private readonly callers: CallerService
  ) {}

  @Get()
  async list(@UserId() userId: string, @Param('id') id: string): Promise<PayrollRollupDto> {
    return this.rollup.list(await this.callers.load(userId), id)
  }

  /** What saving a kind would change: the engagements whose line changes and their months that go back to draft. */
  @Post(':kind/preview')
  async preview(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('kind') kind: string,
    @Body() body: unknown
  ): Promise<PayrollRollupPreviewDto> {
    return this.rollup.preview(await this.callers.load(userId), id, kind, body)
  }

  @Put(':kind')
  async save(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('kind') kind: string,
    @Body() body: unknown
  ): Promise<PayrollRollupSaved> {
    return this.rollup.save(await this.callers.load(userId), id, kind, body)
  }
}
