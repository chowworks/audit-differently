import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { member, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { SpendingKindsService } from './kinds.service'

/** #116: the kind of spending of a QuickBooks name, chosen on Map Financial Categories. Fictional rows. */
const month = (id: string, period: string, status: string, engagement = 'Coding Pathway') => ({
  id,
  period,
  status,
  engagement: { id: `e-${engagement.length}`, name: engagement },
})

function setup(chosen: { name: string; spendingKind: string }[] = []) {
  const rows = chosen.map((c, i) => ({
    id: `sk-${i}`,
    changedById: 'u-owner-W',
    changedAt: new Date('2026-12-02T00:00:00Z'),
    ...c,
  }))
  const prisma = {
    lineAlias: {
      findMany: jest.fn(async () => rows),
      findFirst: jest.fn(
        async ({ where }: { where: { key: string } }) =>
          rows.find((r) => r.name.toLowerCase() === where.key) ?? null
      ),
      create: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      delete: jest.fn(async () => ({})),
    },
    expense: {
      findMany: jest.fn(async () => [
        { account: '6200 Professional Services', monthlyReport: month('r-9', '2026-09', 'closed') },
        { account: '6200 Professional Services', monthlyReport: month('r-9', '2026-09', 'closed') },
        {
          account: '6200 Professional Services',
          monthlyReport: month('r-8', '2026-08', 'submitted', 'Adult Upskilling'),
        },
        {
          account: '6000 Ops:6990 Miscellaneous',
          monthlyReport: month('r-9', '2026-09', 'closed'),
        },
        { account: '6420 Travel', monthlyReport: month('r-9', '2026-09', 'closed') },
        // Pay: a books row on a pay line and a confirmed payroll row. No cost rule reads them, so neither is asked about.
        {
          account: '63102 Payroll Expenses:Salaries - Employees',
          reportLine: 'staff-salaries',
          monthlyReport: month('r-9', '2026-09', 'closed'),
        },
        {
          account: '63203 Payroll Taxes:WEX',
          reportLine: 'supplies',
          payrollKind: 'participant-taxes',
          monthlyReport: month('r-9', '2026-09', 'closed'),
        },
      ]),
    },
    user: { findMany: jest.fn(async () => [{ id: 'u-owner-W', email: 'owner@W.example.org' }]) },
  }
  const log = fakeLog(prisma)
  const checks = { refresh: jest.fn<Promise<never[]>, [string]>(async () => []) }
  Object.assign(checks, {
    refreshEach: async (ids: string[]) => {
      for (const id of ids) await checks.refresh(id)
      return { months: ids.length, failed: 0 }
    },
  })
  return {
    s: new SpendingKindsService(prisma as never, log as never, checks as never),
    prisma,
    log,
    checks,
  }
}

describe('SpendingKindsService', () => {
  it('lists the chosen kinds, by email, and the accounts no one knows the kind of', async () => {
    const { s } = setup([{ name: '6510 Consultants', spendingKind: 'consultants' }])
    const dto = await s.list(member('bookkeeper'), W)
    expect(dto.chosen).toEqual([
      {
        name: '6510 Consultants',
        kind: 'consultants',
        by: 'owner@W.example.org',
        at: '2026-12-02T00:00:00.000Z',
      },
    ])
    // Professional services and travel say their kind; the miscellaneous account does not; the pay accounts aren't asked.
    expect(dto.unknown).toEqual([{ name: '6000 Ops:6990 Miscellaneous', expenses: 1 }])
  })

  it('previews the months a change checks again, by engagement, with how many expenses each', async () => {
    const { s } = setup()
    const p = await s.previewOf(member('owner'), W, {
      name: '6200 Professional Services',
      kind: 'other',
    })
    expect(p.expenses).toBe(3)
    expect(p.months).toEqual([
      {
        engagementId: 'e-16',
        engagement: 'Adult Upskilling',
        period: '2026-08',
        status: 'submitted',
        expenses: 1,
      },
      {
        engagementId: 'e-14',
        engagement: 'Coding Pathway',
        period: '2026-09',
        status: 'closed',
        expenses: 2,
      },
    ])
  })

  it('finds an account written with its parents by its own part', async () => {
    const { s } = setup()
    const p = await s.previewOf(member('owner'), W, {
      name: '6990 Miscellaneous',
      kind: 'supplies',
    })
    expect(p.expenses).toBe(1)
  })

  it('saves a kind with its log line, then checks again exactly the months the preview listed', async () => {
    const { s, prisma, log, checks } = setup()
    await s.choose(member('bookkeeper'), W, { name: '6200 Professional Services', kind: 'other' })
    expect(prisma.lineAlias.create.mock.calls[0]).toEqual([
      {
        data: {
          workspaceId: W,
          list: 'spending',
          name: '6200 Professional Services',
          key: '6200 professional services',
          spendingKind: 'other',
          changedById: `u-bookkeeper-${W}`,
        },
      },
    ])
    expect(log.entries).toEqual([
      {
        workspaceId: W,
        resource: 'workspace',
        subjectId: W,
        action: 'update',
        description:
          'Set the kind of spending of 6200 Professional Services to Other: no cost rule on Map Financial Categories (2 months checked again)',
        changes: [{ field: 'Kind of spending' }],
      },
    ])
    expect(checks.refresh.mock.calls.map((c) => c[0])).toEqual(['r-8', 'r-9'])
  })

  it("changes a name's kind in place, and clears a choice so the name is read again", async () => {
    const { s, prisma } = setup([{ name: '6200 professional services', spendingKind: 'other' }])
    await s.choose(member('owner'), W, { name: '6200 Professional Services', kind: 'consultants' })
    expect(prisma.lineAlias.update).toHaveBeenCalledTimes(1)
    expect(prisma.lineAlias.create).not.toHaveBeenCalled()
    await s.choose(member('owner'), W, { name: '6200 Professional Services', kind: null })
    expect(prisma.lineAlias.delete).toHaveBeenCalledTimes(1)
  })

  it("won't clear a choice for a name that says no kind, or take a kind off the list or no name", async () => {
    const { s, log } = setup()
    await expect(
      s.choose(member('owner'), W, { name: '6990 Miscellaneous', kind: null })
    ).rejects.toThrow(BadRequestException)
    await expect(
      s.choose(member('owner'), W, { name: '6990 Miscellaneous', kind: 'lunch' })
    ).rejects.toThrow(BadRequestException)
    await expect(s.choose(member('owner'), W, { name: '  ', kind: 'travel' })).rejects.toThrow(
      BadRequestException
    )
    // A name with no letters or numbers can't be kept on the list: refused in words, never a server error.
    await expect(s.choose(member('owner'), W, { name: '---', kind: 'travel' })).rejects.toThrow(
      'a QuickBooks name with letters or numbers'
    )
    expect(log.entries).toEqual([])
  })

  it('writes nothing, logs nothing and checks nothing again when the kind is unchanged', async () => {
    const { s, prisma, log, checks } = setup([
      { name: '6200 professional services', spendingKind: 'consultants' },
    ])
    await s.choose(member('owner'), W, { name: '6200 Professional Services', kind: 'consultants' })
    // Read from the name, with no choice on file: also nothing to do.
    await s.choose(member('owner'), W, { name: '6420 Travel:Airfare', kind: null })
    expect(prisma.lineAlias.update).not.toHaveBeenCalled()
    expect(prisma.lineAlias.create).not.toHaveBeenCalled()
    expect(prisma.lineAlias.delete).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
    expect(checks.refresh).not.toHaveBeenCalled()
  })

  it('keeps it to owners and bookkeepers of the workspace: an auditor is refused, another workspace is a 404', async () => {
    const { s, prisma } = setup()
    await expect(s.list(member('auditor'), W)).rejects.toThrow(ForbiddenException)
    await expect(
      s.choose(member('auditor'), W, { name: '6420 Travel', kind: 'travel' })
    ).rejects.toThrow(ForbiddenException)
    await expect(s.list(stranger(), W)).rejects.toThrow(NotFoundException)
    expect(prisma.expense.findMany).not.toHaveBeenCalled()
  })
})
