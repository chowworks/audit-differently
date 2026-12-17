import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  AWARD_STATE_LABELS,
  ENGAGEMENT_KIND_LABELS,
  WRITE_ROLES,
  awardState,
  type AwardListSettings,
  type EngagementKind,
  type EngagementStatus,
  type SavedAwardView,
} from '@ad/types'
import * as ExcelJS from 'exceljs'
import { AccessLogService } from '../core/access-log.service'
import { workspaceRole, type Caller } from '../core/caller'
import { PrismaService } from '../prisma/prisma.service'

/** How many views a person keeps, and how many awards one export takes. */
const MAX_VIEWS = 30
const MAX_EXPORT = 2000

/**
 * The award list (#89): a person's own saved views, and its Excel export. Owners and bookkeepers: the list is a
 * working screen, which an auditor never sees (#186).
 */
@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService
  ) {}

  async views(caller: Caller): Promise<SavedAwardView[]> {
    const rows = await this.prisma.savedAwardView.findMany({
      where: { userId: caller.userId },
      orderBy: { createdAt: 'asc' },
    })
    return rows.map((v) => ({
      id: v.id,
      name: v.name,
      settings: v.settings as AwardListSettings,
    }))
  }

  /** Saves a view under a name; a name already used is replaced, so "Save this view" again keeps one. */
  async saveView(
    caller: Caller,
    name: string,
    settings: AwardListSettings
  ): Promise<SavedAwardView> {
    const n = name.trim()
    if (!n || n.length > 60) throw new BadRequestException('Name the view in 1 to 60 characters')
    const clean = cleanSettings(settings)
    const existing = await this.prisma.savedAwardView.findFirst({
      where: { userId: caller.userId, name: n },
    })
    if (
      !existing &&
      (await this.prisma.savedAwardView.count({ where: { userId: caller.userId } })) >= MAX_VIEWS
    )
      throw new BadRequestException(`Keep at most ${MAX_VIEWS} views; remove one first`)
    // A person's own preference, holding no award data: nothing for a workspace's access log.
    const row = await this.prisma.$transaction(async (tx) => {
      if (existing) await tx.savedAwardView.delete({ where: { id: existing.id } })
      return tx.savedAwardView.create({
        data: { userId: caller.userId, name: n, settings: clean as object },
      })
    })
    return { id: row.id, name: row.name, settings: clean }
  }

  async removeView(caller: Caller, id: string): Promise<void> {
    const r = await this.prisma.savedAwardView.deleteMany({ where: { id, userId: caller.userId } })
    if (!r.count) throw new NotFoundException()
  }

  /**
   * The awards shown, as an Excel file, in the list's order and with the list's columns: one export line in each
   * workspace they come from. `missing`, when the list shows its Missing column, is each award's count as the list
   * worked it out, in the order of `ids` (the server does not walk the workflow the screen does).
   */
  async export(caller: Caller, ids: string[], today: string, missing?: number[]): Promise<Buffer> {
    if (!ids.length || ids.length > MAX_EXPORT)
      throw new BadRequestException(`Export 1 to ${MAX_EXPORT} awards`)
    if (
      missing &&
      (missing.length !== ids.length || missing.some((n) => !Number.isInteger(n) || n < 0))
    )
      throw new BadRequestException('Give one missing count, a whole number, for each award')
    const missingOf = new Map(ids.map((id, i) => [id, missing?.[i]]))
    const writable = caller.memberships
      .filter((m) => workspaceRole(caller, m.workspaceId, WRITE_ROLES))
      .map((m) => m.workspaceId)
    if (!writable.length) throw new NotFoundException()
    const rows = await this.prisma.engagement.findMany({
      where: { id: { in: ids }, workspaceId: { in: writable } },
      include: {
        accountant: {
          select: { email: true, memberships: { select: { workspaceId: true, role: true } } },
        },
      },
    })
    if (!rows.length) throw new NotFoundException()
    const order = new Map(ids.map((id, i) => [id, i]))
    rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    const book = new ExcelJS.Workbook()
    const sheet = book.addWorksheet('Awards', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: 'ID', key: 'id', width: 16 },
      { header: 'Status', key: 'state', width: 15 },
      { header: 'Title', key: 'name', width: 36 },
      { header: 'Class', key: 'kind', width: 22 },
      { header: 'Funder', key: 'funder', width: 28 },
      { header: 'Accountant', key: 'accountant', width: 28 },
      { header: 'Start', key: 'start', width: 12 },
      { header: 'End', key: 'end', width: 12 },
      { header: 'Amount', key: 'amount', width: 16, style: { numFmt: '$#,##0.00' } },
      ...(missing ? [{ header: 'Missing', key: 'missing', width: 10 }] : []),
    ]
    sheet.getRow(1).font = { bold: true }
    for (const c of rows) {
      const keeper = c.accountant?.memberships.some(
        (m) => m.workspaceId === c.workspaceId && (m.role === 'owner' || m.role === 'bookkeeper')
      )
        ? c.accountant!.email
        : null
      const amount = c.awardAmount ?? c.requestedAmount
      sheet.addRow({
        id: c.number ?? '',
        state:
          AWARD_STATE_LABELS[
            awardState(
              {
                status: c.status as EngagementStatus,
                periodEnd: c.periodEnd ? c.periodEnd.toISOString() : null,
              },
              today
            )
          ],
        // Text, never a formula: a name the team typed could begin with "=".
        name: text(c.name),
        kind: ENGAGEMENT_KIND_LABELS[c.kind as EngagementKind] ?? c.kind,
        funder: text(c.funder ?? ''),
        accountant: keeper ?? 'Unassigned',
        start: c.periodStart ? c.periodStart.toISOString().slice(0, 10) : '',
        end: c.periodEnd ? c.periodEnd.toISOString().slice(0, 10) : '',
        amount: amount == null ? null : Number(amount),
        ...(missing && { missing: missingOf.get(c.id) }),
      })
    }
    const byWorkspace = new Map<string, number>()
    for (const c of rows) byWorkspace.set(c.workspaceId, (byWorkspace.get(c.workspaceId) ?? 0) + 1)
    for (const [workspaceId, n] of byWorkspace)
      await this.log.log(caller, {
        workspaceId,
        resource: 'export',
        subjectId: null,
        action: 'export',
        description: `Exported the award list to Excel: ${n} award${n === 1 ? '' : 's'}`,
      })
    return Buffer.from(await book.xlsx.writeBuffer())
  }
}

/** A cell's text kept as text: one starting like a formula gets a leading apostrophe. */
const text = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v)

/** Only the settings the list knows, each a short string: a view never stores anything else. */
function cleanSettings(s: AwardListSettings | null | undefined): AwardListSettings {
  const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : undefined)
  const out: AwardListSettings = {}
  if (!s || typeof s !== 'object') return out
  if (str(s.tab, 40)) out.tab = str(s.tab, 40)
  if (str(s.tile, 40)) out.tile = str(s.tile, 40)
  if (str(s.award)) out.award = str(s.award)
  if (str(s.accountant, 60)) out.accountant = str(s.accountant, 60)
  if (str(s.search)) out.search = str(s.search)
  if (s.filters && typeof s.filters === 'object') {
    const f: Record<string, string[]> = {}
    for (const [k, v] of Object.entries(s.filters).slice(0, 20))
      if (Array.isArray(v))
        f[k.slice(0, 40)] = v
          .filter((x) => typeof x === 'string')
          .slice(0, 50)
          .map((x) => x.slice(0, 200))
    out.filters = f
  }
  if (s.sort && typeof s.sort.key === 'string')
    out.sort = { key: s.sort.key.slice(0, 40), desc: s.sort.desc === true }
  return out
}
