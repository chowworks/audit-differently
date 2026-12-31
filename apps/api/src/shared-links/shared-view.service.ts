import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { Prisma, type ShareLink } from '@prisma/client'
import {
  minutesInWords,
  type SharedItemSnapshot,
  type SharedLinkGate,
  type SharedLinkKind,
  type SharedReport,
} from '@ad/types'
import { AccessLogService } from '../core/access-log.service'
import type { Caller } from '../core/caller'
import { systemValue } from '../core/system-settings.service'
import { runAsSharedLink } from '../core/tenant-context'
import { PrismaService } from '../prisma/prisma.service'
import { codeHash, emailHint, newCode, newToken, sameHash, sha256, wellFormed } from './secrets'
import { SharedLinkMail, codeEmail } from './shared-link-mail'
import { SharedRecords, type Shared } from './shared-records.service'

const MINUTE = 60_000
/** A session opened before its end was kept on the row had the hour every session had then. */
const LEGACY_SESSION_MINUTES = 60
/** At most this many codes an hour for one link: enough to retry, too few to flood an inbox. */
export const CODES_PER_HOUR = 5
/** Wrong tries on one code before it stops working. */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
/** Whether the link still works: not turned off and not past its end. */
const active = (l: ShareLink, now = new Date()) => !l.turnedOffAt && l.expiresAt > now

/**
 * Who the request opening a link acts as (#236): the link's person, read as an auditor of the link's workspace would
 * be (submitted months only, the records the report cites, personal records as an auditor opens them). They are not a
 * member and have no account: this lives only for the request, and the access log names them by their email, marked as
 * a shared link. The database refuses this request's writes (runAsSharedLink).
 */
export function linkCaller(l: ShareLink, workspaceName: string): Caller {
  return {
    userId: `shared-link:${l.id}`,
    displayName: l.recipientName,
    email: `${l.recipientEmail} (shared link)`,
    memberships: [{ workspaceId: l.workspaceId!, workspaceName, role: 'auditor' }],
    workspaceIds: [l.workspaceId!],
  }
}

/** What the link shares, for SharedRecords. */
const sharedBy = (l: ShareLink): Shared => ({
  key: l.id,
  workspaceId: l.workspaceId!,
  engagementId: l.engagementId,
  what:
    l.kind === 'funder'
      ? { months: l.months }
      : { items: l.items as unknown as SharedItemSnapshot[] },
  words: { shared: 'shared ', through: 'through a shared link' },
})

/**
 * The page a shared link opens (#236), for a person with no account. The link's token finds the link; a code emailed
 * to the link's person opens a session; the session (sent as a bearer token) reads the chosen transactions, their
 * documents and the export, and nothing else. Every open is logged in the link's workspace, under the person's email.
 */
