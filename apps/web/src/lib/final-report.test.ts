import { describe, expect, it } from 'vitest'
import type { FinalReport, FinalReportMonth, LineRow } from '@ad/types'
import {
  awardToDate,
  cellItems,
  gridCsv,
  gridLines,
  monthFolders,
  monthTotal,
  parseQuery,
  proofSrc,
  searchCells,
  searchFigures,
  searchItems,
  allItems,
  quarterOf,
  quartersOf,
  transactions,
  transactionsCsv,
  yearsOf,
  zipTree,
} from './final-report'

/** Fictional months only (#187): two submitted months of one engagement. */
const line = (l: LineRow['line'], now: number, budget: number): LineRow => ({
  line: l,
  label: l,
  budget,
  previouslyBilled: 0,
  billedThisPeriod: now,
  cumulative: now,
  remaining: budget - now,
})

const doc = (id: string, kind: string, fileName: string) =>
  ({ purpose: 'invoice', document: { id, kind, fileName } }) as never

const month = (period: string, over: Partial<FinalReportMonth> = {}): FinalReportMonth =>
  ({
    id: `r-${period}`,
    period,
    submittedAt: `${period}-28T00:00:00Z`,
    authorizedByName: null,
    authorizedAt: null,
    lines: [line('staff-salaries', 0, 50000), line('program-costs', 1240.5, 9000)],
    budgetLines: [
      {
        id: 'bl-1',
        name: 'Supplies',
        reportLine: 'program-costs',
        budget: 9000,
        previouslyBilled: 0,
        billedThisPeriod: 1240.5,
        cumulative: 1240.5,
        remaining: 0,
      },
    ],
    expenses: [
      {
        id: `x-${period}`,
        itemNumber: '1001',
        date: `${period}-12`,
        vendor: 'Northwind Office Supply',
        memo: 'Classroom supplies',
        reportLine: 'program-costs',
        budgetLineName: 'Supplies',
        allocatedAmount: 1240.5,
        documents: [doc(`d-${period}`, 'invoice', 'northwind-invoice.pdf')],
      },
    ],
    wexPayments: [],
    participantPayLine: null,
    signedCopy: null,
    reopenings: [],
    payrollDocuments: [],
    ...over,
  }) as FinalReportMonth

const report = (months: FinalReportMonth[]) => ({ months }) as FinalReport

