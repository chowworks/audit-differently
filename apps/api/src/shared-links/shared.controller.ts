import { Body, Controller, Get, Headers, Param, Post, Res } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import type { SharedLinkGate, SharedReport } from '@ad/types'
import { sendInline } from '../payroll/payroll-match.controller'
import { parseCodeBody } from './shared-link-body'
import { SharedViewService } from './shared-view.service'

/** The session a browser holds once its code was entered, sent as `Authorization: Bearer <session>`. */
const bearer = (auth: string | undefined) => /^Bearer (\S+)$/.exec(auth ?? '')?.[1] ?? null

export const target = (t: string) => (t === 'wex' ? 'wex' : t === 'expense' ? 'expense' : null)

/** Sends a zip as it is made. */
export async function sendZip(
  res: Response,
  { fileName, chunks }: { fileName: string; chunks: AsyncGenerator<Uint8Array> }
): Promise<void> {
  res.setHeader('Content-Type', 'application/zip')
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${fileName.replace(/[^\x20-\x7e]|["\\]/g, '')}"`
  )
  res.setHeader('Cache-Control', 'no-store')
  try {
    await pipeline(Readable.from(chunks), res)
  } catch (e) {
    // Nothing was sent yet: answer with the error. Part way: cut the response so the download fails.
    if (!res.headersSent) throw e
    res.destroy()
  }
}

/**
 * A shared link's page (#236): public, for a person with no account. Its credential is the link's token in the address
 * and, for anything of the records, the session a code emailed to the link's person opened (SharedViewService). Each
 * route is throttled tighter than the default.
 */
@Controller('shared/:token')
export class SharedController {
  constructor(private readonly view: SharedViewService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  gate(@Param('token') token: string): Promise<SharedLinkGate> {
    return this.view.gate(token)
  }

  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('code')
  sendCode(@Param('token') token: string): Promise<{ sent: true; minutes: number }> {
    return this.view.sendCode(token)
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Post('session')
  verify(
    @Param('token') token: string,
    @Body() body: unknown
  ): Promise<{ session: string; minutes: number }> {
    return this.view.verify(token, parseCodeBody(body))
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('report')
  report(
    @Param('token') token: string,
    @Headers('authorization') auth?: string
  ): Promise<SharedReport> {
    return this.view.report(token, bearer(auth))
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('documents/:documentId/file')
  async file(
    @Param('token') token: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
    @Headers('authorization') auth?: string
  ): Promise<void> {
    sendInline(res, await this.view.file(token, bearer(auth), documentId))
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('proof/:target/:id/:documentId')
  async proof(
    @Param('token') token: string,
    @Param('target') t: string,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
    @Headers('authorization') auth?: string
  ): Promise<void> {
    const kind = target(t)
    if (!kind) {
      res.status(404).end()
      return
    }
    sendInline(res, await this.view.proof(token, bearer(auth), kind, id, documentId))
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Get('export')
  async export(
    @Param('token') token: string,
    @Res() res: Response,
    @Headers('authorization') auth?: string
  ): Promise<void> {
    await sendZip(res, await this.view.export(token, bearer(auth)))
  }
}
