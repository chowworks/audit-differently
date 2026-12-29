import { NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import type { Role } from '@ad/types'
import { member, stranger, W } from '../core/testing/callers'
import { FindService, amountOf, literal, wordsOf } from './find.service'

/** A Prisma fake that answers each list with its rows and records every `where` it was asked. */
function setup(over: { bookkeepersSeeStaffPayroll?: boolean; inbox?: string[] } = {}) {
  const asked: Record<string, unknown[]> = {}
  const delegate = (name: string, rows: unknown[]) => ({
    findMany: jest.fn(async ({ where }: { where: unknown }) => {
      ;(asked[name] ??= []).push(where)
      return rows
    }),
    count: jest.fn(async () => rows.length),
  })
  const engagement = { id: 'E1', name: 'Coding Pathway' }
  const prisma = {
    workspace: {
      findFirst: jest.fn(async () => ({
        tagTypes: [
          {
            key: 'funding-source',
            label: 'Funding source',
            appliesTo: ['expense'],
            values: [{ key: 'youth-fund', label: 'Youth Workforce Fund' }],
          },
        ],
        bookkeepersSeeStaffPayroll: over.bookkeepersSeeStaffPayroll ?? true,
      })),
    },
    inboundReceipt: { findMany: jest.fn(async () => [{ documentIds: over.inbox ?? [] }]) },
    expense: delegate('expense', [
      {
        id: 'X1',
        vendor: 'Northwind Supplies',
        memo: 'Laptops',
        allocatedAmount: new Prisma.Decimal(1200),
        date: new Date('2026-09-14T00:00:00Z'),
        engagement,
        monthlyReport: { id: 'R1', period: '2026-09' },
      },
    ]),
    participant: delegate('participant', [
      { id: 'P1', displayName: 'Avery Stone', participantId: 'ISY-12', engagement },
    ]),
    staffMember: delegate('staffMember', [{ id: 'S1', name: 'Jordan Lee', role: 'Instructor' }]),
    document: delegate('document', [
      {
        id: 'D1',
        fileName: 'northwind-invoice.pdf',
        kind: 'invoice',
        receiptVendor: 'Northwind Supplies',
        receiptAmount: null,
        period: '2026-09',
        engagementId: 'E1',
        engagement,
        participants: [],
      },
    ]),
    budgetLine: delegate('budgetLine', []),
    monthlyReport: {
      findMany: jest.fn(async () => [{ id: 'R1', engagementId: 'E1', period: '2026-09' }]),
    },
    check: delegate('check', []),
  }
  const log = { log: jest.fn(async () => undefined) }
  const service = new FindService(prisma as never, log as never)
  return { service, prisma, log, asked }
}

const as = (role: Role) => member(role)

describe('Find anything records', () => {
  it('finds nothing for an auditor or someone outside the workspace (404)', async () => {
    const { service } = setup()
    await expect(service.find(as('auditor'), W, 'northwind')).rejects.toBeInstanceOf(
      NotFoundException
    )
    await expect(service.find(stranger(), W, 'northwind')).rejects.toBeInstanceOf(NotFoundException)
  })

  it('answers an owner with every kind, keeps to the workspace, and logs counts but never the words', async () => {
    const { service, log, asked } = setup()
    const out = await service.find(as('owner'), W, 'Northwind')
    expect(out.hits.map((h) => h.kind)).toEqual(['transaction', 'participant', 'staff', 'document'])
    expect(out.total.transaction).toBe(1)
    expect(out.hits[0]).toMatchObject({ reportId: 'R1', engagementName: 'Coding Pathway' })
    for (const where of Object.values(asked).flat()) expect(where).toMatchObject({ workspaceId: W })
    expect(log.log).toHaveBeenCalledTimes(1)
    const line = (log.log.mock.calls[0] as unknown[])[1] as { description: string }
    expect(line.description).toBe(
      'Searched with Find anything (1 participant, 1 person on the staff list, 1 document shown)'
    )
    expect(JSON.stringify(log.log.mock.calls)).not.toMatch(/northwind/i)
  })

  it('never shows a bookkeeper the staff list, eligibility records or workspace files', async () => {
    const { service, asked, prisma } = setup()
    const out = await service.find(as('bookkeeper'), W, 'stone')
    expect(out.hits.some((h) => h.kind === 'staff')).toBe(false)
    expect(prisma.staffMember.findMany).not.toHaveBeenCalled()
    expect(asked.document![0]).toMatchObject({
      engagementId: { not: null },
      OR: [{ sensitivity: 'financial' }, { kind: { in: ['paystub', 'payroll-details'] } }],
    })
  })

  it("leaves payroll files out for a bookkeeper when an owner turned payroll off, and the inbox's documents for all", async () => {
    const { service, asked } = setup({ bookkeepersSeeStaffPayroll: false, inbox: ['D9'] })
    await service.find(as('bookkeeper'), W, 'register')
    expect(asked.document![0]).toMatchObject({
      id: { notIn: ['D9'] },
      kind: { notIn: expect.arrayContaining(['timesheet', 'paystub', 'bank-statement']) },
    })
  })

  it('finds a transaction by amount and by tag, as well as by its words', async () => {
    const { service, asked } = setup()
    await service.find(as('owner'), W, '$1,200 youth')
    const [amount, tag] = (asked.expense![0] as { AND: { OR: unknown[] }[] }).AND
    expect(amount!.OR).toEqual(
      expect.arrayContaining([{ totalCost: 1200 }, { allocatedAmount: 1200 }])
    )
    expect(tag!.OR).toEqual(
      expect.arrayContaining([{ tags: { hasSome: ['funding-source:youth-fund'] } }])
    )
  })

  it("opens a month's document on its month", async () => {
    const { service } = setup()
    const out = await service.find(as('owner'), W, 'northwind')
    expect(out.hits.find((h) => h.kind === 'document')).toMatchObject({
      reportId: 'R1',
      participantFile: false,
    })
  })

  it("opens a participant's file on the participant's engagement, its own one first", async () => {
    const other = { id: 'E2', name: 'Adult Reentry' }
    const { service, prisma } = setup()
    const [doc] = (await prisma.document.findMany({ where: {} })) as {
      engagement: { id: string; name: string }
    }[]
    const seen = async (participants: { participant: { engagement: typeof other } }[]) => {
      prisma.document.findMany.mockResolvedValueOnce([{ ...doc, participants }])
      return (await service.find(as('owner'), W, 'northwind')).hits.find(
        (h) => h.kind === 'document'
      )
    }
    expect(await seen([{ participant: { engagement: other } }])).toMatchObject({
      engagementId: 'E2',
      engagementName: 'Adult Reentry',
      participantFile: true,
    })
    expect(
      await seen([
        { participant: { engagement: other } },
        { participant: { engagement: doc.engagement } },
      ])
    ).toMatchObject({ engagementId: doc.engagement.id, participantFile: true })
  })

  it('finds a budget line by its report line as the Budget screen names it', async () => {
    const { service, asked } = setup()
    await service.find(as('owner'), W, 'fringe')
    const [fringe] = (asked.budgetLine![0] as { AND: { OR: unknown[] }[] }).AND
    expect(fringe!.OR).toEqual(
      expect.arrayContaining([{ reportLine: { in: expect.arrayContaining(['staff-fringe']) } }])
    )
  })

  it('takes a typed % or _ as itself, and keeps every word', async () => {
    expect(literal('ISY_12 50%')).toBe('ISY\\_12 50\\%')
    const { service, asked } = setup()
    await service.find(as('owner'), W, 'a1 a2 a3 a4 a5 a6 a7 a8 a9 a10')
    expect((asked.expense![0] as { AND: unknown[] }).AND).toHaveLength(10)
  })

  it('asks nothing and logs nothing for one letter', async () => {
    const { service, prisma, log } = setup()
    const out = await service.find(as('owner'), W, ' a ')
    expect(out.hits).toEqual([])
    expect(prisma.expense.findMany).not.toHaveBeenCalled()
    expect(log.log).not.toHaveBeenCalled()
  })

  it('reads words and amounts', () => {
    expect(wordsOf('  Northwind   laptops ')).toEqual(['Northwind', 'laptops'])
    expect(amountOf('$1,200.50')).toBe(1200.5)
    expect(amountOf('1200')).toBe(1200)
    expect(amountOf('12a')).toBeNull()
  })
})
