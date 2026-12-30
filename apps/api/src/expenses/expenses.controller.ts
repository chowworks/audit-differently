import { Throttle } from '@nestjs/throttler'
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FilesInterceptor } from '@nestjs/platform-express'
import type { Response } from 'express'
import type {
  EmailedFilesDto,
  EmailedMoveDto,
  FileManagementChangeDto,
  WorkspaceExpensesDto,
  WorkspaceExpensesSavedDto,
} from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'
import { ExpensesService, MAX_BOOKS_RECEIPTS } from './expenses.service'
import { sendInline } from '../payroll/payroll-match.controller'
import {
  parseBillBody,
  parseDuplicateBody,
  parseMoveBody,
  parsePaymentBody,
  parseReceiptsBody,
  parseRenameBody,
} from './expense-body'

/**
 * The month's expenses from the books (owner's decision, 2026-11-09): the lines of the accounting export in the month's
 * payroll files, routed to engagements and budget lines by the QuickBooks names list. Owners save and
 * read; no one else sees it (owner's decision, 2026-11-14).
 */
@Controller()
@UseGuards(AuthenticatedGuard)
export class ExpensesController {
  constructor(
    private readonly expenses: ExpensesService,
    private readonly callers: CallerService
  ) {}

  @Get('workspaces/:id/expenses/:period')
  async list(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string
  ): Promise<WorkspaceExpensesDto> {
    return this.expenses.expenses(await this.callers.load(userId), id, period)
  }

  /** One of the month's receipts as uploaded: to view. Logged. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('workspaces/:id/expenses/:period/receipts/:documentId/file')
  async receiptFile(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string,
    @Param('documentId') documentId: string,
    @Res() res: Response
  ): Promise<void> {
    sendInline(
      res,
      await this.expenses.receiptFile(await this.callers.load(userId), id, period, documentId)
    )
  }

  /** Removes one of the month's receipts from File Management: owners only, a hard delete. Logged. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Delete('workspaces/:id/expenses/:period/receipts/:documentId')
  async removeReceipt(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string,
    @Param('documentId') documentId: string
  ): Promise<WorkspaceExpensesDto> {
    return this.expenses.removeReceipt(await this.callers.load(userId), id, period, documentId)
  }

  /** Moves a file of File Management to another of its folders (issue #82): owners only. Logged. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('workspaces/:id/payroll/:period/files/:documentId/move')
  @HttpCode(200)
  async moveFile(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown
  ): Promise<FileManagementChangeDto> {
    const { to } = parseMoveBody(body)
    return this.expenses.moveFile(await this.callers.load(userId), id, period, documentId, to)
  }

  /** The files an emailed document filed, for the emailed documents inbox's Move to…: owners and bookkeepers. Logged. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('workspaces/:id/emailed/:inboundId/files')
  async emailedFiles(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('inboundId') inboundId: string
  ): Promise<EmailedFilesDto> {
    return this.expenses.emailedFiles(await this.callers.load(userId), id, inboundId)
  }

  /**
   * Moves one of them to another folder (owner's decision, 2026-11-17): whoever emailed it, or an owner, until an owner
   * has matched it. Logged.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('workspaces/:id/emailed/:inboundId/files/:documentId/move')
  @HttpCode(200)
  async moveEmailed(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('inboundId') inboundId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown
  ): Promise<EmailedMoveDto> {
    const { to } = parseMoveBody(body)
    return this.expenses.moveEmailed(await this.callers.load(userId), id, inboundId, documentId, to)
  }

  /** Renames a file of File Management (issue #82): its shown name only. Owners only. Logged. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('workspaces/:id/payroll/:period/files/:documentId/rename')
  @HttpCode(200)
  async renameFile(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown
  ): Promise<FileManagementChangeDto> {
    const { name } = parseRenameBody(body)
    return this.expenses.renameFile(await this.callers.load(userId), id, period, documentId, name)
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('workspaces/:id/expenses/:period/save')
  async save(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string
  ): Promise<WorkspaceExpensesSavedDto> {
    return this.expenses.save(await this.callers.load(userId), id, period)
  }

  /** Receipts for the month's bills (the zip's "Receipts" folder), or one bill's receipt (`transactionId`). */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('workspaces/:id/expenses/:period/receipts')
  @UseInterceptors(
    FilesInterceptor('files', MAX_BOOKS_RECEIPTS, {
      limits: { fileSize: 10 * 1024 * 1024, files: MAX_BOOKS_RECEIPTS },
    })
  )
  async addReceipts(
    @UserId() userId: string,
    @Param('id') id: string,
    @Param('period') period: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Body() body: unknown
  ): Promise<WorkspaceExpensesDto> {
    const { transactionId } = parseReceiptsBody(body)
    return this.expenses.addReceipts(
      await this.callers.load(userId),
      id,
      period,
      files,
      transactionId
    )
  }

  /** An owner's word on one bill: its receipt, or dropped for want of one. */
  @Put('workspaces/:id/expenses/bills')
  async setBill(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<WorkspaceExpensesDto> {
    const input = parseBillBody(body)
    return this.expenses.setBill(await this.callers.load(userId), id, input)
  }

  /** An owner's word on a possible duplicate: kept with a reason, or left out again. */
  @Put('workspaces/:id/expenses/duplicates')
  async setDuplicate(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<WorkspaceExpensesDto> {
    const input = parseDuplicateBody(body)
    return this.expenses.setDuplicate(await this.callers.load(userId), id, input)
  }

  /** An owner's word on one bill's payment: the statement line that paid it, or null to match it again. */
  @Put('workspaces/:id/expenses/payments')
  async setPayment(
    @UserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<WorkspaceExpensesDto> {
    const input = parsePaymentBody(body)
    return this.expenses.setPayment(await this.callers.load(userId), id, input)
  }
}
