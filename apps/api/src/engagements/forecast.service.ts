import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  EXPLANATION_MAX,
  WRITE_ROLES,
  awardForecast,
  cents,
  type AwardFunds,
  type ExplanationMonth,
  type ForecastData,
  type ForecastTransaction,
  type ForecastWatch,
  type ReportLine,
} from '@ad/types'
import type { Prisma } from '@prisma/client'
import { ChecksService } from '../checks/checks.service'
import { AccessLogService } from '../core/access-log.service'
import { tenantWhere, workspaceRole, type Caller } from '../core/caller'
import { monthName } from '../core/changes'
import { PrismaService } from '../prisma/prisma.service'
import { countsOnBudget, participantPaySpend, payrollCovers } from '../reports/report-lines'
import { withCurrentAmounts } from './budget-current'

/** The months a forecast counts: closed or submitted, never a draft (owner's decision, 2026-12-14). */
const COUNTED = ['closed', 'submitted']

type EngagementRow = Prisma.EngagementGetPayload<{
  include: { workspace: { select: { name: true } }; budgetLines: true }
}>
/** An engagement on the Overview and the Every award view, with who keeps its books (#90). */
type WritableRow = EngagementRow & { accountant: { id: string; email: string | null } | null }

/**
 * Burn rate and forecast (#97): each budget line's spending in the closed and submitted months, counted as the month
 * pages count it (a books' payroll row the match covers stops counting; the participants' payments count on the line
 * that holds their pay). Owners and bookkeepers only: an auditor never sees a forecast (owner's decision, 2026-12-14).
 */
