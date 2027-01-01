import { Prisma } from '@prisma/client'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common'
import type { ExpenseInput, WexPaymentInput } from '@ad/types'
import { member, OTHER, scoped, stranger, W } from '../core/testing/callers'
import { expectNoneOf, fakeLog } from '../core/testing/log'
import { StagedFile } from '../documents/staged-file'
import { linkCaller } from '../shared-links/shared-view.service'
import { payProved, ReportsService } from './reports.service'

/** The gates on a month: members read it, owners and bookkeepers change a draft, nobody else sees it. */
const report = (status = 'draft') => ({
  id: 'r-1',
  workspaceId: W,
  engagementId: 'e-1',
  period: '2026-09',
  status,
  dueDate: new Date('2026-10-12T00:00:00Z'),
  submittedAt: null,
  preparedByName: null,
  authorizedByName: null,
  authorizedAt: null,
  comments: null,
  closingNote: null,
  sentBackReason: null,
  sentBackAt: null,
  sentBackByEmail: null,
  editsRequestedAt: null,
  editsRequestedByEmail: null,
  editsRequestComment: null,
  isFinal: false,
  engagement: {
    id: 'e-1',
    workspaceId: W,
    kind: 'grant',
    name: 'Coding Pathway',
    number: 'DEMO-1',
    funder: 'Demo Workforce Board',
    periodStart: new Date('2026-07-01T00:00:00Z'),
    periodEnd: new Date('2027-06-30T00:00:00Z'),
    tags: [],
    reportDueDay: 12,
    awardAmount: 125000,
    workspace: {
      id: W,
      name: 'Riverbend Youth Services',
      tagTypes: [
        {
          key: 'funding-source',
          label: 'Funding source',
          appliesTo: ['engagement', 'expense', 'payroll', 'participant'],
          values: [
            { key: 'youth-workforce-fund', label: 'Youth Workforce Fund' },
            { key: 'adult-training-fund', label: 'Adult Training Fund' },
          ],
        },
        {
          key: 'age-group',
          label: 'Age group',
          appliesTo: ['payroll', 'participant'],
          values: [{ key: 'under-18', label: 'Under 18' }],
        },
      ],
    },
    eligibilityItems: [],
    reportTo: null,
    preparerName: null,
    preparerOrganization: null,
    authorizerName: null,
    authorizerOrganization: null,
    budgetLines: [
      {
        id: 'bl-acct',
        payroll: [],
        name: 'Accounting',
        reportLine: 'program-costs',
        amount: 6000,
        sortOrder: 0,
      },
      {
        id: 'bl-staff',
        payroll: [],
        name: 'Personnel',
        reportLine: 'staff-salaries',
        amount: 18000,
        sortOrder: 1,
      },
    ],
    participants: [
      {
        id: 'p-1',
        participantId: '900001',
        displayName: 'Jordan Sample',
        enrollmentStatus: 'new',
        currentStatus: 'active',
        documents: [],
      },
    ],
  },
  expenses: [],
  wexPayments: [],
  checks: [],
  reopenings: [] as Record<string, unknown>[],
})

/** A signed copy of the September report, uploaded at `at`. */
const signedCopy = (id: string, at: string) => ({
  ...document(id, W, 'signed-report'),
  engagementId: 'e-1',
  period: '2026-09',
  uploadedAt: new Date(at),
})

/** The month's signed copies on file, as the month's page and a reopening read them. */
function signedOnFile(prisma: { document: { findMany: jest.Mock } }, docs: object[]) {
  prisma.document.findMany.mockImplementation(async (args?: { where?: { kind?: string } }) =>
    args?.where?.kind === 'signed-report' ? docs : [document('d-1', W)]
  )
}

const document = (id: string, workspaceId: string, kind = 'invoice') => ({
  id,
  workspaceId,
  kind,
  sensitivity: 'financial',
  fileName: `${id}.pdf`,
  contentType: 'application/pdf',
  size: 1,
  period: null,
  uploadedAt: new Date('2026-10-01T00:00:00Z'),
})

/** Expense 1001 as it is stored: the same values `expense` below sends, so saving `expense` again changes nothing. */
const stored = {
  id: 'x-1',
  workspaceId: W,
  monthlyReportId: 'r-1',
  itemNumber: '1001',
  date: new Date('2026-09-02T00:00:00Z'),
  vendor: 'Ledger & Co.',
  memo: null,
  account: '60701 Accounting Fees',
  totalCost: '100.00',
  allocatedAmount: '50.00',
  allocationType: 'direct',
  allocationNote: null,
  reportLine: 'program-costs',
  budgetLineId: 'bl-acct',
}

function service(status = 'draft', over: Record<string, unknown> = {}) {
  const prisma = {
    // No saved budget modification: every line's current budget is its approved amount (#93).
    budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    // The month as the change's transaction reads it, locked: as loaded, unless a test says it changed meanwhile.
    $queryRaw: jest.fn().mockResolvedValue([{ status, period: '2026-09' }]),
    monthlyReport: {
      ...scoped({ ...report(status), ...over }),
      update: jest.fn(),
      delete: jest.fn(),
    },
    expense: {
      ...scoped(stored),
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'x-2', ...data })),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    expenseDocument: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    wexPayment: {
      ...scoped({ id: 'wx-1', workspaceId: W, monthlyReportId: 'r-1' }),
      // The participants' pay before this month, counted on its budget line.
      groupBy: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'wx-2', ...data })),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    wexPaymentDocument: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    payrollMatchRun: { count: jest.fn().mockResolvedValue(0) },
    document: {
      // Files filed under the month: one, unless a test says the month is empty.
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([document('d-1', W)]),
      // No signed copy on file for the month unless a test says so.
      findFirst: jest.fn(async (args?: { where?: { kind?: string } }) =>
        args?.where?.kind === 'signed-report'
          ? null
          : scoped(
              document('d-1', W),
              document('d-bank', W, 'bank-statement'),
              document('d-other', OTHER)
            ).findFirst(args as never)
      ),
      create: jest.fn(async ({ data }: { data: object }) => ({
        id: 'd-new',
        uploadedAt: new Date('2026-10-02T00:00:00Z'),
        ...data,
      })),
    },
    check: { findMany: jest.fn().mockResolvedValue([]) },
    budgetLineExplanation: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    reportReopening: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: object }) => ({
        id: 'ro-new',
        workspaceId: W,
        ...data,
      })),
    },
  }
  // Only the month's own earlier expenses are read; the fake expense rows are for the id lookups.
  prisma.expense.findMany.mockResolvedValue([])
  const checks = {
    refresh: jest.fn().mockResolvedValue([]),
    monthsNamedBy: jest.fn().mockResolvedValue([]),
    refreshEach: jest.fn().mockResolvedValue(undefined),
  }
  const log = fakeLog(prisma)
  const writes = [
    prisma.monthlyReport.update,
    prisma.expense.create,
    prisma.expense.update,
    prisma.expense.delete,
    prisma.expenseDocument.create,
    prisma.expenseDocument.update,
    prisma.expenseDocument.deleteMany,
    prisma.wexPayment.create,
    prisma.wexPayment.update,
    prisma.wexPaymentDocument.create,
    prisma.wexPaymentDocument.update,
    prisma.document.create,
    prisma.reportReopening.create,
  ]
  return {
    service: new ReportsService(prisma as never, checks as never, log as never),
    checks,
    prisma,
    log,
    writes,
  }
}

/** A bank statement uploaded for expense 1001's proof, staged as POST /documents stages it. */
function staged(engagementId = 'e-1') {
  const storage = {
    upload: jest.fn(),
    delete: jest.fn().mockResolvedValue(undefined),
    getSignedUrl: jest.fn(),
    deleteByPrefix: jest.fn(),
    putFile: jest.fn(),
    read: jest.fn(),
  }
  const file = new StagedFile(
    storage,
    {
      workspaceId: W,
      engagementId,
      period: '2026-09',
      kind: 'bank-statement',
      sensitivity: 'financial',
      fileName: 'Jordan Sample bank.pdf',
      contentType: 'application/pdf',
      size: 3,
      sha256: 'f'.repeat(64),
      storageKey: `${W}/${engagementId}/2026-09/new.pdf`,
      uploadedById: 'u-bookkeeper-ws-1',
    },
    Buffer.from('%PDF')
  )
  return { file, storage }
}

const expense: ExpenseInput = {
  itemNumber: '1001',
  date: '2026-09-02',
  vendor: 'Ledger & Co.',
  account: '60701 Accounting Fees',
  totalCost: 100,
  allocatedAmount: 50,
  allocationType: 'direct',
  budgetLineId: 'bl-acct',
}
const wex: WexPaymentInput = {
  participantId: 'p-1',
  payPeriodStart: '2026-09-07',
  payPeriodEnd: '2026-09-20',
  grossAmount: 280,
}
const closing = {
  approvedBy: 'Sam Whitfield',
  approvedOn: '2026-10-05',
  note: 'Signed off by phone',
}

