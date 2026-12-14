import { Injectable, NotFoundException } from '@nestjs/common'
import {
  WRITE_ROLES,
  awardForecast,
  type ForecastData,
  type ForecastTransaction,
  type ForecastWatch,
  type ReportLine,
} from '@ad/types'
import type { Prisma } from '@prisma/client'
import { AccessLogService } from '../core/access-log.service'
import { tenantWhere, workspaceRole, type Caller } from '../core/caller'
import { PrismaService } from '../prisma/prisma.service'
import { countsOnBudget, participantPaySpend, payrollCovers } from '../reports/report-lines'
import { withCurrentAmounts } from './budget-current'

/** The months a forecast counts: closed or submitted, never a draft (owner's decision, 2026-12-14). */
const COUNTED = ['closed', 'submitted']

type EngagementRow = Prisma.EngagementGetPayload<{
  include: { workspace: { select: { name: true } }; budgetLines: true }
}>

/**
 * Burn rate and forecast (#97): each budget line's spending in the closed and submitted months, counted as the month
 * pages count it (a books' payroll row the match covers stops counting; the participants' payments count on the line
 * that holds their pay). Owners and bookkeepers only: an auditor never sees a forecast (owner's decision, 2026-12-14).
 */
@Injectable()
export class ForecastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService
  ) {}

  /** The forecast page: one line in the access log when it is opened. */
  async get(caller: Caller, engagementId: string): Promise<ForecastData> {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      include: { workspace: { select: { name: true } }, budgetLines: true },
    })
    if (!c || c.workspaceId == null || !workspaceRole(caller, c.workspaceId, WRITE_ROLES))
      throw new NotFoundException()
    const data = await this.data(c)
    await this.log.log(caller, {
      workspaceId: c.workspaceId,
      resource: 'engagement',
      subjectId: c.id,
      action: 'read',
      description: `Viewed the burn rate and forecast of ${c.name}: ${data.counted.length} counted month${data.counted.length === 1 ? '' : 's'}, ${data.transactions.length} transaction${data.transactions.length === 1 ? '' : 's'}`,
    })
    return data
  }

  /**
   * The Overview's list: every engagement the caller owns or keeps the books of, with its whole-award forecast. Totals
   * only, no transaction, so it writes no line.
   */
  async watch(caller: Caller): Promise<ForecastWatch[]> {
    const writable = caller.memberships
      .filter((m) => (WRITE_ROLES as readonly string[]).includes(m.role))
      .map((m) => m.workspaceId)
    if (!writable.length) return []
    const rows = await this.prisma.engagement.findMany({
      where: { workspaceId: { in: writable }, status: { not: 'closed' } },
      include: { workspace: { select: { name: true } }, budgetLines: true },
      orderBy: { name: 'asc' },
    })
    const out: ForecastWatch[] = []
    for (const c of rows) {
      if (!c.budgetLines.length) continue
      const d = await this.data(c)
      const f = awardForecast(d)
      const firstOut =
        f.lines
          .filter((l) => l.runsOut)
          .sort((a, b) => a.runsOut!.localeCompare(b.runsOut!))
          .map((l) => ({ name: l.name, runsOut: l.runsOut! }))[0] ?? null
      out.push({
        engagementId: c.id,
        name: c.name,
        workspaceId: c.workspaceId!,
        notReady: f.notReady,
        counted: d.counted.length,
        total: f.total,
        firstOut,
      })
    }
    return out
  }

  private async data(c: EngagementRow): Promise<ForecastData> {
    const lines = [...(await withCurrentAmounts(this.prisma, c.budgetLines))].sort(
      (a, b) => a.sortOrder - b.sortOrder
    )
    const months = await this.prisma.monthlyReport.findMany({
      where: { engagementId: c.id, status: { in: COUNTED } },
      select: { id: true, period: true },
      orderBy: { period: 'asc' },
    })
    const ids = months.map((m) => m.id)
    const [expenses, wex] = await Promise.all([
      this.prisma.expense.findMany({
        where: { monthlyReportId: { in: ids } },
        select: {
          id: true,
          monthlyReportId: true,
          itemNumber: true,
          date: true,
          vendor: true,
          memo: true,
          account: true,
          allocatedAmount: true,
          budgetLineId: true,
          payrollKey: true,
          payrollKind: true,
          _count: { select: { documents: true } },
        },
        orderBy: [{ date: 'asc' }, { itemNumber: 'asc' }],
      }),
      this.prisma.wexPayment.findMany({
        where: { monthlyReportId: { in: ids } },
        select: {
          monthlyReportId: true,
          grossAmount: true,
          payPeriodEnd: true,
          _count: { select: { documents: true } },
        },
      }),
    ])
    const paymentsOf = new Map<string, typeof wex>()
    for (const w of wex)
      paymentsOf.set(w.monthlyReportId, [...(paymentsOf.get(w.monthlyReportId) ?? []), w])
    const covers = payrollCovers(
      expenses,
      new Map(months.map((m) => [m.id, paymentsOf.get(m.id)?.length ?? 0]))
    )
    const transactions: ForecastTransaction[] = []
    const byMonth = new Map(lines.map((l) => [l.id, months.map(() => 0)]))
    const add = (lineId: string | null, i: number, amount: number) => {
      const row = lineId ? byMonth.get(lineId) : undefined
      if (row) row[i] += amount
    }
    months.forEach((m, i) => {
      for (const e of expenses) {
        if (e.monthlyReportId !== m.id || !countsOnBudget(e, covers.get(m.id))) continue
        const amount = Number(e.allocatedAmount)
        add(e.budgetLineId, i, amount)
        transactions.push({
          key: e.id,
          kind: 'expense',
          reportId: m.id,
          period: m.period,
          itemNumber: e.itemNumber,
          date: e.date.toISOString().slice(0, 10),
          vendor: e.vendor,
          description: e.memo ?? e.account ?? '',
          budgetLineId: e.budgetLineId,
          amount,
          files: e._count.documents,
        })
      }
      // The participants' payments are their pay: one row a month, on the line that holds it, and no names (personal).
      const pay = paymentsOf.get(m.id) ?? []
      const total = pay.reduce((t, w) => t + Number(w.grossAmount), 0)
      const [spend] = participantPaySpend(lines, total)
      if (spend) {
        add(spend.budgetLineId, i, total)
        const last = pay.reduce(
          (d, w) => (w.payPeriodEnd > d ? w.payPeriodEnd : d),
          pay[0].payPeriodEnd
        )
        transactions.push({
          key: `pay:${m.id}`,
          kind: 'participant-pay',
          reportId: m.id,
          period: m.period,
          itemNumber: null,
          date: last.toISOString().slice(0, 10),
          vendor: 'Participants',
          description: `Participants' pay, ${pay.length} payment${pay.length === 1 ? '' : 's'}`,
          budgetLineId: spend.budgetLineId,
          amount: total,
          files: pay.reduce((t, w) => t + w._count.documents, 0),
        })
      }
    })
    const cents = (n: number) => Math.round(n * 100) / 100 + 0
    return {
      engagement: {
        id: c.id,
        name: c.name,
        workspaceId: c.workspaceId!,
        workspaceName: c.workspace.name,
        periodStart: c.periodStart ? c.periodStart.toISOString().slice(0, 10) : null,
        periodEnd: c.periodEnd ? c.periodEnd.toISOString().slice(0, 10) : null,
      },
      counted: months.map((m) => m.period),
      lines: lines.map((l) => ({
        id: l.id,
        name: l.name,
        reportLine: l.reportLine as ReportLine,
        budget: cents(Number(l.amount)),
        byMonth: (byMonth.get(l.id) ?? []).map(cents),
      })),
      transactions,
    }
  }
}