@Injectable()
export class SharedViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: SharedRecords,
    private readonly log: AccessLogService,
    private readonly mail: SharedLinkMail
  ) {}

  /**
   * Runs `fn` as the request opening the link the token names. An unknown or malformed token is a 404, a link turned
   * off or past its end a 410; the page says only that the link no longer works.
   */
  private async withLink<T>(
    token: string,
    fn: (l: ShareLink, workspaceName: string) => Promise<T>
  ): Promise<T> {
    if (!wellFormed(token)) throw new NotFoundException()
    const [found] = await this.prisma.$queryRaw<{ id: string; workspaceId: string }[]>(
      Prisma.sql`SELECT * FROM "share_link_find"(${sha256(token)})`
    )
    if (!found) throw new NotFoundException()
    return runAsSharedLink(found.workspaceId, found.id, async () => {
      const l = await this.prisma.shareLink.findUnique({
        where: { id: found.id },
        include: { engagement: { select: { workspace: { select: { name: true } } } } },
      })
      if (!l) throw new NotFoundException()
      if (!active(l)) throw new HttpException('This link no longer works', HttpStatus.GONE)
      return fn(l, l.engagement.workspace.name)
    })
  }

  /**
   * Runs `fn` with the session the bearer token names: opened by a code within the system setting's minutes. Otherwise 401,
   * and the page asks for a new code.
   */
  private async withSession<T>(
    token: string,
    session: string | null,
    fn: (l: ShareLink, caller: Caller) => Promise<T>
  ): Promise<T> {
    return this.withLink(token, async (l, workspaceName) => {
      if (!wellFormed(session)) throw new UnauthorizedException('Enter the code we email you')
      const now = new Date()
      const a = await this.prisma.shareLinkAccess.findFirst({
        where: { linkId: l.id, sessionHash: sha256(session) },
      })
      this.withinSession(a, now)
      await this.prisma.shareLinkAccess.update({ where: { id: a!.id }, data: { lastSeenAt: now } })
      return fn(l, linkCaller(l, workspaceName))
    })
  }

  /** Before the code: whose link it is and where the code goes. Nothing of the records, and nothing logged. */
  async gate(token: string): Promise<SharedLinkGate> {
    return this.withLink(token, async (l, workspaceName) => ({
      kind: l.kind as SharedLinkKind,
      recipientName: l.recipientName,
      emailHint: emailHint(l.recipientEmail),
      workspaceName,
      expiresAt: l.expiresAt.toISOString(),
      sessionMinutes: await systemValue(this.prisma, 'shared-session-minutes'),
    }))
  }

  /** Emails a new code to the link's person. The address is the link's own: the request never names one. */
  async sendCode(token: string): Promise<{ sent: true; minutes: number }> {
    return this.withLink(token, async (l, workspaceName) => {
      if (!this.mail.app())
        throw new ServiceUnavailableException(
          'Codes cannot be emailed from this system right now. Ask the person who shared this link.'
        )
      const [codeMinutes, sessionMinutes] = [
        await systemValue(this.prisma, 'shared-code-minutes'),
        await systemValue(this.prisma, 'shared-session-minutes'),
      ]
      const code = newCode()
      const id = randomUUID()
      // Counted and added under a lock on the link, so requests at once cannot pass the hourly limit together.
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`share-code:${l.id}`}))`
        const recent = await tx.shareLinkAccess.count({
          where: { linkId: l.id, createdAt: { gt: new Date(Date.now() - 60 * MINUTE) } },
        })
        if (recent >= CODES_PER_HOUR)
          throw new HttpException(
            'Too many codes were asked for in the last hour. Use the latest one, or try again later.',
            HttpStatus.TOO_MANY_REQUESTS
          )
        await tx.shareLinkAccess.create({
          data: {
            id,
            linkId: l.id,
            codeHash: codeHash(id, code),
            codeExpiresAt: new Date(Date.now() + codeMinutes * MINUTE),
          },
        })
      })
      const sent = await this.mail.send(
        l.recipientEmail,
        codeEmail(code, workspaceName, { codeMinutes, sessionMinutes })
      )
      if (!sent)
        throw new ServiceUnavailableException(
          'The code could not be emailed. Try again in a minute.'
        )
      return { sent: true as const, minutes: codeMinutes }
    })
  }

  /** The code the person typed: right, a session for the page; wrong, one fewer try. Logged once the page opens. */
  async verify(token: string, code: string): Promise<{ session: string; minutes: number }> {
    return this.withLink(token, async (l, workspaceName) => {
      const now = new Date()
      const tries = await systemValue(this.prisma, 'shared-code-tries')
      // Only the newest code counts: once it is used, spent or expired, an earlier one never opens the page again.
      const a = await this.prisma.shareLinkAccess.findFirst({
        where: { linkId: l.id },
        orderBy: { createdAt: 'desc' },
      })
      const expired = () => new BadRequestException('That code has expired. Ask for a new one.')
      if (!a || a.sessionHash || a.codeExpiresAt <= now) throw expired()
      // A try is taken before the code is compared, in one statement: guesses sent at once each take their own, and
      // none is compared once the tries (the system setting) are used.
      const claimed = await this.prisma.shareLinkAccess.updateMany({
        where: {
          id: a.id,
          attempts: { lt: tries },
          sessionHash: null,
          codeExpiresAt: { gt: now },
        },
        data: { attempts: { increment: 1 } },
      })
      if (claimed.count !== 1) {
        // Refused as out of tries under the setting now: spent for good, so raising the setting never revives it.
        await this.prisma.shareLinkAccess.updateMany({
          where: { id: a.id, sessionHash: null, attempts: { gte: tries } },
          data: { codeExpiresAt: now },
        })
        throw expired()
      }
      const tried = await this.prisma.shareLinkAccess.findUnique({
        where: { id: a.id },
        select: { attempts: true },
      })
      if (!sameHash(a.codeHash, codeHash(a.id, code))) {
        const left = tries - (tried?.attempts ?? tries)
        // Its last try spends the code for good, so raising the tries setting later never makes it work again.
        if (left <= 0)
          await this.prisma.shareLinkAccess.updateMany({
            where: { id: a.id, sessionHash: null },
            data: { codeExpiresAt: now },
          })
        // An earlier email's code (a new one replaces it): say so, so the person looks for the newest email. It still
        // takes a try, and it opens nothing.
        const earlier = await this.prisma.shareLinkAccess.findMany({
          where: {
            linkId: l.id,
            id: { not: a.id },
            sessionHash: null,
            createdAt: { gt: new Date(now.getTime() - 60 * MINUTE) },
          },
          select: { id: true, codeHash: true },
        })
        const old = earlier.some((e) => sameHash(e.codeHash, codeHash(e.id, code)))
        throw new BadRequestException(
          left <= 0
            ? "That code isn't right, and it no longer works. Ask for a new one."
            : old
              ? `That code is from an earlier email. Use the code in the newest one. ${plural(left, 'try')} left.`.replace(
                  'trys',
                  'tries'
                )
              : `That code isn't right. ${plural(left, 'try')} left.`.replace('trys', 'tries')
        )
      }
      const session = newToken()
      const minutes = await systemValue(this.prisma, 'shared-session-minutes')
      // The code opens one session: a second right guess at the same moment finds it spent.
      const opened = await this.prisma.shareLinkAccess.updateMany({
        where: { id: a.id, sessionHash: null },
        data: {
          sessionHash: sha256(session),
          sessionStartedAt: now,
          sessionEndsAt: new Date(now.getTime() + minutes * MINUTE),
          lastSeenAt: now,
          codeExpiresAt: now,
        },
      })
      if (opened.count !== 1) throw expired()
      await this.log.log(linkCaller(l, workspaceName), {
        workspaceId: l.workspaceId!,
        resource: 'engagement',
        subjectId: l.engagementId,
        action: 'read',
        description: `Opened the shared link with the code emailed to ${l.recipientEmail}`,
      })
      return { session, minutes }
    })
  }

  async report(token: string, session: string | null): Promise<SharedReport> {
    return this.withSession(token, session, async (l, caller) => {
      const { report, items, lineLabels, funder } = await this.records.view(sharedBy(l), caller)
      return {
        recipientName: l.recipientName,
        workspaceName: report.engagement.workspaceName,
        engagement: {
          name: report.engagement.name,
          number: report.engagement.number,
          funder: report.engagement.funder,
        },
        from: l.dateFrom.toISOString().slice(0, 10),
        to: l.dateTo.toISOString().slice(0, 10),
        expiresAt: l.expiresAt.toISOString(),
        lineLabels,
        items,
        funder,
      }
    })
  }

  /** A document behind a chosen transaction, as stored. Logged by the documents service, under the person's email. */
  async file(token: string, session: string | null, documentId: string) {
    return this.withSession(token, session, async (l, caller) => {
      return this.records.file(sharedBy(l), caller, documentId)
    })
  }

  /** A payroll proof as one chosen transaction's own highlighted copy. Logged as the payroll service logs it. */
  async proof(
    token: string,
    session: string | null,
    target: 'expense' | 'wex',
    id: string,
    documentId: string
  ) {
    return this.withSession(token, session, async (l, caller) => {
      return this.records.proof(sharedBy(l), caller, target, id, documentId)
    })
  }

  /** Throws unless the link still works and the session `sessionHash` names is still within its hour. */
  private async stillOpen(linkId: string, sessionHash: string): Promise<void> {
    const l = await this.prisma.shareLink.findUnique({ where: { id: linkId } })
    if (!l || !active(l)) throw new HttpException('This link no longer works', HttpStatus.GONE)
    const a = await this.prisma.shareLinkAccess.findFirst({
      where: { linkId, sessionHash },
      select: { sessionStartedAt: true, sessionEndsAt: true },
    })
    this.withinSession(a, new Date())
  }

  /**
   * Throws unless the session is before its end, fixed when the code opened it (the system setting's minutes then), so
   * a later change to the setting never opens a closed page again. One opened before the end was kept had 60 minutes.
   */
  private withinSession(
    a: { sessionStartedAt: Date | null; sessionEndsAt: Date | null } | null,
    now: Date
  ): void {
    const startedAt = a?.sessionStartedAt
    const ends =
      a?.sessionEndsAt ??
      (startedAt ? new Date(startedAt.getTime() + LEGACY_SESSION_MINUTES * MINUTE) : null)
    const minutes =
      startedAt && ends ? Math.round((ends.getTime() - startedAt.getTime()) / MINUTE) : 0
    if (!startedAt || !ends || now.getTime() > ends.getTime())
      throw new UnauthorizedException(
        `This page closed after ${minutesInWords(minutes)}. Ask for a new code to open it again.`
      )
  }

  /** The page's zip (SharedRecords.export). Personal documents are in it: the link was made for this person by name. */
  async export(
    token: string,
    session: string | null
  ): Promise<{ fileName: string; chunks: AsyncGenerator<Uint8Array> }> {
    return this.withSession(token, session, async (l, caller) => {
      const opened = sha256(session ?? '')
      // A file is read when the zip reaches it, after this request's context is gone: so as the link again, and only
      // while the link and the session still hold (a link turned off mid-download stops the zip there).
      return this.records.export(sharedBy(l), caller, (read) =>
        runAsSharedLink(l.workspaceId!, l.id, async () => {
          await this.stillOpen(l.id, opened)
          return read()
        })
      )
    })
  }
}
