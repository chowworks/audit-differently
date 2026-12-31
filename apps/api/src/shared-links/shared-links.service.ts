import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  addMonths,
  finalReportItems,
  type ReportItem,
  type SharedItemSnapshot,
  type SharedLinkCreated,
  type SharedLinkDto,
  type SharedLinkKind,
} from '@ad/types'
import type { Prisma, ShareLink } from '@prisma/client'
import { AccessLogService } from '../core/access-log.service'
import { staffName, tenantWhere, workspaceRole, type Caller } from '../core/caller'
import { monthName } from '../core/changes'
import { systemValue } from '../core/system-settings.service'
import { PrismaService } from '../prisma/prisma.service'
import { ReportsService } from '../reports/reports.service'
import { newToken, sha256 } from './secrets'
import type { FunderLinkInput, SharedLinkInput, SharedLinkPerson } from './shared-link-body'
import { SharedLinkMail, linkEmail } from './shared-link-mail'

const DAY_MS = 24 * 60 * 60 * 1000
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The transaction as the link keeps it: what the shared page later compares today's row with. */
export const snapshotOf = (i: ReportItem): SharedItemSnapshot => ({
  key: i.key,
  period: i.period,
  date: i.date,
  payee: i.payee,
  ref: i.ref,
  amount: i.amount,
})

/** How many different personal documents (pay stubs, eligibility records) the items hold. */
export const personalDocumentsOf = (items: ReportItem[]) =>
  new Set(
    items.flatMap((i) =>
      i.documents.filter((d) => d.document.sensitivity === 'personal').map((d) => d.document.id)
    )
  ).size

/**
 * Shared links (#236), the owners' side: make a link to chosen transactions of an engagement's final report for one
 * named person who is not a user, list the engagement's links, extend one, or turn one off. Owners
 * only (Chow, 2026-12-22). Every change is logged with it. The link's address is answered once, when it is made: only
 * its token's hash is kept.
 */