describe('the final report (#187)', () => {
  const sep = month('2026-09')
  const oct = month('2026-10', {
    participantPayLine: 'staff-salaries',
    wexPayments: [
      {
        id: 'w-1',
        participantId: 'p-1',
        participantName: 'A. Rivera',
        participantNumber: 'P-014',
        payPeriodStart: '2026-10-01',
        payPeriodEnd: '2026-10-15',
        hours: 20,
        grossAmount: 300,
        tags: [],
        documents: [doc('d-stub', 'paystub', 'rivera-stub.pdf')],
      },
    ],
  })

  it('reads the form from the months: lines in order, approved as of the latest month', () => {
    const lines = gridLines([sep, oct])
    expect(lines.map((l) => l.line).slice(0, 1)).toEqual(['staff-salaries'])
    expect(lines.find((l) => l.line === 'program-costs')?.approved).toBe(9000)
    expect(monthTotal(sep)).toBe(1240.5)
    expect(yearsOf([sep, oct])).toEqual(['2026'])
  })

  it('puts each item on the line it counts on, participants’ pay on the line that holds it', () => {
    expect(cellItems(oct, 'program-costs').map((i) => i.id)).toEqual(['x-2026-10'])
    expect(cellItems(oct, 'staff-salaries').map((i) => i.id)).toEqual(['w-1'])
    // No line holds participants' pay: their pay is on no cell.
    expect(cellItems({ ...oct, participantPayLine: null }, 'staff-salaries')).toEqual([])
  })

  it('opens a payroll proof as the item’s own copy, any other file as stored', () => {
    const [pay] = cellItems(oct, 'staff-salaries')
    expect(proofSrc(pay, pay.documents[0])).toBe('/payroll/wex/w-1/proof/d-stub')
    const [bill] = cellItems(sep, 'program-costs')
    expect(proofSrc(bill, bill.documents[0])).toBe('/documents/d-2026-09/file')
  })

  it('reads a search as amounts, dates, months and words', () => {
    expect(parseQuery('$1,240.50 9/12/26 Sep 2026 northwind')).toEqual({
      amounts: [{ n: 1240.5, raw: '1240.50' }],
      dates: ['2026-09-12'],
      months: [{ month: 9, year: '2026' }],
      years: [],
      words: ['northwind'],
    })
    expect(parseQuery('2026-10').months).toEqual([{ month: 10, year: '2026' }])
    expect(parseQuery('2026').years).toEqual(['2026'])
  })

  it('finds items within $1 of an amount, on a date, in a month or by name, and the cells they are in', () => {
    const r = report([sep, oct])
    const items = allItems(r)
    expect(searchItems(items, '1240').map((i) => i.id)).toEqual(['x-2026-09', 'x-2026-10'])
    expect(searchItems(items, '1240.50 oct').map((i) => i.id)).toEqual(['x-2026-10'])
    expect(searchItems(items, '9/12/26').map((i) => i.id)).toEqual(['x-2026-09'])
    expect(searchItems(items, 'rivera').map((i) => i.id)).toEqual(['w-1'])
    // A number is an amount or a reference: item 1001 whatever it cost, and a reference in the 2000s too.
    expect(searchItems(items, '1001').map((i) => i.id)).toEqual(['x-2026-09', 'x-2026-10'])
    const ref2045 = allItems(
      report([month('2026-09', { expenses: [{ ...sep.expenses[0], itemNumber: '2045' }] })])
    )
    expect(searchItems(ref2045, '2045').map((i) => i.ref)).toEqual(['2045'])
    expect(searchItems(items, '2026').length).toBe(3)
    expect(searchItems(items, 'northwind-invoice').length).toBe(2)
    expect(searchItems(items, '')).toEqual([])
    expect([...searchCells(r, '300')]).toEqual(['2026-10|staff-salaries'])
    // A line total no single item equals is listed as a form figure, so the cell it lights is explained.
    expect(searchFigures(r, '1240.50').map((f) => [f.period, f.line, f.amount])).toEqual([
      ['2026-09', 'program-costs', 1240.5],
      ['2026-10', 'program-costs', 1240.5],
    ])
    // A line with nothing on it is never a match, and words or dates narrow to items only.
    expect(searchFigures(r, '0')).toEqual([])
    expect(searchFigures(r, '1240.50 northwind')).toEqual([])
  })

  it('exports the grid as shown, with the award to date and the approved budget', () => {
    const csv = gridCsv([sep, oct]).split('\n')
    expect(csv[0]).toBe('Line,2026-09,2026-10,Award-to-Date Total,Approved budget')
    // The award to date is the last month's cumulative figure, as its signed report states it.
    expect(csv).toContain('program-costs,1240.50,1240.50,1240.50,9000.00')
    expect(awardToDate(oct, 'program-costs')).toBe(1240.5)
    expect(awardToDate(undefined, 'program-costs')).toBe(0)
  })

  it('groups a year into the quarters that have a submitted month (#214)', () => {
    const jan = month('2026-01')
    expect(quartersOf([jan, sep, oct]).map((q) => [q.q, q.months.map((m) => m.period)])).toEqual([
      ['Q1', ['2026-01']],
      ['Q3', ['2026-09']],
      ['Q4', ['2026-10']],
    ])
    expect(quarterOf('2026-08')).toBe('Q3')
    // Two years shown: each year's Q3 is its own quarter.
    expect(quartersOf([month('2025-09'), sep]).map((q) => q.key)).toEqual(['2025-Q3', '2026-Q3'])
  })

  it('lists every item newest first, narrowed by dates, line and search (#214)', () => {
    const items = allItems(report([sep, oct]))
    expect(transactions(items, {}).map((i) => i.key)).toEqual([
      'wex:w-1',
      'expense:x-2026-10',
      'expense:x-2026-09',
    ])
    expect(transactions(items, { from: '2026-10-01' }).map((i) => i.key)).toEqual([
      'wex:w-1',
      'expense:x-2026-10',
    ])
    expect(transactions(items, { to: '2026-09-30' }).map((i) => i.key)).toEqual([
      'expense:x-2026-09',
    ])
    expect(transactions(items, { line: 'staff-salaries' }).map((i) => i.key)).toEqual(['wex:w-1'])
    expect(transactions(items, { q: 'northwind' })).toHaveLength(2)
  })

  it('files a month’s proof as the package does, each file once (#214)', () => {
    const shared = doc('d-bank', 'bank-statement', 'bank.pdf')
    const m = month('2026-11', {
      expenses: [
        { ...sep.expenses[0], id: 'x-a', documents: [doc('d-inv', 'invoice', 'a.pdf')] },
        {
          ...sep.expenses[0],
          id: 'x-b',
          documents: [doc('d-reg', 'payroll-register', 'r.pdf'), shared],
        },
        { ...sep.expenses[0], id: 'x-c', documents: [shared] },
      ],
      participantPayLine: 'staff-salaries',
      wexPayments: oct.wexPayments,
      // The month's payroll files: one an item cites, and a timesheet none does.
      payrollDocuments: [
        { id: 'd-reg', kind: 'payroll-register', fileName: 'r.pdf' } as never,
        { id: 'd-time', kind: 'timesheet', fileName: 't.pdf' } as never,
      ],
    })
    const f = monthFolders(m)
    expect(f.payrollUnlinked.map((d) => d.id)).toEqual(['d-time'])
    expect(f.programCosts.map((x) => x.document.id)).toEqual(['d-inv'])
    expect(f.payroll.map((x) => x.document.id)).toEqual(['d-reg', 'd-bank'])
    expect(f.participantPay.map((x) => x.document.id)).toEqual(['d-stub'])
    // A shared file opens on the first item it proves, at its place among that item's files.
    expect(f.payroll[1]).toMatchObject({ item: { id: 'x-b' }, index: 1 })
  })

  it('lays the zip’s paths out as folders, then files, each counted (#214)', () => {
    const f = (path: string, id: string | null = null) => ({
      path,
      document: id ? ({ id } as never) : null,
      proofOf: null,
    })
    const tree = zipTree([
      f('Engagement records/04 Contract - contract.pdf', 'd-1'),
      f('Index.csv'),
      f('Months/August 2026 - $1,240.50/Ledger.csv'),
      f('Months/August 2026 - $1,240.50/Program Costs/1001 - Northwind.pdf', 'd-2'),
      f('README.txt'),
    ])
    expect(tree.map((n) => [n.name, n.count, !!n.children])).toEqual([
      ['Engagement records', 1, true],
      ['Months', 2, true],
      ['Index.csv', 1, false],
      ['README.txt', 1, false],
    ])
    const aug = tree[1]!.children![0]!
    expect(aug.path).toBe('Months/August 2026 - $1,240.50')
    expect(aug.children!.map((n) => n.name)).toEqual(['Program Costs', 'Ledger.csv'])
    expect(aug.children![0]!.children![0]!.file?.document).toEqual({ id: 'd-2' })
  })

  it('exports the transaction view as shown, with its total (#214)', () => {
    const items = transactions(allItems(report([sep, oct])), { from: '2026-10-01' })
    const csv = transactionsCsv(items, (l) => `L:${l}`).split('\n')
    expect(csv[0]).toBe('No.,Date,Paid to,Line,Month reported,Documentation,Amount')
    expect(csv[1]).toBe(
      'P-014,2026-10-15,A. Rivera,L:staff-salaries,2026-10,rivera-stub.pdf,300.00'
    )
    expect(csv[csv.length - 1]).toBe('Total,,,,,,1540.50')
  })

  it('keeps a payee a spreadsheet would run as a formula as text, and a refund a number (#214)', () => {
    const [i] = allItems(report([sep]))
    const csv = transactionsCsv([{ ...i, payee: '=1+1', amount: -20 }], (l) => l).split('\n')
    expect(csv[1]).toBe("1001,2026-09-12,'=1+1,program-costs,2026-09,northwind-invoice.pdf,-20.00")
  })
})
