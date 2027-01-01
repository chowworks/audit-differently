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
  opensAsOwnCopy,
  ownCopyFile,
  REPORT_LINES,
  REPORT_LINE_LABELS,
  finalReportItems,
  type FinalReportMonth,
  minutesInWords,
  type ReportItem,
  type SharedItemSnapshot,
  type SharedLinkGate,
  type SharedLinkKind,
  type SharedReport,
} from '@ad/types'
import { AccessLogService, type LogEntry } from '../core/access-log.service'
import type { Caller } from '../core/caller'
import { systemValue } from '../core/system-settings.service'
import { runAsSharedLink } from '../core/tenant-context'
import { DocumentsService } from '../documents/documents.service'
import { ForecastService } from '../engagements/forecast.service'
import { zipEntries, type ZipSource } from '../engagements/zip-stream'
import { PayrollService } from '../payroll/payroll.service'
import { PrismaService } from '../prisma/prisma.service'
import { ReportsService } from '../reports/reports.service'
import { codeHash, emailHint, newCode, newToken, sameHash, sha256, wellFormed } from './secrets'
import { SharedLinkMail, codeEmail } from './shared-link-mail'

const MINUTE = 60_000
/** A session opened before its end was kept on the row had the hour every session had then. */
const LEGACY_SESSION_MINUTES = 60
/** At most this many codes an hour for one link: enough to retry, too few to flood an inbox. */
export const CODES_PER_HOUR = 5
/** Wrong tries on one code before it stops working. */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const csvCell = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)
/** A text cell a spreadsheet would run as a formula starts with ' so it stays text. */
const textCell = (c: string) => csvCell(/^[=+\-@\t\r]/.test(c) ? `'${c}` : c)
/** A name safe in a zip path and a header. */
const safeName = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex -- control characters are what this removes
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'file'

/** Whether the link still works: not turned off and not past its end. */
/** The most the files of one shared zip may add up to (a plain zip's limit is 4 GB; payroll copies add a little). */
const EXPORT_LIMIT = 3_000_000_000
/** How long a link's scope is reused for its document opens. */
const SCOPE_MS = 60_000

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

/**
 * The link's chosen transactions that are on a submitted month today, as they are now, newest first. One whose month is
 * reopened is not shared any more (Chow, 2026-12-22), and is left out.
 */
export function scopeItems(snapshots: { key: string }[], today: ReportItem[]): ReportItem[] {
  const chosen = new Set(snapshots.map((s) => s.key))
  return today
    .filter((i) => chosen.has(i.key))
    .sort((a, b) => b.date.localeCompare(a.date) || b.ref.localeCompare(a.ref))
}

/** The months a funder link covers that are submitted today (#237), oldest first; none for a link of transactions. */
export function scopeMonths(
  l: Pick<ShareLink, 'kind' | 'months'>,
  today: FinalReportMonth[]
): FinalReportMonth[] {
  return l.kind === 'funder' ? today.filter((m) => l.months.includes(m.period)) : []
}

/**
 * The page a shared link opens (#236), for a person with no account. The link's token finds the link; a code emailed
 * to the link's person opens a session; the session (sent as a bearer token) reads the chosen transactions, their
 * documents and the export, and nothing else. Every open is logged in the link's workspace, under the person's email.
 */