@Injectable()
export class SharedLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly log: AccessLogService,
    private readonly mail: SharedLinkMail
  ) {}

  /** The engagement, if the caller owns its workspace: 404 outside the caller's workspaces, 403 for any other role. */
  private async ownedEngagement(caller: Caller, engagementId: string) {
    const e = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      select: { id: true, name: true, workspaceId: true, workspace: { select: { name: true } } },
    })
    if (!e) throw new NotFoundException()
    if (!workspaceRole(caller, e.workspaceId, ['owner']))
      throw new ForbiddenException('Only owners share records with someone outside the team')
    return e
  }

  /** A link is opened with a code sent by email: with no email set up here, none is made or sent again. */
  private mailReady() {
    if (!this.mail.app())
      throw new ServiceUnavailableException(
        "Links can't be shared from this system right now: it can't send the email with the code. Try again later."
      )
  }

  async create(
    caller: Caller,
    engagementId: string,
    input: SharedLinkInput
  ): Promise<SharedLinkCreated> {
    const e = await this.ownedEngagement(caller, engagementId)
    this.mailReady()
    // What the link holds comes from the final report, as the owner sees it now: submitted months only.
    const report = await this.reports.finalReport(caller, engagementId, { quiet: true })
    const byKey = new Map(report.months.flatMap(finalReportItems).map((i) => [i.key, i]))
    const chosen = input.items.map((k) => byKey.get(k))
    const missing = chosen.filter((i) => !i).length
    if (missing)
      throw new BadRequestException(
        `${plural(missing, 'transaction')} you chose ${missing === 1 ? 'is' : 'are'} no longer on a submitted month. Open the report again and choose again.`
      )
    const items = chosen as ReportItem[]
    const outside = items.filter((i) => i.date < input.from || i.date > input.to).length
    if (outside)
      throw new BadRequestException(
        `${plural(outside, 'transaction')} you chose ${outside === 1 ? 'is' : 'are'} outside ${input.from} to ${input.to}.`
      )
    return this.make(caller, e, input, items, {
      data: {
        dateFrom: new Date(`${input.from}T00:00:00Z`),
        dateTo: new Date(`${input.to}T00:00:00Z`),
        items: items.map(snapshotOf) as never,
      },
      what: `${plural(items.length, 'transaction')} of ${e.name} (${input.from} to ${input.to})`,
    })
  }

  /**
   * A funder link (#237): the months the owner picked, each with its form and every transaction on it. No transaction
   * is kept on the link: its page shows what is on those months today.
   */
  async createForFunder(
    caller: Caller,
    engagementId: string,
    input: FunderLinkInput
  ): Promise<SharedLinkCreated> {
    const e = await this.ownedEngagement(caller, engagementId)
    this.mailReady()
    const report = await this.reports.finalReport(caller, engagementId, { quiet: true })
    const months = report.months.filter((m) => input.months.includes(m.period))
    const missing = input.months.length - months.length
    if (missing)
      throw new BadRequestException(
        `${plural(missing, 'month')} you chose ${missing === 1 ? 'is' : 'are'} not submitted now. Open the report again and choose again.`
      )
    const { months: periods } = input
    return this.make(caller, e, input, months.flatMap(finalReportItems), {
      data: {
        kind: 'funder',
        months: periods,
        dateFrom: new Date(`${periods[0]}-01T00:00:00Z`),
        // The last day of the last month: the day before the next one starts.
        dateTo: new Date(Date.parse(`${addMonths(periods[periods.length - 1], 1)}-01`) - DAY_MS),
        items: [],
      },
      months: periods.length,
      what: `the ${periods.length === 1 ? 'monthly report' : 'monthly reports'} of ${periods.map(monthName).join(', ')} of ${e.name}`,
    })
  }

  /** Makes the link, with its line in the access log, and emails it. `items` are what it holds today. */
  private async make(
    caller: Caller,
    e: { id: string; name: string; workspace: { name: string } },
    input: SharedLinkPerson,
    items: ReportItem[],
    holds: {
      data: Pick<Prisma.ShareLinkUncheckedCreateInput, 'dateFrom' | 'dateTo' | 'items'> &
        Partial<Pick<Prisma.ShareLinkUncheckedCreateInput, 'kind' | 'months'>>
      months?: number
      what: string
    }
  ): Promise<SharedLinkCreated> {
    const personal = personalDocumentsOf(items)
    if (personal && !input.confirmPersonal)
      throw new BadRequestException(
        `What you chose holds ${plural(personal, 'personal document')} (pay stubs or eligibility records). Confirm that ${input.recipientName} may see and download them.`
      )
    const token = newToken()
    const expiresAt = input.until
    const link = await this.log.change(
      caller,
      (tx) =>
        tx.shareLink.create({
          data: {
            engagementId: e.id,
            tokenHash: sha256(token),
            recipientName: input.recipientName,
            recipientEmail: input.recipientEmail,
            ...holds.data,
            personalDocuments: personal,
            createdById: caller.userId,
            createdByEmail: staffName(caller),
            expiresAt,
          },
        }),
      (l) => ({
        workspaceId: l.workspaceId!,
        resource: 'engagement',
        subjectId: e.id,
        action: 'create',
        description: `Shared ${holds.what} with ${input.recipientName} (${input.recipientEmail})${personal ? `, including ${plural(personal, 'personal document')}` : ''}, until ${logDay(expiresAt, input.untilDay)}`,
      })
    )
    const url = `${this.mail.appUrl()}/shared/${token}`
    const emailed = await this.mail.send(
      input.recipientEmail,
      linkEmail({
        to: input.recipientEmail,
        recipientName: input.recipientName,
        sharedBy: staffName(caller),
        workspaceName: e.workspace.name,
        engagementName: e.name,
        transactions: items.length,
        months: holds.months,
        url,
        expiresAt,
      })
    )
    return { link: dto(link, null, await this.nameOf(link)), url, emailed }
  }

  /** The engagement's links, newest first, with when each was last opened. Owners only; no line (nothing of a record). */
  async list(caller: Caller, engagementId: string): Promise<SharedLinkDto[]> {
    await this.ownedEngagement(caller, engagementId)
    const links = await this.prisma.shareLink.findMany({
      where: { engagementId, ...tenantWhere(caller) },
      orderBy: { createdAt: 'desc' },
      include: {
        accesses: {
          where: { lastSeenAt: { not: null } },
          orderBy: { lastSeenAt: 'desc' },
          take: 1,
          select: { lastSeenAt: true },
        },
      },
    })
    const names = await this.namesOf(links.map((l) => l.createdById))
    return links.map((l) =>
      dto(l, l.accesses[0]?.lastSeenAt ?? null, names.get(l.createdById) ?? l.createdByEmail)
    )
  }

  /** The link works until the day its owner chose (`parseExtendBody`): the same address keeps working. */
  async extend(
    caller: Caller,
    id: string,
    expiresAt: Date,
    untilDay?: string
  ): Promise<SharedLinkDto> {
    const l = await this.ownedLink(caller, id)
    if (l.turnedOffAt)
      throw new BadRequestException('This link was turned off. To share again, send a new link.')
    const updated = await this.log.change(
      caller,
      (tx) => tx.shareLink.update({ where: { id }, data: { expiresAt } }),
      {
        workspaceId: l.workspaceId!,
        resource: 'engagement',
        subjectId: l.engagementId,
        action: 'update',
        description: `Extended the link shared with ${l.recipientName} (${l.recipientEmail}) until ${logDay(expiresAt, untilDay)}`,
      }
    )
    return dto(updated, await this.lastOpened(caller, id), await this.nameOf(updated))
  }

  /**
   * Emails the person a fresh link (Chow, 2026-12-22): a new token, so the old address stops working at once, and
   * the system setting's days from now. The person and the transactions stay as shared. The address is answered to no one: it
   * goes only in the email.
   */
  async resend(caller: Caller, id: string): Promise<{ link: SharedLinkDto; emailed: boolean }> {
    const l = await this.ownedLink(caller, id)
    if (l.turnedOffAt)
      throw new BadRequestException('This link was turned off. To share again, send a new link.')
    const e = await this.ownedEngagement(caller, l.engagementId)
    this.mailReady()
    const token = newToken()
    const days = await systemValue(this.prisma, 'shared-link-days')
    const expiresAt = new Date(Date.now() + days * DAY_MS)
    const updated = await this.log.change(
      caller,
      (tx) => tx.shareLink.update({ where: { id }, data: { tokenHash: sha256(token), expiresAt } }),
      {
        workspaceId: l.workspaceId!,
        resource: 'engagement',
        subjectId: l.engagementId,
        action: 'update',
        description: `Sent ${l.recipientName} (${l.recipientEmail}) a new link, until ${logDay(expiresAt)}; the old link no longer works`,
      }
    )
    const emailed = await this.mail.send(
      l.recipientEmail,
      linkEmail({
        to: l.recipientEmail,
        recipientName: l.recipientName,
        sharedBy: staffName(caller),
        workspaceName: e.workspace.name,
        engagementName: e.name,
        transactions: Array.isArray(l.items) ? l.items.length : 0,
        months: l.months.length,
        url: `${this.mail.appUrl()}/shared/${token}`,
        expiresAt,
      })
    )
    return {
      link: dto(updated, await this.lastOpened(caller, id), await this.nameOf(updated)),
      emailed,
    }
  }

  /** The link stops working at once, for good. */
  async turnOff(caller: Caller, id: string): Promise<SharedLinkDto> {
    const l = await this.ownedLink(caller, id)
    if (l.turnedOffAt) return dto(l, await this.lastOpened(caller, id), await this.nameOf(l))
    const updated = await this.log.change(
      caller,
      (tx) =>
        tx.shareLink.update({
          where: { id },
          data: { turnedOffAt: new Date(), turnedOffByEmail: staffName(caller) },
        }),
      {
        workspaceId: l.workspaceId!,
        resource: 'engagement',
        subjectId: l.engagementId,
        action: 'update',
        description: `Turned off the link shared with ${l.recipientName} (${l.recipientEmail})`,
      }
    )
    return dto(updated, await this.lastOpened(caller, id), await this.nameOf(updated))
  }

  private async ownedLink(caller: Caller, id: string) {
    const l = await this.prisma.shareLink.findFirst({ where: { id, ...tenantWhere(caller) } })
    if (!l) throw new NotFoundException()
    if (!workspaceRole(caller, l.workspaceId!, ['owner'])) throw new NotFoundException()
    return l
  }

  /** Who made each link, by their name in the app; their email when they have none. */
  private async namesOf(ids: string[]): Promise<Map<string, string>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, displayName: true },
    })
    return new Map(
      users.filter((u) => u.displayName?.trim()).map((u) => [u.id, u.displayName!.trim()])
    )
  }

  private async nameOf(l: ShareLink): Promise<string> {
    return (await this.namesOf([l.createdById])).get(l.createdById) ?? l.createdByEmail
  }

  private async lastOpened(caller: Caller, linkId: string): Promise<Date | null> {
    const a = await this.prisma.shareLinkAccess.findFirst({
      where: { linkId, lastSeenAt: { not: null }, ...tenantWhere(caller) },
      orderBy: { lastSeenAt: 'desc' },
      select: { lastSeenAt: true },
    })
    return a?.lastSeenAt ?? null
  }
}

/** The day written to the access log: the owner's own picked day when sent with an offset, else Eastern time like the email. */
const logDay = (d: Date, picked?: string) =>
  picked ?? d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

export function dto(
  l: ShareLink,
  lastOpenedAt: Date | null,
  createdByName: string = l.createdByEmail
): SharedLinkDto {
  return {
    id: l.id,
    kind: l.kind as SharedLinkKind,
    months: l.months,
    engagementId: l.engagementId,
    recipientName: l.recipientName,
    recipientEmail: l.recipientEmail,
    from: l.dateFrom.toISOString().slice(0, 10),
    to: l.dateTo.toISOString().slice(0, 10),
    transactions: Array.isArray(l.items) ? l.items.length : 0,
    items: Array.isArray(l.items) ? (l.items as unknown as SharedItemSnapshot[]) : [],
    personalDocuments: l.personalDocuments,
    createdByEmail: l.createdByEmail,
    createdByName,
    createdAt: l.createdAt.toISOString(),
    expiresAt: l.expiresAt.toISOString(),
    turnedOffAt: l.turnedOffAt?.toISOString() ?? null,
    lastOpenedAt: lastOpenedAt?.toISOString() ?? null,
  }
}