describe('ReportsService', () => {
  it('answers a member of another workspace with 404 from every route and writes nothing', async () => {
    const { service: s, log, writes } = service('submitted')
    const who = stranger()
    await expect(s.get(who, 'r-1')).rejects.toThrow(NotFoundException)
    await expect(s.addExpense(who, 'r-1', expense)).rejects.toThrow(NotFoundException)
    await expect(s.updateExpense(who, 'x-1', expense)).rejects.toThrow(NotFoundException)
    await expect(s.deleteExpense(who, 'x-1')).rejects.toThrow(NotFoundException)
    await expect(s.attachToExpense(who, 'x-1', 'invoice', 'd-1')).rejects.toThrow(NotFoundException)
    await expect(s.detachFromExpense(who, 'x-1', 'd-1')).rejects.toThrow(NotFoundException)
    await expect(s.addWexPayment(who, 'r-1', wex)).rejects.toThrow(NotFoundException)
    await expect(s.updateWexPayment(who, 'wx-1', wex)).rejects.toThrow(NotFoundException)
    await expect(s.deleteWexPayment(who, 'wx-1')).rejects.toThrow(NotFoundException)
    await expect(s.attachToWex(who, 'wx-1', 'payment', 'd-1')).rejects.toThrow(NotFoundException)
    await expect(s.submit(who, 'r-1')).rejects.toThrow(NotFoundException)
    await expect(s.approveClosing(who, 'r-1', closing)).rejects.toThrow(NotFoundException)
    await expect(s.sendBack(who, 'r-1', 'Wrong rent')).rejects.toThrow(NotFoundException)
    await expect(s.reopen(who, 'r-1', 'Typo')).rejects.toThrow(NotFoundException)
    await expect(s.recheck(who, 'r-1')).rejects.toThrow(NotFoundException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  describe('a cost rule check (#116): Keep it or Fix it, with a comment, changed on its own row', () => {
    const open = {
      id: 'k-1',
      monthlyReportId: 'r-1',
      expenseId: 'x-1',
      code: 'cost-rule',
      subject: 'travel',
      status: 'open',
      expense: { itemNumber: '2118', excludedFromGrant: false },
    }
    function deciding(status = 'draft', found: object | null = open, updated = 1) {
      const t = service(status)
      const check = t.prisma.check as Record<string, jest.Mock>
      check.findFirst = jest.fn().mockResolvedValue(found)
      check.updateMany = jest.fn().mockResolvedValue({ count: updated })
      // No other check of the expense excludes it, unless a test says so.
      check.count = jest.fn().mockResolvedValue(0)
      ;(t.prisma as Record<string, unknown>).user = { findMany: jest.fn().mockResolvedValue([]) }
      return { ...t, check }
    }

    it("keeps it with its comment, in the decider's name, and logs the decision without the comment", async () => {
      const { service: s, check, log } = deciding('closed')
      const who = member('bookkeeper')
      await s.decideCheck(who, 'r-1', 'k-1', {
        decision: 'keep',
        comment: '  Invoice: 2.5 days at $760.  ',
      })
      expect(check.findFirst.mock.calls[0][0].where).toMatchObject({
        id: 'k-1',
        monthlyReportId: 'r-1',
        code: { in: ['cost-rule', 'receipt-amount', 'duplicate-item', 'shares-not-whole'] },
      })
      const write = check.updateMany.mock.calls[0][0]
      // By the expense's open check, whatever its id now: a check of the month meanwhile replaces the row.
      expect(write.where).toEqual({
        monthlyReportId: 'r-1',
        expenseId: 'x-1',
        code: 'cost-rule',
        subject: 'travel',
        status: 'open',
      })
      expect(write.data).toMatchObject({
        status: 'waived',
        resolution: 'Invoice: 2.5 days at $760.',
        resolvedById: who.userId,
      })
      expect(log.entries).toEqual([
        {
          workspaceId: W,
          resource: 'expense',
          subjectId: 'x-1',
          action: 'update',
          description: 'Kept the cost rule check on expense 2118 of September 2026',
          changes: [{ field: 'Decision' }, { field: 'Comment' }],
        },
      ])
      expectNoneOf(log.entries, ['760'])
    })

    function twins(status: string, months: string[], decision: 'keep' | 'exclude' = 'keep') {
      const t = deciding(status, { ...open, code: 'duplicate-item', subject: 'dup:x-1,x-9' })
      t.check.findMany = jest
        .fn()
        .mockResolvedValue(months.map((monthlyReportId) => ({ monthlyReportId })))
      return {
        ...t,
        decide: () =>
          t.service.decideCheck(member('owner'), 'r-1', 'k-1', {
            decision,
            comment: 'Two printings, two invoices.',
          }),
      }
    }

    it('decides the same charged twice check on the other months with it, and says so in the log (#204)', async () => {
      const { check, log, decide } = twins('draft', ['r-3', 'r-1', 'r-2'])
      await decide()
      const where = {
        workspaceId: W,
        code: 'duplicate-item',
        subject: 'dup:x-1,x-9',
        status: 'open',
        source: 'rule',
      }
      // Read before, then only on the months it locked: this month's other copies included.
      expect(check.findMany.mock.calls[0][0].where).toEqual(where)
      expect(check.updateMany.mock.calls[1][0].where).toEqual({
        ...where,
        monthlyReportId: { in: ['r-3', 'r-1', 'r-2'] },
      })
      expect(log.entries[0]!.description).toBe(
        'Kept the charged twice check on expense 2118 of September 2026, and the same check on 2 other months'
      )
    })

    it('takes its turn on every month it changes, always in the same order (#204)', async () => {
      const { prisma, decide } = twins('draft', ['r-3', 'r-1', 'r-2'])
      const raw = prisma.$queryRaw
      raw.mockClear()
      await decide()
      const locked = raw.mock.calls
        .map((c) => c.slice(1).find((v: unknown) => String(v).startsWith('month-checks:')))
        .filter(Boolean)
      expect(locked).toEqual(['month-checks:r-1', 'month-checks:r-2', 'month-checks:r-3'])
    })

    it('decides no copy on Exclude it: it takes only this expense off the grant (#204)', async () => {
      const { check, decide } = twins('draft', ['r-1', 'r-2'], 'exclude')
      await decide()
      expect(check.findMany).not.toHaveBeenCalled()
      expect(check.updateMany).toHaveBeenCalledTimes(1)
    })

    it('carries a changed Keep it to the copies it kept, never to an excluded one (#204)', async () => {
      const kept = {
        ...open,
        code: 'duplicate-item',
        subject: 'dup:x-1,x-9',
        status: 'waived',
        resolvedAt: new Date('2026-10-02'),
      }
      const t = deciding('closed', kept)
      t.check.findMany = jest.fn().mockResolvedValue([{ monthlyReportId: 'r-2' }])
      await t.service.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'keep',
        comment: 'Two printings: both invoices attached.',
      })
      expect(t.check.findMany.mock.calls[0][0].where).toMatchObject({
        code: 'duplicate-item',
        subject: 'dup:x-1,x-9',
        status: { in: ['open', 'waived'] },
      })
      expect(t.check.updateMany).toHaveBeenCalledTimes(2)
      expect(t.check.updateMany.mock.calls[1][0].data).toMatchObject({
        status: 'waived',
        resolution: 'Two printings: both invoices attached.',
      })
    })

    it('keeps the copies on closed and submitted months too (#204)', async () => {
      const { check, decide } = twins('draft', ['r-1', 'r-2'])
      await decide()
      expect(check.findMany.mock.calls[0][0].where).not.toHaveProperty('monthlyReport')
    })

    it('finds no cleared check to decide: it no longer applies (#116)', async () => {
      const { service: s, check } = deciding()
      await s.decideCheck(member('owner'), 'r-1', 'k-1', { decision: 'keep', comment: 'Fine.' })
      expect(check.findFirst.mock.calls[0][0].where).toMatchObject({
        status: { not: 'cleared' },
      })
    })

    it('records Fix it as resolved', async () => {
      const { service: s, check } = deciding()
      await s.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'fix',
        comment: 'Charged $815 a day.',
      })
      expect(check.updateMany.mock.calls[0][0].data.status).toBe('resolved')
    })

    it('excludes it from the grant: the expense is charged nothing, the month is checked again, and the log keeps no amount', async () => {
      const { service: s, check, prisma, checks, log } = deciding()
      const expenses = prisma.expense as Record<string, jest.Mock>
      await s.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'exclude',
        comment: 'Paid from general funds: $340 lunch.',
      })
      expect(check.updateMany.mock.calls[0][0].data.status).toBe('excluded')
      expect(expenses.update).toHaveBeenCalledWith({
        where: { id: 'x-1' },
        data: { excludedFromGrant: true },
      })
      expect(checks.refresh).toHaveBeenCalledWith('r-1')
      expect(log.entries).toEqual([
        expect.objectContaining({
          description:
            'Excluded expense 2118 of September 2026 from the grant on its cost rule check',
          changes: [{ field: 'Decision' }, { field: 'Comment' }, { field: 'Charged to the grant' }],
        }),
      ])
      expectNoneOf(log.entries, ['340', 'general funds'])
    })

    it('brings an excluded expense back to the grant when the decision changes, and only then', async () => {
      const excluded = {
        ...open,
        status: 'excluded',
        resolvedAt: new Date('2026-10-02'),
        expense: { itemNumber: '2118', excludedFromGrant: true },
      }
      const back = deciding('draft', excluded)
      await back.service.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'keep',
        comment: 'The funder approved it after all.',
      })
      expect((back.prisma.expense as Record<string, jest.Mock>).update).toHaveBeenCalledWith({
        where: { id: 'x-1' },
        data: { excludedFromGrant: false },
      })
      expect(back.log.entries[0]).toMatchObject({
        description:
          'Changed the decision on the cost rule check on expense 2118 of September 2026 to Kept',
      })
      // Kept to Fixed: the expense stays charged, nothing to write and nothing more to check.
      const kept = { ...open, status: 'waived', resolvedAt: new Date('2026-10-02') }
      const same = deciding('draft', kept)
      await same.service.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'fix',
        comment: 'Charged the per diem.',
      })
      expect((same.prisma.expense as Record<string, jest.Mock>).update).not.toHaveBeenCalled()
      expect(same.checks.refresh).not.toHaveBeenCalled()
    })

    it('refuses Exclude it, or undoing it, on a locked month, and says a submitted one needs a corrected report', async () => {
      const excluded = {
        ...open,
        status: 'excluded',
        resolvedAt: new Date('2026-10-02'),
        expense: { itemNumber: '2118', excludedFromGrant: true },
      }
      for (const [status, found, decision, words] of [
        ['closed', open, 'exclude', 'then decide again.'],
        ['submitted', open, 'exclude', 'The funder then needs a corrected report.'],
        ['closed', excluded, 'keep', 'then decide again.'],
      ] as const) {
        const { service: s, check, prisma, log } = deciding(status, found)
        await expect(
          s.decideCheck(member('owner'), 'r-1', 'k-1', { decision, comment: 'Ours.' })
        ).rejects.toThrow(words)
        expect(check.updateMany).not.toHaveBeenCalled()
        expect((prisma.expense as Record<string, jest.Mock>).update).not.toHaveBeenCalled()
        expect(log.entries).toEqual([])
      }
    })

    it("finds the expense's open check when the month was checked again since the screen loaded", async () => {
      const { service: s, check } = deciding()
      check.findFirst = jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...open, id: 'k-2' })
      await s.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'keep',
        comment: 'Booking confirmation attached.',
        expenseId: 'x-1',
        code: 'cost-rule',
        subject: 'travel',
      })
      // The same check, never another of the expense's: by its code and what it is about.
      expect(check.findFirst.mock.calls[1][0].where).toMatchObject({
        monthlyReportId: 'r-1',
        expenseId: 'x-1',
        code: 'cost-rule',
        subject: 'travel',
        status: 'open',
      })
      expect(check.updateMany).toHaveBeenCalledTimes(1)
    })

    it('never finds another kind of check of the expense in its place (#204)', async () => {
      const { service: s, check } = deciding()
      check.findFirst = jest.fn().mockResolvedValue(null)
      await expect(
        s.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'keep',
          comment: 'Fine.',
          expenseId: 'x-1',
        })
      ).rejects.toThrow('This check no longer applies')
      // Without the check's code, the cost rule check's screen: looked for as the expense's cost rule check (#116).
      expect(check.findFirst).toHaveBeenCalledTimes(2)
      expect(check.findFirst.mock.calls[1][0].where).toMatchObject({ code: 'cost-rule' })
      await expect(
        s.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'keep',
          comment: 'Fine.',
          expenseId: 'x-1',
          code: 'budget-overrun',
        })
      ).rejects.toThrow('This check no longer applies')
      // A code no one decides: only its id is looked for.
      expect(check.findFirst).toHaveBeenCalledTimes(3)
    })

    it('keeps the expense off the grant while another of its checks still excludes it (#204)', async () => {
      const excluded = {
        ...open,
        code: 'receipt-amount',
        status: 'excluded',
        resolvedAt: new Date('2026-10-02'),
        expense: { itemNumber: '2118', excludedFromGrant: true },
      }
      const t = deciding('draft', excluded)
      t.check.count = jest.fn().mockResolvedValue(1)
      await t.service.decideCheck(member('owner'), 'r-1', 'k-1', {
        decision: 'keep',
        comment: 'The amounts are right.',
      })
      expect((t.prisma.expense as Record<string, jest.Mock>).update).not.toHaveBeenCalled()
      expect(t.checks.refresh).not.toHaveBeenCalled()
    })

    it('says in plain words when the check no longer applies', async () => {
      const { service: s } = deciding('draft', null)
      await expect(
        s.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'keep',
          comment: 'Fine',
          expenseId: 'x-1',
        })
      ).rejects.toThrow("This check no longer applies: the month's checks have changed.")
    })

    it('refuses Fix it on a closed or submitted month, whose expense cannot be changed', async () => {
      for (const status of ['closed', 'submitted']) {
        const { service: s, check, log } = deciding(status)
        await expect(
          s.decideCheck(member('owner'), 'r-1', 'k-1', { decision: 'fix', comment: 'Changed it.' })
        ).rejects.toThrow('Reopen the month to change the expense, then decide again.')
        expect(check.updateMany).not.toHaveBeenCalled()
        expect(log.entries).toEqual([])
      }
    })

    it('takes turns with a check of the month, and refuses Fix it on a month closed meanwhile', async () => {
      const t = deciding('draft')
      const month = t.prisma.monthlyReport as Record<string, jest.Mock>
      const load = month.findFirst.getMockImplementation()!
      // As loaded, a draft; as the decision's transaction reads it, closed by someone else meanwhile.
      month.findFirst = jest
        .fn()
        .mockImplementationOnce(load)
        .mockResolvedValueOnce({ status: 'closed' })
      await expect(
        t.service.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'fix',
          comment: 'Changed it.',
        })
      ).rejects.toThrow('Reopen the month to change the expense, then decide again.')
      const raw = (t.prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw
      expect(raw.mock.calls.some((c) => String(c[1]).startsWith('month-checks:r-1'))).toBe(true)
      expect(t.check.updateMany).not.toHaveBeenCalled()
      expect(t.log.entries).toEqual([])
    })

    it('refuses without a comment, or one too long, and writes nothing', async () => {
      const { service: s, check, log } = deciding()
      await expect(
        s.decideCheck(member('owner'), 'r-1', 'k-1', { decision: 'keep', comment: '   ' })
      ).rejects.toThrow(BadRequestException)
      await expect(
        s.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'keep',
          comment: 'x'.repeat(1001),
        })
      ).rejects.toThrow(BadRequestException)
      expect(check.updateMany).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('lets an auditor decide nothing, and answers another workspace with 404', async () => {
      const { service: s, check } = deciding('submitted')
      await expect(
        s.decideCheck(member('auditor'), 'r-1', 'k-1', { decision: 'keep', comment: 'Fine' })
      ).rejects.toThrow(ForbiddenException)
      await expect(
        s.decideCheck(stranger(), 'r-1', 'k-1', { decision: 'keep', comment: 'Fine' })
      ).rejects.toThrow(NotFoundException)
      expect(check.updateMany).not.toHaveBeenCalled()
    })

    it('answers 404 for a check that is not a cost rule check on this month', async () => {
      const { service: s } = deciding('draft', null)
      await expect(
        s.decideCheck(member('owner'), 'r-1', 'k-9', { decision: 'keep', comment: 'Fine' })
      ).rejects.toThrow(NotFoundException)
    })

    it("changes a decision on its own row, in the new decider's name, and logs the change", async () => {
      const at = new Date('2026-12-28T15:00:00Z')
      const {
        service: s,
        check,
        log,
      } = deciding('submitted', {
        ...open,
        status: 'waived',
        resolvedAt: at,
      })
      const who = member('bookkeeper')
      await s.decideCheck(who, 'r-1', 'k-1', { decision: 'keep', comment: 'Rate sheet attached.' })
      const write = check.updateMany.mock.calls[0][0]
      // By its id and the decision it had: a decided check keeps its row through every later check.
      expect(write.where).toEqual({ id: 'k-1', status: 'waived', resolvedAt: at })
      expect(write.data).toMatchObject({
        status: 'waived',
        resolution: 'Rate sheet attached.',
        resolvedById: who.userId,
      })
      expect(log.entries[0].description).toBe(
        'Changed the decision on the cost rule check on expense 2118 of September 2026 to Kept'
      )
    })

    it('refuses changing a decision to Fix it on a locked month, and says so when changed meanwhile', async () => {
      const locked = deciding('closed', { ...open, status: 'waived', resolvedAt: new Date() })
      await expect(
        locked.service.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'fix',
          comment: 'Changed it.',
        })
      ).rejects.toThrow('Reopen the month to change the expense, then decide again.')
      const changed = deciding('draft', { ...open, status: 'resolved', resolvedAt: new Date() }, 0)
      await expect(
        changed.service.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'keep',
          comment: 'Fine',
        })
      ).rejects.toThrow('Someone changed this decision meanwhile.')
      expect(changed.log.entries).toEqual([])
    })

    it('says so when it was decided meanwhile', async () => {
      const raced = deciding('draft', open, 0)
      await expect(
        raced.service.decideCheck(member('owner'), 'r-1', 'k-1', {
          decision: 'keep',
          comment: 'Fine',
        })
      ).rejects.toThrow(ConflictException)
      expect(raced.log.entries).toEqual([])
    })
  })

  it('names each funder for the printed form, one or several (#96)', async () => {
    const funders = [
      { id: 'f-1', name: 'Demo Workforce Board', percent: 60, amount: 75000 },
      { id: 'f-2', name: 'Demo City Fund', percent: 40, amount: 50000 },
    ]
    const names = async (over: object) =>
      (
        await service('draft', { engagement: { ...report().engagement, ...over } }).service.get(
          member('owner'),
          'r-1'
        )
      ).engagement.funders
    expect(await names({})).toEqual(['Demo Workforce Board'])
    expect(await names({ funders })).toEqual(['Demo Workforce Board', 'Demo City Fund'])
  })

  it('logs the open of a month as one line naming what it lists', async () => {
    const { service: s, log } = service()
    const who = member('owner')
    const detail = await s.get(who, 'r-1')
    expect(detail.documents).toHaveLength(1)
    expect(detail.participants).toHaveLength(1)
    expect(log.entries).toEqual([
      {
        workspaceId: W,
        resource: 'report',
        subjectId: 'r-1',
        action: 'read',
        description: 'Viewed September 2026 of Coding Pathway: 1 document, 1 participant',
      },
    ])
    expectNoneOf(log.entries, ['Jordan', '900001'])
  })

  it('logs opening the month once, and its own refresh only for someone who never opened it', async () => {
    const { service: s, log } = service()
    const owner = member('owner')
    await s.get(owner, 'r-1')
    await s.get(owner, 'r-1', true)
    expect(log.entries).toHaveLength(1)
    await s.get({ ...owner, userId: 'u-other' }, 'r-1', true)
    expect(log.entries).toHaveLength(2)
  })

  it('compares the month’s spending with the current budget: approved plus saved modifications (#93)', async () => {
    const base = report()
    const { service: s, prisma } = service('draft', {
      engagement: {
        ...base.engagement,
        budgetLines: base.engagement.budgetLines.map((b) =>
          b.id === 'bl-acct' ? { ...b, amount: new Prisma.Decimal(6000) } : b
        ),
      },
    })
    prisma.budgetModificationLine.groupBy.mockResolvedValue([
      { budgetLineId: 'bl-acct', _sum: { delta: new Prisma.Decimal(500) } },
    ])
    const detail = await s.get(member('owner'), 'r-1')
    expect(Number(detail.budgetLines.find((b) => b.id === 'bl-acct')!.budget)).toBe(6500)
    // Only saved modifications count; drafts never reach the sum.
    expect(prisma.budgetModificationLine.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ modification: { status: 'saved' } }),
      })
    )
  })

  it("gives an auditor the month's own participants, and only the submitted months in its totals (#185)", async () => {
    const { service: s, prisma } = service('submitted')
    // This month pays no one: no participant for the auditor, the enrolled one for the team.
    expect((await s.get(member('auditor'), 'r-1')).participants).toEqual([])
    const submittedOnly = expect.objectContaining({ status: 'submitted' })
    expect(prisma.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ monthlyReport: submittedOnly }),
      })
    )
    expect(prisma.wexPayment.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { monthlyReport: submittedOnly } })
    )
    const team = service('submitted')
    expect((await team.service.get(member('owner'), 'r-1')).participants).toHaveLength(1)
    expect(team.prisma.expense.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ monthlyReport: submittedOnly }),
      })
    )
  })

  it('lets an auditor read a submitted month and refuses every change, logging nothing for the refusals', async () => {
    const { service: s, log, writes } = service()
    const who = member('auditor')
    expect((await service('submitted').service.get(who, 'r-1')).can).toEqual({
      edit: false,
      close: false,
      sendBack: false,
      requestEdits: false,
      submit: false,
      reopen: false,
      attachSigned: false,
      decide: false,
      readPersonal: true,
      deleteMonth: false,
      seeStaffPayroll: true,
    })
    log.entries.length = 0
    await expect(s.addExpense(who, 'r-1', expense)).rejects.toThrow(ForbiddenException)
    await expect(s.updateExpense(who, 'x-1', expense)).rejects.toThrow(ForbiddenException)
    await expect(s.deleteExpense(who, 'x-1')).rejects.toThrow(ForbiddenException)
    await expect(s.attachToExpense(who, 'x-1', 'invoice', 'd-1')).rejects.toThrow(
      ForbiddenException
    )
    await expect(s.detachFromExpense(who, 'x-1', 'd-1')).rejects.toThrow(ForbiddenException)
    await expect(s.addWexPayment(who, 'r-1', wex)).rejects.toThrow(ForbiddenException)
    await expect(s.updateWexPayment(who, 'wx-1', wex)).rejects.toThrow(ForbiddenException)
    await expect(s.deleteWexPayment(who, 'wx-1')).rejects.toThrow(ForbiddenException)
    await expect(s.attachToWex(who, 'wx-1', 'payment', 'd-1')).rejects.toThrow(ForbiddenException)
    await expect(s.submit(who, 'r-1')).rejects.toThrow(ForbiddenException)
    await expect(s.approveClosing(who, 'r-1', closing)).rejects.toThrow(ForbiddenException)
    await expect(s.recheck(who, 'r-1')).rejects.toThrow(ForbiddenException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  describe('an auditor (#185): the final month, never the work on it', () => {
    const invoice = { ...document('d-inv', W), engagementId: 'e-1', period: '2026-09' }
    const worked = {
      comments: 'Rent looks high',
      closingNote: 'CEO approved by phone',
      sentBackReason: 'Fix the rent',
      sentBackAt: new Date('2026-10-02T00:00:00Z'),
      sentBackByEmail: 'owner@ws-1.example.org',
      editsRequestedAt: new Date('2026-10-03T00:00:00Z'),
      editsRequestedByEmail: 'owner@ws-1.example.org',
      editsRequestComment: 'Check 1001',
      expenses: [{ ...stored, documents: [{ purpose: 'invoice', document: invoice }] }],
      checks: [
        {
          id: 'k-1',
          code: 'missing-proof',
          severity: 'attention',
          source: 'rule',
          message: 'Expense 1001 has no receipt',
          status: 'open',
          expenseId: 'x-1',
          participantId: null,
          wexPaymentId: null,
        },
      ],
    }

    it('finds no draft or closed month, as if it did not exist', async () => {
      for (const status of ['draft', 'closed']) {
        const s = service(status, worked)
        await expect(s.service.get(member('auditor'), 'r-1')).rejects.toThrow(NotFoundException)
        expect(s.log.entries).toEqual([])
        // The team opens it as before.
        expect((await s.service.get(member('owner'), 'r-1')).status).toBe(status)
      }
    })

    it('gets a submitted month without its checks, receipt matching or internal notes, and only the files it cites', async () => {
      const s = service('submitted', worked)
      signedOnFile(s.prisma, [signedCopy('d-signed', '2026-10-07T00:00:00Z')])
      const seen = await s.service.get(member('auditor'), 'r-1')
      expect(seen.checks).toEqual([])
      expect(seen.matching).toEqual({
        receipts: [],
        suggestions: [],
        aiAvailable: false,
        receiptsEmail: null,
      })
      expect(seen).toMatchObject({
        comments: null,
        closingNote: null,
        sentBackReason: null,
        sentBackAt: null,
        sentBackBy: null,
        editsRequestedAt: null,
        editsRequestedBy: null,
        editsRequestComment: null,
      })
      // The expense's invoice and the signed copy: never the workspace's other files.
      expect(seen.documents.map((d) => d.id).sort()).toEqual(['d-inv', 'd-signed'])
      // The month itself is all there.
      expect(seen.expenses.map((e) => e.id)).toEqual(['x-1'])
      expect(seen.signedCopy?.id).toBe('d-signed')

      const owner = await s.service.get(member('owner'), 'r-1')
      expect(owner.checks.map((k) => k.id)).toEqual(['k-1'])
      expect(owner.comments).toBe('Rent looks high')
      expect(owner.editsRequestComment).toBe('Check 1001')
      expect(owner.documents.map((d) => d.id)).toEqual(['d-1'])
    })

    it('loses a submitted month while it is reopened, and gets it back once it is submitted again', async () => {
      const reopened = {
        reopenings: [
          {
            id: 'ro-1',
            reopenedAt: new Date('2026-10-09T00:00:00Z'),
            reopenedByEmail: 'owner@ws-1.example.org',
            reason: 'Rent typo',
            submittedAt: new Date('2026-10-08T00:00:00Z'),
            approvedByName: null,
            approvedAt: null,
            signedDocumentId: null,
          },
        ],
      }
      await expect(
        service('draft', reopened).service.get(member('auditor'), 'r-1')
      ).rejects.toThrow(NotFoundException)
      const again = await service('submitted', reopened).service.get(member('auditor'), 'r-1')
      expect(again.status).toBe('submitted')
    })
  })

  describe('the final report (#187): the submitted months and the records they cite', () => {
    const contract = { ...document('d-contract', W, 'contract'), engagementId: 'e-1', period: null }
    const draftOnly = {
      ...document('d-draft-mod', W, 'contract-modification'),
      engagementId: 'e-1',
      period: null,
      budgetModifications: [{ status: 'draft' }],
    }
    const engagement = {
      id: 'e-1',
      workspaceId: W,
      kind: 'grant',
      name: 'Coding Pathway',
      number: 'DEMO-1',
      funder: 'Demo Workforce Board',
      periodStart: new Date('2026-07-01T00:00:00Z'),
      periodEnd: new Date('2027-06-30T00:00:00Z'),
      awardAmount: 125000,
      workspace: { name: 'Riverbend Youth Services' },
      documents: [contract, draftOnly],
      monthlyReports: [{ id: 'r-1' }],
      waivers: { 'budget-narrative': 'The funder asked for none' },
      eligibilityItems: null,
      participants: [
        {
          id: 'p-1',
          participantId: 'A-104',
          displayName: 'Jordan Demo',
          documents: [{ purpose: 'proof-of-age', document: document('d-age', W, 'eligibility') }],
        },
      ],
    }
    const withEngagement = () => {
      const s = service('submitted', {
        submittedAt: new Date('2026-10-08T00:00:00Z'),
        expenses: [{ ...stored, documents: [] }],
      })
      ;(s.prisma as Record<string, unknown>).engagement = scoped(engagement)
      return s
    }

    it('gives every member the same report: its months, their items and lines, and the records an auditor may open', async () => {
      for (const role of ['auditor', 'bookkeeper', 'owner'] as const) {
        const s = withEngagement()
        const seen = await s.service.finalReport(member(role), 'e-1')
        expect(seen.engagement).toMatchObject({
          id: 'e-1',
          name: 'Coding Pathway',
          awardAmount: 125000,
        })
        expect(seen.months.map((m) => m.period)).toEqual(['2026-09'])
        expect(seen.months[0].expenses.map((e) => e.id)).toEqual(['x-1'])
        expect(seen.months[0].lines.length).toBeGreaterThan(0)
        // Earlier months count only once submitted, whoever reads it, so the team's preview has the auditor's numbers.
        expect(s.prisma.expense.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              monthlyReport: expect.objectContaining({ status: 'submitted' }),
            }),
          })
        )
        // A file only a draft budget modification holds is work in progress, in no one's report.
        expect(seen.records.map((d) => d.id)).toEqual(['d-contract'])
        expect(s.log.entries).toHaveLength(1)
        expect(s.log.entries[0]).toMatchObject({
          resource: 'engagement',
          subjectId: 'e-1',
          action: 'read',
        })
        expect(s.log.entries[0].description).toBe(
          'Viewed the final report of Coding Pathway: 1 submitted month, 1 item, 1 record, 1 participant'
        )
        // The auditor's engagement page is retired for the report (#214): what it listed comes with it.
        expect(seen.waivers).toEqual({ 'budget-narrative': 'The funder asked for none' })
        expect(seen.participants).toEqual([
          {
            id: 'p-1',
            participantId: 'A-104',
            displayName: 'Jordan Demo',
            documents: [
              {
                label: 'Proof of age (birth certificate or state ID)',
                document: expect.objectContaining({ id: 'd-age' }),
              },
            ],
          },
        ])
      }
    })

    it("fills each month's form for a funder link, and for nothing else (#237)", async () => {
      const s = service('submitted', {
        submittedAt: new Date('2026-10-08T00:00:00Z'),
        comments: 'Laptops arrived early',
        expenses: [{ ...stored, documents: [] }],
        explanations: [
          { text: 'Audit billed in September', budgetLine: { name: 'Accounting', sortOrder: 0 } },
        ],
      })
      ;(s.prisma as Record<string, unknown>).engagement = scoped(engagement)
      // $200 on the same line in an earlier month.
      s.prisma.expense.findMany.mockResolvedValue([
        {
          ...stored,
          id: 'x-0',
          monthlyReportId: 'r-0',
          allocatedAmount: '200.00',
          payrollKey: null,
          payrollKind: null,
        },
      ] as never)
      // Read as a link reads it: an auditor of the link's workspace, no person.
      const funder = linkCaller(
        {
          id: 'l-1',
          workspaceId: W,
          recipientName: 'Pat Example',
          recipientEmail: 'pat@example.org',
        } as never,
        'Riverbend Youth Services'
      )
      const [month] = (await s.service.finalReport(funder, 'e-1', { forms: true })).months
      expect(month.form!.lines.find((l) => l.line === 'program-costs')).toMatchObject({
        previouslyBilled: 200,
        billedThisPeriod: 50,
        cumulative: 250,
        budget: 6000,
        remaining: 5750,
      })
      expect(month.form!.comments).toBe('Laptops arrived early')
      expect(month.form!.explanations).toEqual([
        { line: 'Accounting', text: 'Audit billed in September' },
      ])
      const [plain] = (await s.service.finalReport(funder, 'e-1')).months
      expect(plain).not.toHaveProperty('form')
    })

    // Several funders are listed by name under the form's title (#96); their shares and contacts are the team's.
    it("names each funder on a funder link's form, and nothing else of them (#237)", async () => {
      const funders = [
        {
          id: 'f-1',
          name: 'Demo Workforce Board',
          percent: 60,
          amount: 75000,
          contactEmail: 'board@example.org',
        },
        { id: 'f-2', name: 'Demo City Fund', percent: 40, amount: 50000 },
      ]
      const s = service('submitted', {
        engagement: { ...report().engagement, funders, funderContact: 'board@example.org' },
      })
      ;(s.prisma as Record<string, unknown>).engagement = scoped(engagement)
      const [month] = (await s.service.finalReport(member('owner'), 'e-1', { forms: true })).months
      expect(month.form!.engagement.funders).toEqual(['Demo Workforce Board', 'Demo City Fund'])
      expect(JSON.stringify(month.form)).not.toMatch(/board@example\.org|75000|"percent"/)
    })

    it('leaves out a month reopened while the report was being built', async () => {
      const s = service('draft')
      ;(s.prisma as Record<string, unknown>).engagement = scoped(engagement)
      const seen = await s.service.finalReport(member('owner'), 'e-1')
      expect(seen.months).toEqual([])
    })

    it('leaves out a month hidden by monitor row-level security after being reopened mid-report', async () => {
      const s = service('submitted')
      ;(s.prisma as Record<string, unknown>).engagement = scoped(engagement)
      s.prisma.monthlyReport.findFirst.mockResolvedValue(null as never)
      const seen = await s.service.finalReport(member('auditor'), 'e-1', {
        quiet: true,
        forms: true,
      })
      expect(seen.months).toEqual([])
    })

    it('answers a member of another workspace with 404 and logs nothing', async () => {
      const s = withEngagement()
      await expect(s.service.finalReport(stranger(), 'e-1')).rejects.toThrow(NotFoundException)
      expect(s.log.entries).toEqual([])
    })
  })

  it("runs a closed or submitted month's checks again too, for Check again (#116)", async () => {
    for (const status of ['closed', 'submitted']) {
      const { service: s, checks, writes } = service(status)
      await s.recheck(member('owner'), 'r-1')
      expect(checks.refresh).toHaveBeenCalledWith('r-1')
      for (const w of writes) expect(w).not.toHaveBeenCalled()
    }
  })

  it("lets an owner or bookkeeper run a draft's checks again, changing nothing in it", async () => {
    const { service: s, checks, writes } = service()
    await s.recheck(member('bookkeeper'), 'r-1')
    expect(checks.refresh).toHaveBeenCalledWith('r-1')
    for (const w of writes) expect(w).not.toHaveBeenCalled()
  })

  it('lets an auditor neither approve a month-end closing nor send one back', async () => {
    const draft = service()
    await expect(draft.service.approveClosing(member('auditor'), 'r-1', closing)).rejects.toThrow(
      ForbiddenException
    )
    const closed = service('closed')
    // A closed month is not there for an auditor (#185); an owner's view of it offers them nothing either way.
    await expect(closed.service.get(member('auditor'), 'r-1')).rejects.toThrow(NotFoundException)
    expect((await service('submitted').service.get(member('auditor'), 'r-1')).can).toEqual({
      edit: false,
      close: false,
      sendBack: false,
      requestEdits: false,
      submit: false,
      reopen: false,
      attachSigned: false,
      decide: false,
      readPersonal: true,
      deleteMonth: false,
      seeStaffPayroll: true,
    })
    closed.log.entries.length = 0
    await expect(closed.service.sendBack(member('auditor'), 'r-1', 'Wrong rent')).rejects.toThrow(
      ForbiddenException
    )
    await expect(closed.service.submit(member('auditor'), 'r-1')).rejects.toThrow(
      ForbiddenException
    )
    expect(draft.prisma.monthlyReport.update).not.toHaveBeenCalled()
    expect(closed.prisma.monthlyReport.update).not.toHaveBeenCalled()
    expect([...draft.log.entries, ...closed.log.entries]).toEqual([])
  })

  it('offers the signed copy in any status until one is on file, and personal records to owners', async () => {
    const submitted = service('submitted')
    const owner = member('owner')
    expect((await submitted.service.get(owner, 'r-1')).can).toMatchObject({
      edit: false,
      attachSigned: true,
      decide: true,
      readPersonal: true,
      deleteMonth: false,
      seeStaffPayroll: true,
    })
    signedOnFile(submitted.prisma, [signedCopy('d-signed', '2026-10-07T00:00:00Z')])
    const detail = await submitted.service.get(owner, 'r-1')
    expect(detail.can.attachSigned).toBe(false)
    expect(detail.signedCopy?.id).toBe('d-signed')
    expect(submitted.prisma.document.findMany).toHaveBeenCalledWith({
      where: { engagementId: 'e-1', period: '2026-09', kind: 'signed-report' },
    })
  })

  it('lets only an owner approve the month-end closing (#216)', async () => {
    const { service: s, writes, log } = service()
    expect((await s.get(member('owner'), 'r-1')).can.close).toBe(true)
    log.entries.length = 0
    await expect(s.approveClosing(member('bookkeeper'), 'r-1', closing)).rejects.toThrow(
      'Only a workspace owner approves the month-end closing'
    )
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('refuses to submit a month before its month-end closing is approved', async () => {
    const who = member('bookkeeper')
    const draft = service()
    expect((await draft.service.get(who, 'r-1')).can).toEqual({
      edit: true,
      close: false,
      sendBack: false,
      requestEdits: true,
      submit: false,
      reopen: false,
      attachSigned: true,
      decide: true,
      readPersonal: false,
      deleteMonth: false,
      seeStaffPayroll: true,
    })
    draft.log.entries.length = 0
    await expect(draft.service.submit(who, 'r-1')).rejects.toThrow(
      'Approve the month-end closing of September 2026 before submitting it'
    )
    await expect(draft.service.sendBack(who, 'r-1', 'Wrong rent')).rejects.toThrow(
      ConflictException
    )
    for (const w of draft.writes) expect(w).not.toHaveBeenCalled()
    expect(draft.log.entries).toEqual([])
  })

  it('locks the ledger of a month whose closing is approved until it is sent back', async () => {
    const who = member('bookkeeper')
    const closed = service('closed')
    expect((await closed.service.get(who, 'r-1')).can).toEqual({
      edit: false,
      close: false,
      sendBack: true,
      requestEdits: true,
      submit: true,
      reopen: false,
      attachSigned: true,
      decide: true,
      readPersonal: false,
      deleteMonth: false,
      seeStaffPayroll: true,
    })
    closed.log.entries.length = 0
    await expect(closed.service.addExpense(who, 'r-1', expense)).rejects.toThrow(
      'The month-end closing of September 2026 is approved; send it back to change the month'
    )
    await expect(closed.service.approveClosing(member('owner'), 'r-1', closing)).rejects.toThrow(
      ConflictException
    )
    await expect(closed.service.sendBack(who, 'r-1', '  ')).rejects.toThrow(BadRequestException)
    for (const w of closed.writes) expect(w).not.toHaveBeenCalled()
    expect(closed.log.entries).toEqual([])
    await closed.service.sendBack(who, 'r-1', 'Rent for September is the wrong amount')
    expect(closed.prisma.monthlyReport.update).toHaveBeenCalledWith({
      where: { id: 'r-1' },
      data: {
        status: 'draft',
        authorizedByName: null,
        authorizedAt: null,
        closingNote: null,
        sentBackReason: 'Rent for September is the wrong amount',
        sentBackAt: expect.any(Date),
        sentBackByEmail: who.email,
      },
    })
    // Its budget line explanations were written for the numbers as they were: each is confirmed again (#115).
    expect(closed.prisma.budgetLineExplanation.updateMany).toHaveBeenCalledWith({
      where: { monthlyReportId: 'r-1', confirmedAt: { not: null } },
      data: { confirmedAt: null, confirmedByEmail: null },
    })
  })

  it('runs the checks again once the month is closed, so those of a closed month show at once (#115)', async () => {
    const draft = service('draft')
    await draft.service.approveClosing(member('owner'), 'r-1', closing)
    const update = draft.prisma.monthlyReport.update.mock.invocationCallOrder[0]!
    expect(draft.checks.refresh.mock.invocationCallOrder.some((n: number) => n > update)).toBe(true)
  })

  describe('asking for edits', () => {
    it('lets an owner or bookkeeper ask on a draft or a closed month, never an auditor or another workspace', async () => {
      for (const status of ['draft', 'closed']) {
        const s = service(status)
        expect((await s.service.get(member('bookkeeper'), 'r-1')).can.requestEdits).toBe(true)
        // Not there for an auditor at all (#185).
        await expect(s.service.get(member('auditor'), 'r-1')).rejects.toThrow(NotFoundException)
        s.log.entries.length = 0
        await expect(
          s.service.requestEdits(member('auditor'), 'r-1', 'Fix the rent')
        ).rejects.toThrow(ForbiddenException)
        await expect(s.service.requestEdits(stranger(), 'r-1', 'Fix the rent')).rejects.toThrow(
          NotFoundException
        )
        for (const w of s.writes) expect(w).not.toHaveBeenCalled()
        expect(s.log.entries).toEqual([])
      }
    })

    it('needs a comment of at most 500 characters, and refuses a submitted month', async () => {
      const who = member('owner')
      const s = service()
      for (const bad of ['', '   ', undefined, 42, 'x'.repeat(501)])
        await expect(s.service.requestEdits(who, 'r-1', bad)).rejects.toThrow(BadRequestException)
      const sent = service('submitted')
      expect((await sent.service.get(who, 'r-1')).can.requestEdits).toBe(false)
      sent.log.entries.length = 0
      await expect(sent.service.requestEdits(who, 'r-1', 'Fix the rent')).rejects.toThrow(
        ConflictException
      )
      for (const x of [s, sent]) {
        for (const w of x.writes) expect(w).not.toHaveBeenCalled()
        expect(x.log.entries).toEqual([])
      }
    })

    it.each(['owner', 'bookkeeper'] as const)(
      "records the %s's request on a draft without changing its status, logged once with the comment by name",
      async (role) => {
        const who = member(role)
        const s = service()
        const answer = await s.service.requestEdits(who, 'r-1', '  Rent for September is wrong  ')
        expect(answer.id).toBe('r-1')
        expect(s.prisma.monthlyReport.update).toHaveBeenCalledWith({
          where: { id: 'r-1' },
          data: {
            editsRequestedAt: expect.any(Date),
            editsRequestedByEmail: who.email,
            editsRequestComment: 'Rent for September is wrong',
          },
        })
        expect(s.log.entries).toEqual([
          {
            workspaceId: W,
            resource: 'report',
            subjectId: 'r-1',
            action: 'review',
            description: 'Asked for edits on September 2026 of Coding Pathway',
            changes: [
              { field: 'Edits asked for on', before: null, after: expect.any(String) },
              { field: 'Edits asked for by', before: null, after: who.email },
              { field: 'What needs editing' },
            ],
          },
        ])
        expectNoneOf(s.log.entries, ['Rent for September'])
      }
    )

    it('sends a closed month back to a draft with the comment as the reason', async () => {
      const who = member('bookkeeper')
      const s = service('closed', { authorizedByName: 'Sam Whitfield' })
      await s.service.requestEdits(who, 'r-1', 'Rent for September is wrong')
      expect(s.prisma.monthlyReport.update).toHaveBeenCalledWith({
        where: { id: 'r-1' },
        data: {
          status: 'draft',
          authorizedByName: null,
          authorizedAt: null,
          closingNote: null,
          sentBackReason: 'Rent for September is wrong',
          sentBackAt: expect.any(Date),
          sentBackByEmail: who.email,
        },
      })
      expect(s.log.entries).toHaveLength(1)
      expect(s.log.entries[0]).toMatchObject({
        description: 'Sent back the month-end closing of September 2026 for Coding Pathway',
      })
      expectNoneOf(s.log.entries, ['Rent for September', 'Sam Whitfield'])
    })

    it('clears the request when the closing is approved', async () => {
      const s = service('draft', {
        editsRequestedAt: new Date('2026-10-10T00:00:00Z'),
        editsRequestedByEmail: 'owner@example.test',
        editsRequestComment: 'Fix the rent',
      })
      await s.service.approveClosing(member('owner'), 'r-1', closing)
      expect(s.prisma.monthlyReport.update).toHaveBeenCalledWith({
        where: { id: 'r-1' },
        data: expect.objectContaining({
          status: 'closed',
          editsRequestedAt: null,
          editsRequestedByEmail: null,
          editsRequestComment: null,
        }),
      })
    })
  })

  describe('reopening a submitted month to correct it', () => {
    const submitted = () =>
      service('submitted', {
        submittedAt: new Date('2026-10-08T00:00:00Z'),
        preparedByName: 'Pat Preparer',
        authorizedByName: 'Sam Whitfield',
        authorizedAt: new Date('2026-10-05T00:00:00Z'),
        closingNote: 'Signed off by phone',
      })

    it('lets an owner or bookkeeper reopen it, never an auditor', async () => {
      const auditor = submitted()
      expect((await auditor.service.get(member('auditor'), 'r-1')).can.reopen).toBe(false)
      expect((await auditor.service.get(member('bookkeeper'), 'r-1')).can.reopen).toBe(true)
      auditor.log.entries.length = 0
      await expect(auditor.service.reopen(member('auditor'), 'r-1', 'Typo')).rejects.toThrow(
        ForbiddenException
      )
      for (const w of auditor.writes) expect(w).not.toHaveBeenCalled()
      expect(auditor.log.entries).toEqual([])
    })

    it('reopens only a submitted month, and only with a reason of at most 500 characters', async () => {
      const who = member('owner')
      for (const status of ['draft', 'closed']) {
        const other = service(status)
        await expect(other.service.reopen(who, 'r-1', 'Typo')).rejects.toThrow(
          `Only a submitted month can be reopened; September 2026 is ${status}`
        )
        for (const w of other.writes) expect(w).not.toHaveBeenCalled()
        expect(other.log.entries).toEqual([])
      }
      const s = submitted()
      for (const bad of ['', '   ', undefined, 'x'.repeat(501)])
        await expect(s.service.reopen(who, 'r-1', bad as never)).rejects.toThrow(
          BadRequestException
        )
      for (const w of s.writes) expect(w).not.toHaveBeenCalled()
      expect(s.log.entries).toEqual([])
    })

    it.each(['owner', 'bookkeeper'] as const)(
      'lets the %s reopen it as a draft, without its submission or closing, logged once with the reason by name',
      async (role) => {
        const s = submitted()
        const answer = await s.service.reopen(member(role), 'r-1', '  The rent line has a typo  ')
        expect(answer.id).toBe('r-1')
        expect(s.prisma.monthlyReport.update).toHaveBeenCalledWith({
          where: { id: 'r-1' },
          data: {
            status: 'draft',
            submittedAt: null,
            authorizedByName: null,
            authorizedAt: null,
            closingNote: null,
            sentBackReason: null,
            sentBackAt: null,
            sentBackByEmail: null,
          },
        })
        // Every document stays: nothing is detached or removed.
        expect(s.prisma.expenseDocument.deleteMany).not.toHaveBeenCalled()
        expect(s.log.entries).toEqual([
          {
            workspaceId: W,
            resource: 'report',
            subjectId: 'r-1',
            action: 'review',
            description: 'Reopened September 2026 of Coding Pathway to correct it',
            changes: [
              { field: 'Status', before: 'submitted', after: 'draft' },
              { field: 'Submitted on', before: '2026-10-08', after: null },
              { field: 'Approved by' },
              { field: 'Approved on', before: '2026-10-05', after: null },
              { field: 'Note' },
              { field: 'Why it was reopened' },
            ],
          },
        ])
        expectNoneOf(s.log.entries, ['typo', 'Sam Whitfield', 'Signed off'])
      }
    )

    it('keeps what the reopening undid in the same transaction: the submission, the approval and the signed copy', async () => {
      const s = submitted()
      signedOnFile(s.prisma, [signedCopy('d-signed', '2026-10-07T00:00:00Z')])
      const who = member('bookkeeper')
      await s.service.reopen(who, 'r-1', '  The rent line has a typo  ')
      expect(s.prisma.reportReopening.create).toHaveBeenCalledWith({
        data: {
          monthlyReportId: 'r-1',
          reopenedById: who.userId,
          reopenedByEmail: 'bookkeeper@ws-1.example.org',
          reason: 'The rent line has a typo',
          submittedAt: new Date('2026-10-08T00:00:00Z'),
          approvedByName: 'Sam Whitfield',
          approvedAt: new Date('2026-10-05T00:00:00Z'),
          signedDocumentId: 'd-signed',
        },
      })
      // One transaction: the history row, then the month's own change, then its one line.
      expect(s.log.change).toHaveBeenCalledTimes(1)
      expect(s.prisma.reportReopening.create.mock.invocationCallOrder[0]).toBeLessThan(
        s.prisma.monthlyReport.update.mock.invocationCallOrder[0]!
      )
    })

    it('reopens on a transaction the caller holds (the workspace payroll save): checked first, written only there, the same row and line', async () => {
      const plain = submitted()
      await plain.service.reopen(member('owner'), 'r-1', 'Payroll proof added')
      const s = submitted()
      await expect(s.service.reopenWith(member('auditor'), 'r-1', 'x')).rejects.toThrow(
        ForbiddenException
      )
      await expect(s.service.reopenWith(member('owner'), 'r-1', ' ')).rejects.toThrow(
        BadRequestException
      )
      const write = await s.service.reopenWith(member('owner'), 'r-1', 'Payroll proof added')
      expect(s.prisma.monthlyReport.update).not.toHaveBeenCalled()
      expect(s.prisma.reportReopening.create).not.toHaveBeenCalled()
      expect(s.log.entries).toEqual([])
      await write(s.prisma as never)
      expect(s.prisma.monthlyReport.update.mock.calls).toEqual(
        plain.prisma.monthlyReport.update.mock.calls
      )
      expect(s.prisma.reportReopening.create).toHaveBeenCalledTimes(1)
      expect(s.log.change).not.toHaveBeenCalled()
      expect(s.log.entries).toEqual(plain.log.entries)
    })

    it('sends a closed month back on a transaction the caller holds, with the same line', async () => {
      const plain = service('closed')
      await plain.service.sendBack(member('owner'), 'r-1', 'Payroll proof added')
      const s = service('closed')
      await expect(s.service.sendBackWith(member('owner'), 'r-1', '')).rejects.toThrow(
        BadRequestException
      )
      const write = await s.service.sendBackWith(member('owner'), 'r-1', 'Payroll proof added')
      expect(s.prisma.monthlyReport.update).not.toHaveBeenCalled()
      await write(s.prisma as never)
      expect(s.prisma.monthlyReport.update).toHaveBeenCalledWith({
        where: { id: 'r-1' },
        data: expect.objectContaining({ status: 'draft', sentBackReason: 'Payroll proof added' }),
      })
      expect(s.log.entries.map((e) => e.description)).toEqual(
        plain.log.entries.map((e) => e.description)
      )
    })

    it('adds a second row on a second reopening, naming only the signed copy submitted since the first', async () => {
      const first = {
        id: 'ro-1',
        workspaceId: W,
        monthlyReportId: 'r-1',
        reopenedAt: new Date('2026-10-09T00:00:00Z'),
        reopenedByEmail: 'owner@ws-1.example.org',
        reason: 'Rent typo',
        submittedAt: new Date('2026-10-08T00:00:00Z'),
        approvedByName: 'Sam Whitfield',
        approvedAt: new Date('2026-10-05T00:00:00Z'),
        signedDocumentId: 'd-signed',
      }
      const s = service('submitted', {
        submittedAt: new Date('2026-10-12T00:00:00Z'),
        authorizedByName: 'Sam Whitfield',
        authorizedAt: new Date('2026-10-11T00:00:00Z'),
        reopenings: [first],
      })
      s.prisma.reportReopening.findFirst.mockResolvedValue(first)
      signedOnFile(s.prisma, [
        signedCopy('d-signed', '2026-10-07T00:00:00Z'),
        signedCopy('d-signed-2', '2026-10-11T00:00:00Z'),
      ])
      await s.service.reopen(member('owner'), 'r-1', 'Vendor name misspelled')
      expect(s.prisma.reportReopening.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          reason: 'Vendor name misspelled',
          submittedAt: new Date('2026-10-12T00:00:00Z'),
          approvedAt: new Date('2026-10-11T00:00:00Z'),
          signedDocumentId: 'd-signed-2',
        }),
      })
    })

    it('shows every reopening on the month, with its reason, after the month is closed and submitted again', async () => {
      const kept = {
        id: 'ro-1',
        workspaceId: W,
        monthlyReportId: 'r-1',
        reopenedAt: new Date('2026-10-09T00:00:00Z'),
        reopenedByEmail: 'owner@ws-1.example.org',
        reason: 'Rent typo',
        submittedAt: new Date('2026-10-08T00:00:00Z'),
        approvedByName: 'Sam Whitfield',
        approvedAt: new Date('2026-10-05T00:00:00Z'),
        signedDocumentId: 'd-signed',
      }
      for (const status of ['draft', 'closed', 'submitted']) {
        const s = service(status, { reopenings: [kept] })
        signedOnFile(s.prisma, [
          signedCopy('d-signed', '2026-10-07T00:00:00Z'),
          signedCopy('d-signed-2', '2026-10-11T00:00:00Z'),
        ])
        const detail = await s.service.get(member('owner'), 'r-1')
        expect(detail.reopenings).toEqual([
          {
            id: 'ro-1',
            reopenedAt: '2026-10-09T00:00:00.000Z',
            reopenedBy: 'owner@ws-1.example.org',
            reason: 'Rent typo',
            submittedAt: '2026-10-08T00:00:00.000Z',
            approvedByName: 'Sam Whitfield',
            approvedAt: '2026-10-05T00:00:00.000Z',
            signedDocument: expect.objectContaining({ id: 'd-signed' }),
          },
        ])
        // The copy that counts is the one attached after the reopening.
        expect(detail.signedCopy?.id).toBe('d-signed-2')
        // The page's read line names no reason and no approver.
        expectNoneOf(s.log.entries, ['Rent typo', 'Sam Whitfield'])
      }
      // Approving the closing again changes the month's own row only: the history stays.
      const draft = service('draft', { reopenings: [kept] })
      await draft.service.approveClosing(member('owner'), 'r-1', closing)
      expect(draft.prisma.reportReopening.create).not.toHaveBeenCalled()
      expect(draft.prisma.monthlyReport.update.mock.calls[0]![0].data).not.toHaveProperty(
        'reopenReason'
      )
    })

    it('asks for a new signed copy after a reopening, until one newer than the reopening is on file', async () => {
      const kept = {
        id: 'ro-1',
        reopenedAt: new Date('2026-10-09T00:00:00Z'),
        reopenedByEmail: 'owner@ws-1.example.org',
        reason: 'Rent typo',
        submittedAt: new Date('2026-10-08T00:00:00Z'),
        approvedByName: null,
        approvedAt: null,
        signedDocumentId: 'd-signed',
      }
      const s = service('draft', { reopenings: [kept] })
      signedOnFile(s.prisma, [signedCopy('d-signed', '2026-10-07T00:00:00Z')])
      const before = await s.service.get(member('bookkeeper'), 'r-1')
      expect(before.can.attachSigned).toBe(true)
      expect(before.signedCopy).toBeNull()
      signedOnFile(s.prisma, [
        signedCopy('d-signed', '2026-10-07T00:00:00Z'),
        signedCopy('d-signed-2', '2026-10-10T00:00:00Z'),
      ])
      const after = await s.service.get(member('bookkeeper'), 'r-1')
      expect(after.can.attachSigned).toBe(false)
      expect(after.signedCopy?.id).toBe('d-signed-2')
    })
  })

  it('refuses a month-end closing without an approver, with a bad date, or while a check blocks it', async () => {
    const who = member('owner')
    const draft = service()
    await expect(
      draft.service.approveClosing(who, 'r-1', { ...closing, approvedBy: ' ' })
    ).rejects.toThrow(BadRequestException)
    await expect(
      draft.service.approveClosing(who, 'r-1', { ...closing, approvedOn: '2026-02-30' })
    ).rejects.toThrow(BadRequestException)
    await expect(
      draft.service.approveClosing(who, 'r-1', { ...closing, approvedOn: '2999-01-01' })
    ).rejects.toThrow(BadRequestException)
    draft.prisma.check.findMany.mockResolvedValue([
      {
        id: 'k-1',
        code: 'missing-proof',
        severity: 'blocker',
        source: 'rule',
        message: 'Proof missing',
        status: 'open',
        expenseId: 'x-1',
        participantId: null,
        wexPaymentId: null,
      },
    ])
    await expect(draft.service.approveClosing(who, 'r-1', closing)).rejects.toThrow(
      '1 blocking check(s) must be resolved before approving the month-end closing'
    )
    for (const w of draft.writes) expect(w).not.toHaveBeenCalled()
    expect(draft.log.entries).toEqual([])
  })

  it('logs nothing for a refused change: a month no longer a draft, a blocked submit, bad values', async () => {
    const who = member('bookkeeper')
    const submitted = service('submitted')
    await expect(submitted.service.addExpense(who, 'r-1', expense)).rejects.toThrow(
      ConflictException
    )
    await expect(submitted.service.deleteExpense(who, 'x-1')).rejects.toThrow(ConflictException)
    await expect(submitted.service.submit(who, 'r-1')).rejects.toThrow(ConflictException)
    const closed = service('closed')
    closed.prisma.check.findMany.mockResolvedValue([
      {
        id: 'k-1',
        code: 'missing-proof',
        severity: 'blocker',
        source: 'rule',
        message: 'Proof missing',
        status: 'open',
        expenseId: 'x-1',
        participantId: null,
        wexPaymentId: null,
      },
    ])
    await expect(closed.service.submit(who, 'r-1')).rejects.toThrow(
      '1 blocking check(s) must be resolved before submitting'
    )
    const draft = service()
    await expect(
      draft.service.addExpense(who, 'r-1', { ...expense, itemNumber: '<b>1001</b>' })
    ).rejects.toThrow(BadRequestException)
    await expect(draft.service.attachToExpense(who, 'x-1', 'invoice', 'd-other')).rejects.toThrow(
      NotFoundException
    )
    await expect(draft.service.attachToWex(who, 'wx-1', 'payment', 'd-other')).rejects.toThrow(
      NotFoundException
    )
    for (const w of [...submitted.writes, ...closed.writes, ...draft.writes])
      expect(w).not.toHaveBeenCalled()
    expect([...submitted.log.entries, ...closed.log.entries, ...draft.log.entries]).toEqual([])
  })

  it('takes item numbers and accounts as ID-like text only, and explains the rule', async () => {
    const who = member('bookkeeper')
    const { service: s, log } = service()
    const rule = 'may use letters, digits, #, &, ., /, - and spaces, from 1 to 40 characters'
    await expect(
      s.addExpense(who, 'r-1', { ...expense, itemNumber: 'Jordan; 555-01-0000!' })
    ).rejects.toThrow(`Item number ${rule}`)
    await expect(
      s.addExpense(who, 'r-1', { ...expense, account: 'Stipend: J. Doe' })
    ).rejects.toThrow(`Account (general ledger) ${rule}`)
    // A general-ledger name like "69000 G&A" is ID-like (a separate service, so its line is not counted below).
    await expect(
      service().service.addExpense(who, 'r-1', { ...expense, account: '69000 G&A' })
    ).resolves.toBeDefined()
    await expect(
      s.addExpense(who, 'r-1', { ...expense, itemNumber: '1'.repeat(41) })
    ).rejects.toThrow(BadRequestException)
    expect(log.entries).toEqual([])
    // The values the demo seed and the other specs use pass.
    for (const itemNumber of ['RYS-14', 'HTC-2', 'T-1', '1001', 'No. 4/2026 #7'])
      await s.addExpense(who, 'r-1', { ...expense, itemNumber })
    for (const account of ['60701 Accounting Fees', '63103 Salaries - WEX', '62100 Travel'])
      await s.addExpense(who, 'r-1', { ...expense, account })
  })

  it("logs every change once, in the screen's words, with amounts and dates but no participant or vendor names", async () => {
    const who = member('bookkeeper')
    const draft = service()
    // Nothing in the slot when attaching; the attached statement there when detaching.
    draft.prisma.expenseDocument.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ purpose: 'payment' })
    const answers = [
      await draft.service.addExpense(who, 'r-1', { ...expense, memo: 'Classroom rent' }),
      await draft.service.updateExpense(who, 'x-1', {
        ...expense,
        allocatedAmount: 75,
        allocationType: 'usage',
        budgetLineId: 'bl-staff',
      }),
      await draft.service.attachToExpense(who, 'x-1', 'payment', 'd-1'),
      await draft.service.detachFromExpense(who, 'x-1', 'd-1'),
      await draft.service.deleteExpense(who, 'x-1'),
      await draft.service.addWexPayment(who, 'r-1', wex),
      await draft.service.attachToWex(who, 'wx-1', 'timesheet', 'd-1'),
      await draft.service.approveClosing(member('owner'), 'r-1', closing),
    ]
    const closed = service('closed')
    answers.push(await closed.service.sendBack(who, 'r-1', 'Jordan Sample is missing a timesheet'))
    const ready = service('closed')
    answers.push(await ready.service.submit(who, 'r-1'))
    // Each change answers with the month's page, and that answer is not another read.
    for (const a of answers) expect(a.id).toBe('r-1')
    const entries = [...draft.log.entries, ...closed.log.entries, ...ready.log.entries]
    expect(entries.map((e) => [e.resource, e.action, e.description])).toEqual([
      ['expense', 'create', 'Added expense 1001 to September 2026'],
      ['expense', 'update', 'Changed expense 1001 in September 2026'],
      ['expense', 'update', 'Attached evidence of payment to expense 1001'],
      ['expense', 'update', 'Detached evidence of payment from expense 1001'],
      ['expense', 'delete', 'Removed expense 1001 from September 2026'],
      ['report', 'create', 'Added a work-experience payment to September 2026'],
      ['report', 'update', 'Attached timesheet to a work-experience payment in September 2026'],
      ['report', 'review', 'Approved the month-end closing of September 2026 for Coding Pathway'],
      ['report', 'review', 'Sent back the month-end closing of September 2026 for Coding Pathway'],
      ['report', 'submit', 'Submitted September 2026 of Coding Pathway to Demo Workforce Board'],
    ])
    expect(entries.every((e) => e.workspaceId === W)).toBe(true)
    // Amounts, dates and statuses by value, under the form's labels; the vendor, the memo and anything about a
    // participant by name alone.
    expect(entries[0]!.changes).toEqual(
      expect.arrayContaining([
        { field: 'Date', after: '2026-09-02' },
        { field: 'Amount charged to this program', after: '50.00' },
        { field: 'Account (general ledger)', after: '60701 Accounting Fees' },
        { field: 'Allocation', after: 'Direct (all of it)' },
        { field: 'Report line', after: 'Program Costs' },
        { field: 'Budget line', after: 'Accounting' },
        { field: 'Vendor' },
        { field: 'Memo' },
      ])
    )
    expect(entries[1]!.changes).toEqual([
      { field: 'Amount charged to this program', before: '50.00', after: '75.00' },
      { field: 'Allocation', before: 'Direct (all of it)', after: 'Shared, by usage' },
      { field: 'Report line', before: 'Program Costs', after: 'Staff Salaries' },
      { field: 'Budget line', before: 'Accounting', after: 'Personnel' },
    ])
    expect(entries[5]!.changes).toEqual([
      { field: 'Participant' },
      { field: 'Pay period start' },
      { field: 'Pay period end' },
      { field: 'Gross pay' },
    ])
    // The approver is a person and the note and reason are free text: by name alone; the date by value.
    expect(entries[7]!.changes).toEqual([
      { field: 'Status', before: 'draft', after: 'closed' },
      { field: 'Approved by' },
      { field: 'Approved on', before: null, after: '2026-10-05' },
      { field: 'Note' },
    ])
    expect(entries[8]!.changes).toEqual([
      { field: 'Status', before: 'closed', after: 'draft' },
      { field: 'Why it was sent back' },
      { field: 'Sent back on', before: null, after: expect.any(String) },
      { field: 'Sent back by', before: null, after: 'bookkeeper@ws-1.example.org' },
    ])
    expect(entries[9]!.changes).toEqual(
      expect.arrayContaining([
        { field: 'Status', before: 'closed', after: 'submitted' },
        { field: 'Prepared by' },
      ])
    )
    expectNoneOf(entries, [
      'Jordan',
      '900001',
      'p-1',
      'Ledger & Co.',
      'Classroom rent',
      '280',
      'The bookkeeper',
      'Sam Whitfield',
      'Signed off by phone',
      'missing a timesheet',
    ])
  })

  it('no longer takes "Shared, by payroll hours" on a new line, and keeps it on a line saved with it', async () => {
    const { service: s, prisma } = service()
    const byHours = {
      ...expense,
      allocationType: 'payroll' as const,
      allocationNote: '40% of hours',
    }
    await expect(s.addExpense(member('bookkeeper'), 'r-1', byHours)).rejects.toThrow(
      BadRequestException
    )
    await expect(s.updateExpense(member('bookkeeper'), 'x-1', byHours)).rejects.toThrow(
      BadRequestException
    )
    expect(prisma.expense.create).not.toHaveBeenCalled()
    prisma.expense.findFirst.mockResolvedValue({ ...stored, allocationType: 'payroll' })
    await s.updateExpense(member('bookkeeper'), 'x-1', { ...byHours, allocatedAmount: 40 })
    expect(prisma.expense.update).toHaveBeenCalled()
  })

  describe('tags', () => {
    const youth = 'funding-source:youth-workforce-fund'

    it("tags an expense from the workspace's list, logged in the list's words", async () => {
      const { service: s, prisma, log } = service()
      const detail = await s.addExpense(member('bookkeeper'), 'r-1', { ...expense, tags: [youth] })
      expect((prisma.expense.create.mock.calls[0]![0].data as { tags: string[] }).tags).toEqual([
        youth,
      ])
      expect(detail.tagTypes.map((t) => t.label)).toEqual(['Funding source', 'Age group'])
      expect(log.entries[0]!.changes).toEqual(
        expect.arrayContaining([{ field: 'Tags', after: 'Funding source: Youth Workforce Fund' }])
      )
    })

    it('refuses free text, a value of a type that is not for expenses, and a non-list', async () => {
      const { service: s, writes, log } = service()
      const who = member('bookkeeper')
      for (const tags of [
        ['north campus'],
        ['age-group:under-18'],
        ['funding-source:not-a-fund'],
        'x',
      ])
        await expect(
          s.addExpense(who, 'r-1', { ...expense, tags: tags as string[] })
        ).rejects.toThrow(BadRequestException)
      for (const w of writes) expect(w).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('keeps a tag whose value left the list on the record that has it, and leaves tags alone when not sent', async () => {
      const { service: s, prisma } = service()
      const old = { ...stored, tags: ['funding-source:Retired Fund'] }
      prisma.expense.findFirst.mockResolvedValue(old)
      const who = member('bookkeeper')
      await s.updateExpense(who, 'x-1', { ...expense, memo: 'Rent', tags: [...old.tags, youth] })
      expect(prisma.expense.update.mock.calls[0][0].data.tags).toEqual([youth, ...old.tags])
      await s.updateExpense(who, 'x-1', { ...expense, memo: 'Rent again' })
      expect(prisma.expense.update.mock.calls[1][0].data).not.toHaveProperty('tags')
      await expect(
        s.addExpense(who, 'r-1', { ...expense, tags: ['funding-source:Retired Fund'] })
      ).rejects.toThrow(BadRequestException)
    })

    it('refuses a work-experience payment with impossible hours, pay or dates (400), and stores nothing', async () => {
      const { service: s, prisma, log } = service()
      const who = member('bookkeeper')
      for (const bad of [
        { hours: -1 },
        { hours: Number.NaN },
        { hours: 'lots' as unknown as number },
        { grossAmount: 0 },
        { grossAmount: -5 },
        { payPeriodStart: '2026-09-21' },
        { payPeriodEnd: '2026-02-31' },
      ])
        await expect(s.addWexPayment(who, 'r-1', { ...wex, ...bad })).rejects.toThrow(
          BadRequestException
        )
      expect(prisma.wexPayment.create).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
      await s.addWexPayment(who, 'r-1', { ...wex, hours: 0, payPeriodEnd: wex.payPeriodStart })
      expect(prisma.wexPayment.create).toHaveBeenCalledTimes(1)
    })

    it('changes and removes a work-experience payment, each with its line, and logs pay by field', async () => {
      const { service: s, prisma, log } = service()
      const who = member('bookkeeper')
      await s.updateWexPayment(who, 'wx-1', { ...wex, grossAmount: 300 })
      expect(prisma.wexPayment.update.mock.calls[0][0]).toMatchObject({
        where: { id: 'wx-1' },
        data: { grossAmount: '300.00' },
      })
      await s.deleteWexPayment(who, 'wx-1')
      expect(prisma.wexPayment.delete).toHaveBeenCalledWith({ where: { id: 'wx-1' } })
      expect(log.entries.map((e) => [e.action, e.description])).toEqual([
        ['update', 'Changed a work-experience payment in September 2026'],
        ['delete', 'Removed a work-experience payment from September 2026'],
      ])
      await expect(s.updateWexPayment(who, 'wx-1', { ...wex, grossAmount: 0 })).rejects.toThrow(
        BadRequestException
      )
    })

    it("tags a payroll item in its edit and logs the field by name alone: a participant's pay", async () => {
      const { service: s, prisma, log } = service()
      await s.updateWexPayment(member('bookkeeper'), 'wx-1', {
        ...wex,
        tags: ['age-group:under-18'],
      })
      expect(prisma.wexPayment.update.mock.calls[0][0].data.tags).toEqual(['age-group:under-18'])
      expect(log.entries[0]!.changes).toContainEqual({ field: 'Tags' })
      expectNoneOf(log.entries, ['Under 18', 'under-18', 'age-group'])
      await expect(
        s.updateWexPayment(member('bookkeeper'), 'wx-1', { ...wex, tags: ['site:north'] })
      ).rejects.toThrow(BadRequestException)
      expect(prisma.wexPayment.update).toHaveBeenCalledTimes(1)
    })

    it('detaches the proof when the payment names another participant, and says so in the line', async () => {
      const {
        service: s,
        prisma,
        log,
      } = service('draft', {
        engagement: {
          ...report().engagement,
          participants: [
            ...report().engagement.participants,
            { ...report().engagement.participants[0]!, id: 'p-2', displayName: 'Casey Demo' },
          ],
        },
      })
      prisma.wexPayment.findFirst.mockResolvedValue({
        id: 'wx-1',
        workspaceId: W,
        monthlyReportId: 'r-1',
        participantId: 'p-1',
        tags: [],
      } as never)
      prisma.wexPaymentDocument.deleteMany.mockResolvedValueOnce({ count: 3 })
      await s.updateWexPayment(member('bookkeeper'), 'wx-1', { ...wex, participantId: 'p-2' })
      expect(prisma.wexPaymentDocument.deleteMany).toHaveBeenCalledWith({
        where: { wexPaymentId: 'wx-1' },
      })
      // The same person, other pay: the proof stays linked.
      await s.updateWexPayment(member('bookkeeper'), 'wx-1', { ...wex, grossAmount: 300 })
      expect(prisma.wexPaymentDocument.deleteMany).toHaveBeenCalledTimes(1)
      expect(log.entries.map((e) => e.description)).toEqual([
        'Changed a work-experience payment in September 2026; detached its 3 proofs, to be matched again for the participant now named',
        'Changed a work-experience payment in September 2026',
      ])
      expectNoneOf(log.entries, ['Casey', 'Jordan'])
    })

    it('removes no payroll item once the closing was approved meanwhile', async () => {
      const { service: s, prisma, log } = service()
      prisma.$queryRaw.mockResolvedValueOnce([{ status: 'closed', period: '2026-09' }])
      await expect(s.deleteWexPayment(member('owner'), 'wx-1')).rejects.toThrow(
        /month-end closing of September 2026 is approved/
      )
      expect(prisma.wexPayment.delete).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('changes no payroll item in a month whose closing is approved', async () => {
      const { service: s, prisma } = service('closed')
      await expect(
        s.updateWexPayment(member('owner'), 'wx-1', { ...wex, tags: [youth] })
      ).rejects.toThrow(ConflictException)
      await expect(s.deleteWexPayment(member('owner'), 'wx-1')).rejects.toThrow(ConflictException)
      expect(prisma.wexPayment.update).not.toHaveBeenCalled()
      expect(prisma.wexPayment.delete).not.toHaveBeenCalled()
    })
  })

  describe('deleting an empty month', () => {
    const empty = { expenses: [], wexPayments: [], reopenings: [] }

    it('lets an owner delete a draft with nothing in it, and logs it', async () => {
      const { service: s, prisma, log } = service('draft', empty)
      prisma.document.count.mockResolvedValue(0)
      expect((await s.get(member('owner'), 'r-1')).can.deleteMonth).toBe(true)
      expect(await s.deleteEmptyMonth(member('owner'), 'r-1')).toEqual({ engagementId: 'e-1' })
      expect(prisma.monthlyReport.delete).toHaveBeenCalledWith({ where: { id: 'r-1' } })
      expect(log.entries.map((e) => e.description)).toContain(
        'Deleted September 2026, a month with nothing to submit'
      )
    })

    it('refuses a bookkeeper, and a month with a file, a line or a submission behind it', async () => {
      const bookkeeper = service('draft', empty)
      bookkeeper.prisma.document.count.mockResolvedValue(0)
      expect((await bookkeeper.service.get(member('bookkeeper'), 'r-1')).can.deleteMonth).toBe(
        false
      )
      await expect(
        bookkeeper.service.deleteEmptyMonth(member('bookkeeper'), 'r-1')
      ).rejects.toThrow(ForbiddenException)
      const withFile = service('draft', empty)
      await expect(withFile.service.deleteEmptyMonth(member('owner'), 'r-1')).rejects.toThrow(
        /not empty/
      )
      const submitted = service('submitted', empty)
      submitted.prisma.document.count.mockResolvedValue(0)
      await expect(submitted.service.deleteEmptyMonth(member('owner'), 'r-1')).rejects.toThrow(
        ConflictException
      )
      const withLine = service('draft', { ...empty, expenses: [{ id: 'x-1' }] })
      withLine.prisma.document.count.mockResolvedValue(0)
      await expect(withLine.service.deleteEmptyMonth(member('owner'), 'r-1')).rejects.toThrow(
        /not empty/
      )
      for (const x of [bookkeeper, withFile, submitted, withLine])
        expect(x.prisma.monthlyReport.delete).not.toHaveBeenCalled()
    })

    it('checks again inside the delete: a closing approved or an expense added meanwhile refuses it', async () => {
      const closed = service('draft', empty)
      closed.prisma.document.count.mockResolvedValue(0)
      closed.prisma.$queryRaw.mockResolvedValueOnce([{ status: 'closed' }])
      const added = service('draft', empty)
      added.prisma.document.count.mockResolvedValue(0)
      added.prisma.expense.count.mockResolvedValueOnce(1)
      for (const x of [closed, added]) {
        await expect(x.service.deleteEmptyMonth(member('owner'), 'r-1')).rejects.toThrow(
          /not empty/
        )
        expect(x.prisma.monthlyReport.delete).not.toHaveBeenCalled()
        expect(x.log.entries).toEqual([])
      }
      expect(closed.prisma.$queryRaw.mock.calls[0]![0].join('?')).toContain('FOR UPDATE')
    })

    it('refuses while an unsaved payroll match holds staged files for the month', async () => {
      const { service: s, prisma, log } = service('draft', empty)
      prisma.document.count.mockResolvedValue(0)
      prisma.payrollMatchRun.count.mockResolvedValueOnce(1)
      await expect(s.deleteEmptyMonth(member('owner'), 'r-1')).rejects.toThrow(
        /save or discard that match first/
      )
      expect(prisma.monthlyReport.delete).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })
  })

  it('writes nothing and logs nothing for a save with nothing edited', async () => {
    const { service: s, prisma, log } = service()
    const detail = await s.updateExpense(member('bookkeeper'), 'x-1', expense)
    expect(detail.id).toBe('r-1')
    expect(prisma.expense.update).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it("refuses to change or remove a line from the books by hand, and still takes a person's proof on it", async () => {
    const who = member('bookkeeper')
    const { service: s, prisma, log, writes } = service()
    const fromBooks = { ...stored, booksKey: '2026-09:9003:60301:Youth Coding Program:1' }
    prisma.expense.findFirst.mockResolvedValue(fromBooks)
    const words =
      "This line comes from the books: change it in QuickBooks or on the month's expenses"
    await expect(
      s.updateExpense(who, 'x-1', { ...expense, vendor: 'Another vendor' })
    ).rejects.toThrow(new BadRequestException(words))
    await expect(s.deleteExpense(who, 'x-1')).rejects.toThrow(new BadRequestException(words))
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
    await s.attachToExpense(who, 'x-1', 'invoice', 'd-bank')
    expect(prisma.expenseDocument.create).toHaveBeenCalled()
  })

  it('logs nothing when the document is already in that slot, and a move when it is in another', async () => {
    const who = member('bookkeeper')
    const { service: s, prisma, log } = service()
    prisma.expenseDocument.findFirst.mockResolvedValue({ purpose: 'invoice' })
    await s.attachToExpense(who, 'x-1', 'invoice', 'd-bank')
    expect(prisma.expenseDocument.update).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
    await s.attachToExpense(who, 'x-1', 'payment', 'd-bank')
    expect(prisma.expenseDocument.update).toHaveBeenCalledWith({
      where: { expenseId_documentId: { expenseId: 'x-1', documentId: 'd-bank' } },
      // A move clears any marked line and highlights: they belong to the proof it was.
      data: { purpose: 'payment', mark: Prisma.DbNull, marks: [] },
    })
    expect(prisma.expenseDocument.create).not.toHaveBeenCalled()
    prisma.wexPaymentDocument.findFirst.mockResolvedValue({ purpose: 'timesheet' })
    await s.attachToWex(who, 'wx-1', 'timesheet', 'd-bank')
    await s.attachToWex(who, 'wx-1', 'register', 'd-bank')
    expect(log.entries.map((e) => e.description)).toEqual([
      'Moved a bank statement on expense 1001 from invoice to evidence of payment',
      'Moved a bank statement on a work-experience payment in September 2026 from timesheet to payroll register',
    ])
  })

  it('uploads and attaches in one transaction with one line, and the file is never named', async () => {
    const who = member('bookkeeper')
    const { service: s, prisma, log } = service()
    const { file, storage } = staged()
    const detail = await s.attachToExpense(who, 'x-1', 'payment', file)
    expect(detail.id).toBe('r-1')
    expect(storage.upload).toHaveBeenCalledTimes(1)
    expect(prisma.expenseDocument.create).toHaveBeenCalledWith({
      data: { expenseId: 'x-1', documentId: 'd-new', purpose: 'payment' },
    })
    expect(file.row?.id).toBe('d-new')
    expect(log.entries).toEqual([
      {
        workspaceId: W,
        resource: 'expense',
        subjectId: 'x-1',
        action: 'update',
        description:
          'Uploaded a bank statement and attached it to expense 1001 as evidence of payment',
      },
    ])
    expectNoneOf(log.entries, ['Jordan', 'bank.pdf'])
  })

  it('leaves nothing half done when an upload cannot be attached', async () => {
    const who = member('bookkeeper')
    // Filed under another engagement: refused before anything is stored.
    const other = service()
    const wrong = staged('e-9')
    await expect(other.service.attachToExpense(who, 'x-1', 'payment', wrong.file)).rejects.toThrow(
      BadRequestException
    )
    expect(wrong.storage.upload).not.toHaveBeenCalled()
    // The transaction fails after the object was stored: the object is deleted again, and no line stays.
    const { service: s, prisma, log } = service()
    prisma.expenseDocument.create.mockRejectedValue(new Error('database down'))
    const { file, storage } = staged()
    await expect(s.attachToExpense(who, 'x-1', 'payment', file)).rejects.toThrow('database down')
    expect(storage.upload).toHaveBeenCalledTimes(1)
    expect(storage.delete).toHaveBeenCalledWith(`${W}/e-1/2026-09/new.pdf`)
    expect(file.row).toBeNull()
    expect([...other.log.entries, ...log.entries]).toEqual([])
  })
})

describe('ReportsService: the workspace payroll match (GitHub issue #22)', () => {
  it('hides the payroll section from a bookkeeper when an owner turned "Bookkeepers see payroll" off', async () => {
    const base = report('draft')
    const off = {
      engagement: {
        ...base.engagement,
        workspace: { ...base.engagement.workspace, bookkeepersSeeStaffPayroll: false },
      },
    }
    const s = service('draft', off)
    const asBookkeeper = await s.service.get(member('bookkeeper'), 'r-1')
    expect(asBookkeeper.can.seeStaffPayroll).toBe(false)
    expect(asBookkeeper.engagement.workspace.bookkeepersSeeStaffPayroll).toBe(false)
    // The screen only: the month, its payroll items and their proof are answered as before.
    expect(asBookkeeper.wexPayments).toEqual(
      (await s.service.get(member('owner'), 'r-1')).wexPayments
    )
    expect((await s.service.get(member('owner'), 'r-1')).can.seeStaffPayroll).toBe(true)
    expect(
      (await service('submitted', off).service.get(member('auditor'), 'r-1')).can.seeStaffPayroll
    ).toBe(true)
    const on = service('draft')
    expect((await on.service.get(member('bookkeeper'), 'r-1')).can.seeStaffPayroll).toBe(true)
  })

  it("lists a workspace payroll file that proves the month's items with the month's own payroll files", async () => {
    const s = service('draft')
    const shared = {
      ...document('d-ws-reg', W, 'payroll-register'),
      engagementId: null,
      period: '2026-09',
    }
    s.prisma.document.findMany.mockImplementation(
      async (args?: { where?: { kind?: { in?: string[] } } }) =>
        args?.where?.kind?.in ? [shared] : [document('d-1', W)]
    )
    const r = await s.service.get(member('owner'), 'r-1')
    expect(r.payrollDocuments.map((d) => d.id)).toEqual(['d-ws-reg'])
    // Asked for the engagement's own, or a workspace file linked from this month's items: never another month's.
    const asked = s.prisma.document.findMany.mock.calls
      .map((c) => (c[0] as { where: Record<string, unknown> }).where)
      .find((w) => (w.kind as { in?: string[] })?.in?.includes('payroll-register'))!
    expect(asked).toMatchObject({
      period: '2026-09',
      OR: [
        { engagementId: 'e-1' },
        {
          workspaceId: W,
          engagementId: null,
          OR: [
            { expenses: { some: { expense: { monthlyReportId: 'r-1' } } } },
            { wexPayments: { some: { wexPayment: { monthlyReportId: 'r-1' } } } },
          ],
        },
      ],
    })
  })
})

describe('payroll matched by the engagement', () => {
  it('needs a proof of pay on every pay, and some pay to match', () => {
    const pay = (...purposes: string[]) => ({ documents: purposes.map((purpose) => ({ purpose })) })
    expect(payProved([])).toBe(false)
    expect(payProved([pay('timesheet', 'register'), pay('payment')])).toBe(true)
    expect(payProved([pay('register'), pay()])).toBe(false)
    expect(payProved([pay('invoice')])).toBe(false)
  })
})
