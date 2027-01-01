import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  EXPLANATION_MAX,
  WRITE_ROLES,
  awardForecast,
  cents,
  evenPaceShare,
  planToDate,
  evenPlan,
  scalePlan,
  spendPlanProblem,
  type AwardFunds,
  type EngagementStatus,
  type ExplanationMonth,
  type ForecastData,
  type ForecastTransaction,
  type ForecastWatch,
  type ReportLine,
  type SpendPlanData,
} from '@ad/types'
import { Prisma } from '@prisma/client'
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

  /**
   * The forecast page: one line in the access log when it is opened. `again` is the page fetching it after the person's
   * own change, no second read where their own line is on file.
   */
  async get(
    caller: Caller,
    engagementId: string,
    reportId?: string,
    again = false
  ): Promise<ForecastData> {
    const c = await this.engagement(caller, engagementId)
    const [data] = await this.data([c], true)
    data.explain = await this.explainOf(c, reportId)
    const read = { resource: 'engagement', subjectId: c.id, action: 'read' } as const
    const words = `Viewed the burn rate and forecast of ${c.name}: `
    if (again && (await this.log.recentReads(caller, [c.workspaceId!], read, words)).size)
      return data
    await this.log.log(caller, {
      workspaceId: c.workspaceId,
      ...read,
      description: `${words}${data.counted.length} counted month${data.counted.length === 1 ? '' : 's'}, ${data.transactions.length} transaction${data.transactions.length === 1 ? '' : 's'}`,
    })
    return data
  }

  /**
   * The burn down on a funder link's page (#237): the same forecast from the submitted months alone, whatever the
   * link's months (Chow, 2026-12-23), with no transaction. The link's page checks who reads and writes the line.
   */
  async submittedOnly(
    engagementId: string,
    workspaceId: string
  ): Promise<Pick<ForecastData, 'engagement' | 'counted' | 'lines'> | null> {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, workspaceId },
      include: { workspace: { select: { name: true } }, budgetLines: true },
    })
    if (!c?.budgetLines.length) return null
    const [{ engagement, counted, lines }] = await this.data([c], false, ['submitted'])
    return { engagement, counted, lines }
  }

  /**
   * The Overview's list: every engagement the caller owns or keeps the books of, with its whole-award forecast. Totals
   * only, no transaction, so it writes no line.
   */
  async watch(caller: Caller): Promise<ForecastWatch[]> {
    const withLines = await this.writable(caller, ['closed', 'lost'])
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
   * A workspace's Budgets tab (#90), that workspace's awards only: each award's approved budget and what each counted
   * month spent, the lines added up, and each line over every month. Totals only, no transaction, so it writes no line,
   * as the Overview's list does.
   */
  async funds(caller: Caller, workspaceId: string): Promise<AwardFunds[]> {
    if (!workspaceRole(caller, workspaceId, WRITE_ROLES)) throw new NotFoundException()
    // A proposal has nothing to spend yet: only awards (#90). A closed one keeps its spending in view.
    const rows = await this.writable(caller, ['proposed', 'lost'], workspaceId)
    const byId = new Map(rows.map((c) => [c.id, c]))
    const all = await this.data(rows, false)
    return all.map((d) => ({
      engagementId: d.engagement.id,
      name: d.engagement.name,
      number: byId.get(d.engagement.id)?.number ?? null,
      closed: byId.get(d.engagement.id)?.status === 'closed',
      periodStart: d.engagement.periodStart,
      periodEnd: d.engagement.periodEnd,
      budget: cents(d.lines.reduce((t, l) => t + l.budget, 0)),
      counted: d.counted,
      spent: d.counted.map((_, i) => cents(d.lines.reduce((t, l) => t + l.byMonth[i], 0))),
      open: d.open,
      openSpent: d.open?.map((_, i) =>
        cents(d.lines.reduce((t, l) => t + (l.openByMonth?.[i] ?? 0), 0))
      ),
      lines: d.lines.map((l) => ({
        id: l.id,
        name: l.name,
        budget: l.budget,
        spent: cents([...l.byMonth, ...(l.openByMonth ?? [])].reduce((t, n) => t + n, 0)),
      })),
      planned: plannedOf(d),
    }))
  }

  /** The engagements with a budget that the caller owns or keeps the books of, but for those statuses; one workspace's. */
  private async writable(
    caller: Caller,
    but: EngagementStatus[],
    only?: string
  ): Promise<EngagementRow[]> {
    const writable = caller.memberships
      .filter((m) => (WRITE_ROLES as readonly string[]).includes(m.role))
      .filter((m) => !only || m.workspaceId === only)
      .map((m) => m.workspaceId)
    if (!writable.length) return []
    const rows = await this.prisma.engagement.findMany({
      where: { workspaceId: { in: writable }, status: { notIn: but } },
      include: {
        workspace: { select: { name: true } },
        budgetLines: true,
      },
      orderBy: { name: 'asc' },
    })
    return rows.filter((c) => c.budgetLines.length)
  }

  /**
   * Each engagement's counted and open months and its lines' spending in them, in four queries for all of them. With
   * `transactions`, also the rows behind the spending (the page); without, totals only (the Overview).
   */
  private async data(
    rows: EngagementRow[],
    transactions: boolean,
    statuses?: string[]
  ): Promise<ForecastData[]> {
    if (!rows.length) return []
    const lines = await withCurrentAmounts(
      this.prisma,
      rows.flatMap((c) => c.budgetLines)
    )
    const months = await this.prisma.monthlyReport.findMany({
      where: {
        OR: rows.map((c) => ({
          engagementId: c.id,
          ...(statuses ? { status: { in: statuses } } : {}),
          // Only the award period's months: a grace-period transaction is filed in its first or last month (#92).
          ...(c.periodStart && c.periodEnd
            ? { period: { gte: ym(c.periodStart), lte: ym(c.periodEnd) } }
            : {}),
        })),
      },
      select: { id: true, period: true, engagementId: true, status: true },
      orderBy: { period: 'asc' },
    })
    const ids = months.map((m) => m.id)
    const [expenses, wex, plans] = await Promise.all([
      this.prisma.expense.findMany({
        where: { monthlyReportId: { in: ids } },
        select: {
          id: true,
          monthlyReportId: true,
          allocatedAmount: true,
          budgetLineId: true,
          payrollKey: true,
          payrollKind: true,
          excludedFromGrant: true,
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
      this.prisma.spendPlan.findMany({ where: { budgetLineId: { in: lines.map((l) => l.id) } } }),
    ])
    const planOf = new Map(plans.map((p) => [p.budgetLineId, p]))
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
      const mine = months.filter((m) => m.engagementId === c.id)
      const isOpen = mine.map((m) => m.status === 'draft')
      const list: ForecastTransaction[] = []
      const byMonth = new Map(own.map((l) => [l.id, mine.map(() => 0)]))
      mine.forEach((m, i) => {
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
        counted: mine.filter((_, i) => !isOpen[i]).map((m) => m.period),
        open: mine.filter((_, i) => isOpen[i]).map((m) => m.period),
        lines: own.map((l) => ({
          id: l.id,
          name: l.name,
          reportLine: l.reportLine as ReportLine,
          budget: cents(Number(l.amount)),
          byMonth: byMonth
            .get(l.id)!
            .filter((_, i) => !isOpen[i])
            .map(cents),
          openByMonth: byMonth
            .get(l.id)!
            .filter((_, i) => isOpen[i])
            .map(cents),
          plan: planData(planOf.get(l.id), c, cents(Number(l.amount))),
        })),
        transactions: list,
        explain: null,
      }
    })
  }

  /**
   * The month whose explanations the page shows (#115): the one asked for (the month page's Explain button), else the
   * oldest closed month not yet submitted, else the latest counted month (read only). Each closed month is explained
   * for itself, so closing a later one never strands an earlier one.
   */
  private async explainMonth(c: EngagementRow, reportId?: string) {
    const months = await this.prisma.monthlyReport.findMany({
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
      orderBy: { period: 'asc' },
    })
    return (
      (reportId && months.find((m) => m.id === reportId)) ||
      months.find((m) => m.status === 'closed') ||
      months[months.length - 1] ||
      null
    )
  }

  /**
   * Each budget line's explanation for the month the page shows (#115). A line with nothing written shows the app's
   * draft on the page (`draftExplanation`), worked out there from the transactions up to that month.
   */
  private async explainOf(c: EngagementRow, reportId?: string): Promise<ExplanationMonth | null> {
    const month = await this.explainMonth(c, reportId)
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

  /**
   * A person saves a budget line's spend plan in its popup on the Budget tab (#233): what they expect to spend in each
   * month of the award. It may total more or less than the approved amount (the forecast says so), but the closed months
   * keep what the plan already said for them. One row a line, changed in place. Returns the page as it now stands.
   *
   * `seen` is what the page was opened with: the approved amount it planned against, and when the plan it loaded was
   * saved (null: none). Either changed meanwhile, and the save is refused in words (#233 review), never a silent
   * overwrite of someone else's plan.
   */
  async savePlan(
    caller: Caller,
    engagementId: string,
    budgetLineId: string,
    months: Record<string, number>,
    seen?: { total?: number; savedAt?: string | null }
  ): Promise<ForecastData> {
    const c = await this.engagement(caller, engagementId)
    const found = c.budgetLines.find((l) => l.id === budgetLineId)
    if (!found) throw new NotFoundException()
    if (!c.periodStart || !c.periodEnd)
      throw new BadRequestException(
        "Add the award's start and end dates to the engagement before setting a plan."
      )
    const [line] = await withCurrentAmounts(this.prisma, [found])
    const budget = cents(Number(line.amount))
    if (seen?.total !== undefined && cents(seen.total) !== budget)
      throw new ConflictException(
        `The approved amount changed to $${budget.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} since you opened this plan. Open it again to plan the new amount.`
      )
    // The closed months keep what the plan already said for them (#233): the saved plan's, else an even spread.
    const [now] = await this.data([c], false)
    const current = now.lines.find((l) => l.id === line.id)?.plan
    const problem = spendPlanProblem(months, ym(c.periodStart), ym(c.periodEnd), {
      lastCounted: now.counted[now.counted.length - 1] ?? null,
      amounts: current?.amounts ?? evenPlan(ym(c.periodStart), ym(c.periodEnd), budget),
    })
    if (problem) throw new BadRequestException(problem)
    // Staff are named by their email, never a display name.
    const by = caller.email
    if (!by) throw new ForbiddenException('Your account has no email address to save this in.')
    const had = await this.prisma.spendPlan.findUnique({ where: { budgetLineId: line.id } })
    const meanwhile = new ConflictException(
      'Someone saved this plan meanwhile. Open it again to see theirs before changing it.'
    )
    try {
      await this.log.change(
        caller,
        async (tx) => {
          if (seen?.savedAt !== undefined) {
            const now = await tx.spendPlan.findUnique({
              where: { budgetLineId: line.id },
              select: { savedAt: true },
            })
            if ((now?.savedAt.toISOString() ?? null) !== seen.savedAt) throw meanwhile
          }
          const data = { months, total: budget, savedAt: new Date(), savedByEmail: by }
          await tx.spendPlan.upsert({
            where: { budgetLineId: line.id },
            create: { budgetLineId: line.id, ...data },
            update: data,
          })
          return { workspaceId: c.workspaceId! }
        },
        {
          workspaceId: c.workspaceId!,
          resource: 'engagement',
          subjectId: c.id,
          action: had ? 'update' : 'create',
          description: `Saved the spend plan for ${line.name} on the Budget tab`,
          changes: [{ field: 'Spend plan' }],
        }
      )
    } catch (err) {
      // Two first plans for one line at the same moment: the second meets the one-plan-a-line rule. Not a server fault.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw meanwhile
      throw err
    }
    return this.page(c)
  }

  /** A person removes a line's spend plan (#233): its forecast runs at its burn rate again. Returns the page as it now stands. */
  async removePlan(
    caller: Caller,
    engagementId: string,
    budgetLineId: string
  ): Promise<ForecastData> {
    const c = await this.engagement(caller, engagementId)
    const line = c.budgetLines.find((l) => l.id === budgetLineId)
    if (!line) throw new NotFoundException()
    await this.log.change(
      caller,
      async (tx) => {
        const { count } = await tx.spendPlan.deleteMany({ where: { budgetLineId: line.id } })
        if (!count) throw new NotFoundException()
        return { workspaceId: c.workspaceId! }
      },
      {
        workspaceId: c.workspaceId!,
        resource: 'engagement',
        subjectId: c.id,
        action: 'delete',
        description: `Removed the spend plan for ${line.name} on the Budget tab`,
        changes: [{ field: 'Spend plan' }],
      }
    )
    return this.page(c)
  }

  /** The forecast page after the person's own change: no second read line (actions return the updated data). */
  private async page(c: EngagementRow): Promise<ForecastData> {
    const [data] = await this.data([c], true)
    data.explain = await this.explainOf(c)
    return data
  }

  /** The month the person was explaining, when its explanations can still change: closed, not submitted. */
  private async editableMonth(c: EngagementRow, reportId: string) {
    const month = await this.explainMonth(c, reportId)
    if (!month || month.id !== reportId) throw new NotFoundException()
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
    reportId: string,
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
    const month = await this.editableMonth(c, reportId)
    const was = month.explanations.find((x) => x.budgetLineId === line.id)
    const verb = was ? 'Changed the explanation of' : 'Explained'
    // Staff are named by their email, never a display name.
    const by = caller.email
    if (!by) throw new ForbiddenException('Your account has no email address to confirm this in.')
    await this.log
      .change(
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
      .catch((e: unknown) => {
        // Submitted between reading it and saving: the database keeps what printed (its trigger locks the month).
        if (isCheckViolation(e))
          throw new ConflictException(
            `${monthName(month.period)} was just submitted, so its explanations stay as they were printed on its form.`
          )
        throw e
      })
    await this.checks.refresh(month.id)
    return (await this.explainOf(c, month.id))!
  }
}

/** A check the database keeps (a trigger's, SQLSTATE 23514) refused the change. */
const isCheckViolation = (e: unknown) =>
  (e instanceof Prisma.PrismaClientKnownRequestError &&
    (e.meta as { code?: unknown } | undefined)?.code === '23514') ||
  ((e instanceof Prisma.PrismaClientKnownRequestError ||
    e instanceof Prisma.PrismaClientUnknownRequestError) &&
    /\b23514\b/.test(e.message))

/** A saved spend plan over the award as it is today (#233); null without one, or without the award's dates. */
function planData(
  row:
    | { months: Prisma.JsonValue; total: Prisma.Decimal; savedAt: Date; savedByEmail: string }
    | undefined,
  c: { periodStart: Date | null; periodEnd: Date | null },
  budget: number
): SpendPlanData | null {
  if (!row || !c.periodStart || !c.periodEnd) return null
  const saved = row.months && typeof row.months === 'object' && !Array.isArray(row.months)
  const scaled = scalePlan(
    saved ? (row.months as Record<string, number>) : {},
    Number(row.total),
    ym(c.periodStart),
    ym(c.periodEnd),
    budget
  )
  return scaled && { ...scaled, savedAt: row.savedAt.toISOString(), savedBy: row.savedByEmail }
}

/**
 * Where an award should be by its last counted month when a line has a spend plan (#233): each planned line's plan to
 * date, the others at an even pace. Null when no line has a plan or no month is counted.
 */
function plannedOf(d: ForecastData): number | null {
  const start = d.engagement.periodStart
  const end = d.engagement.periodEnd
  const last = d.counted[d.counted.length - 1]
  if (!start || !end || !last || !d.lines.some((l) => l.plan)) return null
  return cents(
    d.lines.reduce(
      (t, l) =>
        t + (l.plan ? planToDate(l.plan, last) : l.budget * evenPaceShare(start, end, last)),
      0
    )
  )
}

/** A date's month, 'YYYY-MM'. */
const ym = (d: Date) => d.toISOString().slice(0, 7)
