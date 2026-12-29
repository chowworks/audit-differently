import * as ExcelJS from 'exceljs'
import { BadRequestException, NotFoundException } from '@nestjs/common'
import { member, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { PortfolioService } from './portfolio.service'

/** The award list (#89): a person's own saved views, and its Excel export. */
describe('PortfolioService', () => {
  const award = (over: Record<string, unknown>) => ({
    id: 'e-1',
    workspaceId: W,
    number: 'WB-26-014',
    name: 'Summer Youth Jobs 2026',
    status: 'active',
    kind: 'grant',
    funder: 'Demo Workforce Board',
    periodStart: new Date('2026-07-01'),
    periodEnd: new Date('2027-06-30'),
    awardAmount: 120000,
    requestedAmount: null,
    workspace: { name: 'Riverbend' },
    ...over,
  })

  function setup() {
    const views: { id: string; userId: string; name: string; settings: object }[] = []
    let made = 0
    const prisma = {
      savedAwardView: {
        findMany: jest.fn(async ({ where }) => views.filter((v) => v.userId === where.userId)),
        findFirst: jest.fn(
          async ({ where }) =>
            views.find((v) => v.userId === where.userId && v.name === where.name) ?? null
        ),
        count: jest.fn(async ({ where }) => views.filter((v) => v.userId === where.userId).length),
        create: jest.fn(async ({ data }) => {
          const v = { id: `v-${++made}`, ...data }
          views.push(v)
          return v
        }),
        delete: jest.fn(async ({ where }) =>
          views.splice(
            views.findIndex((v) => v.id === where.id),
            1
          )
        ),
        deleteMany: jest.fn(async ({ where }) => {
          const i = views.findIndex((v) => v.id === where.id && v.userId === where.userId)
          if (i < 0) return { count: 0 }
          views.splice(i, 1)
          return { count: 1 }
        }),
      },
      engagement: {
        findMany: jest.fn().mockResolvedValue([
          award({}),
          award({
            id: 'e-2',
            number: null,
            name: '=Digital Skills Bridge',
            status: 'lost',
            awardAmount: null,
            requestedAmount: 40000,
            periodStart: null,
            periodEnd: null,
          }),
        ]),
      },
    }
    const db = {
      ...prisma,
      $transaction: jest.fn(async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma)),
    }
    const log = fakeLog(db)
    return { prisma, log, views, svc: new PortfolioService(db as never, log as never) }
  }

  it("saves a person's view under a name, replaces one of the same name, and removes only their own", async () => {
    const { svc } = setup()
    const me = member('owner')
    await svc.saveView(me, ' Mine ', {
      tab: 'active',
      filters: { state: ['Active'] },
      extra: 'dropped',
    } as never)
    await svc.saveView(me, 'Mine', { tab: 'all' })
    expect(await svc.views(me)).toEqual([{ id: 'v-2', name: 'Mine', settings: { tab: 'all' } }])
    // A tile's view keeps the rows it started from: the tile and the award picked.
    const tiled = await svc.saveView(me, 'Due', {
      tab: 'tile',
      tile: 'due',
      award: 'WB-26',
    })
    expect(tiled.settings).toEqual({
      tab: 'tile',
      tile: 'due',
      award: 'WB-26',
    })
    await svc.removeView(me, tiled.id)
    // An award of several funders is filtered by all their names together.
    const names = 'Demo Fund '.repeat(40).trim()
    const byFunder = await svc.saveView(me, 'Funders', { filters: { funder: [names] } })
    expect(byFunder.settings.filters).toEqual({ funder: [names] })
    await svc.removeView(me, byFunder.id)
    await expect(svc.saveView(me, '  ', {})).rejects.toBeInstanceOf(BadRequestException)
    await expect(svc.removeView(member('bookkeeper'), 'v-2')).rejects.toBeInstanceOf(
      NotFoundException
    )
    await svc.removeView(me, 'v-2')
    expect(await svc.views(me)).toEqual([])
  })

  it('exports the awards shown in their order, formulas kept as text, with one export line', async () => {
    const { svc, log, prisma } = setup()
    const file = await svc.export(member('bookkeeper'), ['e-2', 'e-1'], '2026-12-16')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(file as never)
    const rows = book.getWorksheet('Awards')!.getSheetValues().slice(1) as unknown[][]
    // The list's own columns, nothing it doesn't show.
    expect(rows[0]!.slice(1)).toEqual([
      'ID',
      'Status',
      'Title',
      'Class',
      'Funder',
      'Start',
      'End',
      'Amount',
    ])
    expect(rows[1]!.slice(1, 9)).toEqual([
      '',
      'Lost',
      "'=Digital Skills Bridge",
      'Grant',
      'Demo Workforce Board',
      '',
      '',
      40000,
    ])
    expect(rows[2]!.slice(1, 3)).toEqual(['WB-26-014', 'Active'])
    expect(log.entries).toEqual([
      expect.objectContaining({
        workspaceId: W,
        action: 'export',
        description: 'Exported the award list to Excel: 2 awards',
      }),
    ])
    // Only the workspaces the person owns or keeps the books of.
    expect(prisma.engagement.findMany.mock.calls[0][0].where.workspaceId).toEqual({ in: [W] })
  })

  it('adds the Missing column the list shows, with its counts in the order shown', async () => {
    const { svc } = setup()
    const file = await svc.export(member('bookkeeper'), ['e-2', 'e-1'], '2026-12-16', [3, 0])
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(file as never)
    const rows = book.getWorksheet('Awards')!.getSheetValues().slice(1) as unknown[][]
    expect(rows[0]![9]).toBe('Missing')
    expect([rows[1]![9], rows[2]![9]]).toEqual([3, 0])
    await expect(
      svc.export(member('bookkeeper'), ['e-2', 'e-1'], '2026-12-16', [3])
    ).rejects.toBeInstanceOf(BadRequestException)
    await expect(
      svc.export(member('bookkeeper'), ['e-1'], '2026-12-16', [Number.NaN])
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('exports nothing for an auditor', async () => {
    const { svc, prisma } = setup()
    await expect(svc.export(member('auditor'), ['e-1'], '2026-12-16')).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(prisma.engagement.findMany).not.toHaveBeenCalled()
  })
})