@Injectable()
export class ForecastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService,
    private readonly checks: ChecksService
  ) {}

  /** The engagement, when the caller owns or keeps the books of its workspace; else 404. */
  private async engagement(caller: Caller, engagementId: string) {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      include: { workspace: { select: { name: true } }, budgetLines: true },
    })
    if (!c || c.workspaceId == null || !workspaceRole(caller, c.workspaceId, WRITE_ROLES))
      throw new NotFoundException()
    return c
  }

  /** The forecast page: one line in the access log when it is opened. */
  async get(caller: Caller, engagementId: string): Promise<ForecastData> {
    const c = await this.engagement(caller, engagementId)
    const [data] = await this.data([c], true)
    data.explain = await this.explainOf(c)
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
    const withLines = await this.writable(caller)
    // Totals only, every engagement at once: four queries in all, however many engagements there are.
    const all = await this.data(withLines, false)
    return withLines.map((c, i) => {
      const d = all[i]
      const f = awardForecast(d)
      const firstOut =
        f.lines
          .filter((l) => l.runsOut)
          .sort((a, b) => a.runsOut!.localeCompare(b.runsOut!))
          .map((l) => ({ name: l.name, runsOut: l.runsOut! }))[0] ?? null
      const firstUnder =
        f.lines
          .filter((l) => l.status === 'under')
          .sort((a, b) => (b.left ?? 0) - (a.left ?? 0))
          .map((l) => ({ name: l.name, left: l.left ?? 0 }))[0] ?? null
      return {
        engagementId: c.id,
        name: c.name,
        workspaceId: c.workspaceId!,
        notReady: f.notReady,
        counted: d.counted.length,
        total: f.total,
        firstOut,
        firstUnder,
      }
    })
  }

  /**
   * The Funds and budgets page (#90): each award's approved budget and what each counted month spent, the lines added
   * up. Totals only, no transaction, so it writes no line, as the Overview's list does.
   */
  async funds(caller: Caller): Promise<AwardFunds[]> {
    // A proposal has nothing to spend yet: only awards (#90).
    const rows = (await this.writable(caller)).filter((c) => c.status !== 'proposed')
    const byId = new Map(rows.map((c) => [c.id, c]))
    const all = await this.data(rows, false)
    return all.map((d) => ({
      engagementId: d.engagement.id,
      name: d.engagement.name,
      number: byId.get(d.engagement.id)?.number ?? null,
      accountant: byId.get(d.engagement.id)?.accountant ?? null,
      periodStart: d.engagement.periodStart,
      periodEnd: d.engagement.periodEnd,
      budget: cents(d.lines.reduce((t, l) => t + l.budget, 0)),
      counted: d.counted,
      spent: d.counted.map((_, i) => cents(d.lines.reduce((t, l) => t + l.byMonth[i], 0))),
    }))
  }

  /** The engagements with a budget that the caller owns or keeps the books of, not closed or lost. */
  private async writable(caller: Caller): Promise<WritableRow[]> {
    const writable = caller.memberships
      .filter((m) => (WRITE_ROLES as readonly string[]).includes(m.role))
      .map((m) => m.workspaceId)
    if (!writable.length) return []
    const rows = await this.prisma.engagement.findMany({
      where: { workspaceId: { in: writable }, status: { notIn: ['closed', 'lost'] } },
      include: {
        workspace: { select: { name: true } },
        budgetLines: true,
        accountant: { select: { id: true, email: true } },
      },
      orderBy: { name: 'asc' },
    })
    return rows.filter((c) => c.budgetLines.length)
  }

  /**
   * Each engagement's counted months and its lines' spending in them, in four queries for all of them. With
   * `transactions`, also the rows behind the spending (the page); without, totals only (the Overview).
   */
  private async data(rows: EngagementRow[], transactions: boolean): Promise<ForecastData[]> {
    if (!rows.length) return []
    const lines = await withCurrentAmounts(
      this.prisma,
      rows.flatMap((c) => c.budgetLines)
    )
    const months = await this.prisma.monthlyReport.findMany({
      where: {
        OR: rows.map((c) => ({
          engagementId: c.id,
          status: { in: COUNTED },
          // Only the award period's months: a grace-period transaction is filed in its first or last month (#92).
          ...(c.periodStart && c.periodEnd
            ? { period: { gte: ym(c.periodStart), lte: ym(c.periodEnd) } }
            : {}),
        })),
      },
      select: { id: true, period: true, engagementId: true },
      orderBy: { period: 'asc' },
    })
    const ids = months.map((m) => m.id)
    const [expenses, wex] = await Promise.all([
      this.prisma.expense.findMany({
        where: { monthlyReportId: { in: ids } },
        select: {
          id: true,
          monthlyReportId: true,
          allocatedAmount: true,
          budgetLineId: true,
          payrollKey: true,
          payrollKind: true,
          ...(transactions
            ? {
                itemNumber: true,
                date: true,
                vendor: true,
                memo: true,
                account: true,
                _count: { select: { documents: true } },
              }
            : {}),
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
    const group = <T extends { monthlyReportId: string }>(list: T[]) => {
      const out = new Map<string, T[]>()
      for (const x of list) {
        const month = out.get(x.monthlyReportId)
        if (month) month.push(x)
        else out.set(x.monthlyReportId, [x])
      }
      return out
    }
    const expensesOf = group(expenses)
    const paymentsOf = group(wex)
    const covers = payrollCovers(
      expenses,
      new Map(months.map((m) => [m.id, paymentsOf.get(m.id)?.length ?? 0]))
    )
    return rows.map((c) => {
      const own = lines
        .filter((l) => l.engagementId === c.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
      const counted = months.filter((m) => m.engagementId === c.id)
      const list: ForecastTransaction[] = []
      const byMonth = new Map(own.map((l) => [l.id, counted.map(() => 0)]))
      counted.forEach((m, i) => {
        for (const e of expensesOf.get(m.id) ?? []) {
          // An expense on no budget line counts on none, as on the month page, so it is not listed either.
          const row = e.budgetLineId ? byMonth.get(e.budgetLineId) : undefined
          if (!row || !countsOnBudget(e, covers.get(m.id))) continue
          const amount = Number(e.allocatedAmount)
          row[i] += amount
          if (transactions)
            list.push({
              key: e.id,
              kind: 'expense',
              reportId: m.id,
              period: m.period,
              itemNumber: e.itemNumber!,
              date: e.date!.toISOString().slice(0, 10),
              vendor: e.vendor!,
              description: e.memo ?? e.account ?? '',
              budgetLineId: e.budgetLineId,
              amount,
              files: e._count!.documents,
              payroll: !!e.payrollKey || !!e.payrollKind,
            })
        }
        // The participants' payments are their pay: one row a month, on the line that holds it, and no names (personal).
        const pay = paymentsOf.get(m.id) ?? []
        const total = pay.reduce((t, w) => t + Number(w.grossAmount), 0)
        const [spend] = participantPaySpend(own, total)
        const row = spend && byMonth.get(spend.budgetLineId)
        if (!spend || !row) return
        row[i] += total
        if (transactions) {
          const last = pay.reduce(
            (d, w) => (w.payPeriodEnd > d ? w.payPeriodEnd : d),
            pay[0].payPeriodEnd
          )
          list.push({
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
            payroll: true,
          })
        }
      })
      return {
        engagement: {
          id: c.id,
          name: c.name,
          workspaceId: c.workspaceId!,
          workspaceName: c.workspace.name,
          periodStart: c.periodStart ? c.periodStart.toISOString().slice(0, 10) : null,
          periodEnd: c.periodEnd ? c.periodEnd.toISOString().slice(0, 10) : null,
        },
        counted: counted.map((m) => m.period),
        lines: own.map((l) => ({
          id: l.id,
          name: l.name,
          reportLine: l.reportLine as ReportLine,
          budget: cents(Number(l.amount)),
          byMonth: (byMonth.get(l.id) ?? []).map(cents),
        })),
        transactions: list,
        explain: null,
      }
    })
  }

  /** The latest counted month: the explanations are written for it (#115). */
  private async latestMonths(c: EngagementRow) {
    return this.prisma.monthlyReport.findMany({
      where: {
        engagementId: c.id,
        status: { in: COUNTED },
        ...(c.periodStart && c.periodEnd
          ? { period: { gte: ym(c.periodStart), lte: ym(c.periodEnd) } }
          : {}),
      },
      select: {
        id: true,
        period: true,
        status: true,
        explanations: {
          select: {
            budgetLineId: true,
            text: true,
            confirmedAt: true,
            confirmedByEmail: true,
          },
        },
      },
      orderBy: { period: 'desc' },
      take: 1,
    })
  }

  /**
   * Each budget line's explanation for the latest counted month (#115). A line with nothing written shows the app's
   * draft on the page (`draftExplanation`), worked out there from the transactions.
   */
  private async explainOf(c: EngagementRow): Promise<ExplanationMonth | null> {
    const [month] = await this.latestMonths(c)
    if (!month) return null
    const lines = [...c.budgetLines].sort((a, b) => a.sortOrder - b.sortOrder)
    return {
      reportId: month.id,
      period: month.period,
      editable: month.status === 'closed',
      lines: lines.map((l) => {
        const own = month.explanations.find((x) => x.budgetLineId === l.id)
        return {
          budgetLineId: l.id,
          text: own?.text ?? null,
          confirmedAt: own?.confirmedAt?.toISOString() ?? null,
          confirmedBy: own?.confirmedByEmail ?? null,
        }
      }),
    }
  }

  /** The latest counted month, when its explanations can still change: closed, not submitted. */
  private async editableMonth(c: EngagementRow) {
    const [month] = await this.latestMonths(c)
    if (!month)
      throw new ConflictException('No month is closed yet, so there is nothing to explain.')
    if (month.status !== 'closed')
      throw new ConflictException(
        `${monthName(month.period)} is submitted, so its explanations stay as they were printed on its form.`
      )
    return month
  }

  /**
   * A person writes, edits or confirms a line's explanation for the latest counted month: it is confirmed in their
   * name, and prints on that month's form. Returns the month's explanations as they now stand.
   */
  async saveExplanation(
    caller: Caller,
    engagementId: string,
    budgetLineId: string,
    text: string
  ): Promise<ExplanationMonth> {
    const c = await this.engagement(caller, engagementId)
    const line = c.budgetLines.find((l) => l.id === budgetLineId)
    if (!line) throw new NotFoundException()
    const clean = text.trim()
    if (!clean) throw new BadRequestException('Write the explanation first.')
    if (clean.length > EXPLANATION_MAX)
      throw new BadRequestException(
        `An explanation is at most ${EXPLANATION_MAX.toLocaleString('en-US')} characters.`
      )
    const month = await this.editableMonth(c)
    const was = month.explanations.find((x) => x.budgetLineId === line.id)
    const verb = was ? 'Changed the explanation of' : 'Explained'
    const by = caller.email ?? caller.displayName
    await this.log.change(
      caller,
      async (tx) => {
        const data = {
          text: clean,
          confirmedAt: new Date(),
          confirmedByEmail: by,
        }
        await tx.budgetLineExplanation.upsert({
          where: {
            monthlyReportId_budgetLineId: { monthlyReportId: month.id, budgetLineId: line.id },
          },
          create: { monthlyReportId: month.id, budgetLineId: line.id, ...data },
          update: data,
        })
        return { workspaceId: c.workspaceId! }
      },
      {
        workspaceId: c.workspaceId!,
        resource: 'report',
        subjectId: month.id,
        action: 'update',
        description: `${verb} ${line.name} for ${monthName(month.period)} on the burn rate page`,
        changes: [{ field: 'Explanation' }],
      }
    )
    await this.checks.refresh(month.id)
    return (await this.explainOf(c))!
  }
}

/** A date's month, 'YYYY-MM'. */
const ym = (d: Date) => d.toISOString().slice(0, 7)