@Injectable()
export class SharedViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly documents: DocumentsService,
    private readonly payroll: PayrollService,
    private readonly log: AccessLogService,
    private readonly mail: SharedLinkMail,
    private readonly forecast: ForecastService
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

  /**
   * Each link's scope, built once a minute and reused by its document opens and its zip: the same final report the page
   * shows (one rule, so the two never disagree), not rebuilt on every file. A month reopened shows within a minute.
   */
  private readonly recent = new Map<
    string,
    { at: number; scope: ReturnType<SharedViewService['build']> }
  >()

  private scoped(l: ShareLink, caller: Caller, fresh = false) {
    const now = Date.now()
    for (const [id, c] of this.recent) if (now - c.at > SCOPE_MS) this.recent.delete(id)
    const kept = this.recent.get(l.id)
    if (kept && !fresh) return kept.scope
    const scope = this.build(l, caller)
    this.recent.set(l.id, { at: now, scope })
    scope.catch(() => this.recent.delete(l.id))
    return scope
  }

  /** The chosen transactions as they are today, from the engagement's final report. */
  private async build(l: ShareLink, caller: Caller) {
    const funder = l.kind === 'funder'
    const report = await this.reports.finalReport(caller, l.engagementId, {
      quiet: true,
      forms: funder,
    })
    const months = scopeMonths(l, report.months)
    const covered = months.flatMap(finalReportItems)
    const items = funder
      ? scopeItems(covered, covered)
      : scopeItems(
          l.items as unknown as SharedItemSnapshot[],
          report.months.flatMap(finalReportItems)
        )
    const last = report.months[report.months.length - 1]
    return {
      report,
      months,
      items,
      lineLabels: REPORT_LINES.map((line) => ({
        line,
        label: last?.lines.find((x) => x.line === line)?.label ?? REPORT_LINE_LABELS[line],
      })),
    }
  }

  async report(token: string, session: string | null): Promise<SharedReport> {
    return this.withSession(token, session, async (l, caller) => {
      const { report, months, items, lineLabels } = await this.scoped(l, caller, true)
      const funder =
        l.kind === 'funder'
          ? {
              months: months
                .map((m) => ({ period: m.period, form: m.form!, signedCopy: m.signedCopy }))
                .reverse(),
              burn: await this.forecast.submittedOnly(l.engagementId, l.workspaceId!),
            }
          : null
      await this.log.log(caller, {
        workspaceId: l.workspaceId!,
        resource: 'engagement',
        subjectId: l.engagementId,
        action: 'read',
        description: funder
          ? `Viewed ${plural(months.length, 'shared monthly report')} of ${report.engagement.name}, ${plural(items.length, 'transaction')}${funder.burn ? ' and the spending against the budget' : ''} through a shared link`
          : `Viewed ${plural(items.length, 'shared transaction')} of ${report.engagement.name} through a shared link`,
      })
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

  /**
   * Whether the document is one the page lists for the link's transactions today (an item's own documents, as the page
   * and the zip show them), or the signed copy of a month a funder link covers: the only documents a link opens. `item` narrows it to one transaction (its highlighted
   * payroll copy).
   */
  private async provesChosen(
    l: ShareLink,
    caller: Caller,
    documentId: string,
    item?: { target: 'expense' | 'wex'; id: string }
  ): Promise<boolean> {
    const { items, months } = await this.scoped(l, caller)
    if (!item && months.some((m) => m.signedCopy?.id === documentId)) return true
    return items.some(
      (i) =>
        (!item || (i.target === item.target && i.id === item.id)) &&
        i.documents.some((d) => d.document.id === documentId)
    )
  }

  /** A document behind a chosen transaction, as stored. Logged by the documents service, under the person's email. */
  async file(token: string, session: string | null, documentId: string) {
    return this.withSession(token, session, async (l, caller) => {
      if (!(await this.provesChosen(l, caller, documentId))) throw new NotFoundException()
      return this.documents.file(caller, documentId)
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
      if (!(await this.provesChosen(l, caller, documentId, { target, id })))
        throw new NotFoundException()
      return this.payroll.proofCopy(caller, target, id, documentId)
    })
  }

  /**
   * The export (#236's option, Chow 2026-12-22): one zip with the transactions as a CSV, and a folder per transaction
   * holding its documents (a payroll proof as that transaction's own highlighted copy). Personal documents are in it:
   * the link was made for this person by name. One line in the access log for the whole download.
   */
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

  async export(
    token: string,
    session: string | null
  ): Promise<{ fileName: string; chunks: AsyncGenerator<Uint8Array> }> {
    return this.withSession(token, session, async (l, caller) => {
      const { report, items, lineLabels } = await this.scoped(l, caller, true)
      // A plain zip holds at most 4 GB: a bigger selection is opened document by document on the page.
      const bytes = items.reduce(
        (t, i) => t + i.documents.reduce((u, d) => u + (d.document.size ?? 0), 0),
        0
      )
      if (bytes > EXPORT_LIMIT)
        throw new BadRequestException(
          'These transactions have too many documents to download as one zip. Open them one by one on this page.'
        )
      const label = new Map(lineLabels.map((x) => [x.line, x.label]))
      const top = safeName(`${report.engagement.name} - shared transactions`)
      const entries: [string, ZipSource][] = []
      // Each folder by the transaction's own number (its item or participant number, the page's No.), its date and
      // payee; "(2)" only when two would share a name.
      const taken = new Set<string>()
      const folders = items.map((i) => {
        const base = safeName([i.ref, i.date, i.payee].filter(Boolean).join(' '))
        let name = base
        for (let k = 2; taken.has(name); k++) name = `${base} (${k})`
        taken.add(name)
        return `${top}/${name}`
      })
      const csv = [
        ['No.', 'Date', 'Paid to', 'Line', 'Month reported', 'Folder', 'Documentation', 'Amount'],
        ...items.map((i, n) => [
          i.ref,
          i.date,
          i.payee,
          label.get(i.line) ?? i.line,
          i.period,
          folders[n].slice(top.length + 1),
          i.documents.map((d) => d.document.fileName).join('; '),
          i.amount.toFixed(2),
        ]),
      ]
        .map((r) => r.map((c, k) => (k === r.length - 1 ? csvCell(c) : textCell(c))).join(','))
        .join('\n')
      entries.push([`${top}/Transactions.csv`, new TextEncoder().encode(csv)])
      const opened = sha256(session ?? '')
      const lines: LogEntry[] = []
      items.forEach((i, n) => {
        const used = new Set<string>()
        for (const d of i.documents) {
          const doc = d.document
          // A payroll proof, or a shared cost's receipt or payment, as this transaction's own copy (its type may change:
          // a picture becomes a PDF, a CSV a spreadsheet).
          const own = opensAsOwnCopy(doc.kind, d.purpose, i.allocationType)
          const fileName = own ? ownCopyFile(doc).fileName : doc.fileName
          let name = safeName(fileName)
          for (let k = 2; used.has(name); k++) name = safeName(`${k} ${fileName}`)
          used.add(name)
          entries.push([
            `${folders[n]}/${name}`,
            // Read when the zip reaches it, after this request's context is gone: so as the link again, and only while
            // the link and the session still hold (a link turned off mid-download stops the zip there).
            () =>
              runAsSharedLink(l.workspaceId!, l.id, async () => {
                await this.stillOpen(l.id, opened)
                if (!own) return (await this.documents.file(caller, doc.id, { quiet: true })).bytes
                const copy = await this.payroll.proofCopy(caller, i.target, i.id, doc.id, {
                  quiet: true,
                })
                // A copy that could not be made is the original: named as the original is.
                return copy.fileName === fileName
                  ? copy.bytes
                  : { bytes: copy.bytes, name: `${folders[n]}/${asNamed(name, copy.fileName)}` }
              }),
          ])
          lines.push({
            workspaceId: l.workspaceId!,
            resource: 'document',
            subjectId: doc.id,
            action: 'download',
            description: 'Downloaded a document of a shared transaction through a shared link',
          })
        }
      })
      await this.prisma.$transaction(async (tx) => {
        await this.log.also(tx, caller, {
          workspaceId: l.workspaceId!,
          resource: 'export',
          subjectId: l.engagementId,
          action: 'download',
          description: `Downloaded ${plural(items.length, 'shared transaction')} of ${report.engagement.name} with ${plural(lines.length, 'document')} through a shared link`,
        })
        await this.log.alsoMany(tx, caller, lines)
      })
      return { fileName: `${top}.zip`, chunks: zipEntries(entries) }
    })
  }
}

/** A file's name in a zip with the extension of the file it turned out to be. */
const asNamed = (name: string, actual: string) =>
  name.replace(/(\.[^.]+)?$/, /\.[^.]+$/.exec(actual)?.[0] ?? '')
