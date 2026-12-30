import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { programKey, type ImportRequest, type Role } from '@ad/types'
import { member, scoped, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { ImportsService } from './imports.service'
import { fingerprintOf, fingerprintsOf, transactionsOf } from './mapping'
import { tableOf } from './table'

/** The SDK's client, with its messages.create replaced: no request ever leaves a test. */
const mockCreate = jest.fn()
jest.mock('@anthropic-ai/sdk', () => {
  const actual = jest.requireActual('@anthropic-ai/sdk')
  class Mocked extends actual.default {
    constructor(options: object) {
      super(options)
      ;(this as unknown as { messages: unknown }).messages = {
        create: (...a: unknown[]) => mockCreate(...a),
      }
    }
  }
  return { ...actual, __esModule: true, default: Mocked }
})

/**
 * Importing a transactions file into an engagement: who may, where each row goes or why it stays out, what is
 * written and logged, and that a row imported once is never made twice.
 */
const SAMPLE = {
  originalname: 'sample-qb-export.csv',
  buffer: readFileSync(join(__dirname, '../../test/fixtures/sample-qb-export.csv')),
}

type Month = { id: string; period: string; status: string }
const engagement = (months: Month[]) => ({
  id: 'e-1',
  workspaceId: W,
  name: 'Coding Pathway',
  periodStart: new Date('2026-07-01T00:00:00Z'),
  periodEnd: new Date('2027-06-30T00:00:00Z'),
  reportDueDay: 12,
  workspace: { id: W },
  // Lines made from the workspace's old items keep that item's key as `category`; here each line's id is the key too.
  budgetLines: [
    ['supplies', 'Supplies'],
    ['contractual', 'Contractual / Subawards'],
    ['participant-training', 'Participant / Training Costs'],
    ['travel', 'Travel'],
  ].map(([category, name], sortOrder) => ({
    id: category,
    category,
    name,
    reportLine: 'program-costs',
    sortOrder,
  })),
  monthlyReports: months,
})
const AUG_SUBMITTED = { id: 'r-aug', period: '2026-08', status: 'submitted' }
const SEP_DRAFT = { id: 'r-sep', period: '2026-09', status: 'draft' }

const COLUMNS = {
  date: 'Date',
  vendor: 'Name',
  memo: 'Memo/Description',
  amount: 'Amount',
  reference: 'Num',
  account: 'Account',
  category: 'Split',
  flipSign: true,
}
const CATEGORIES = {
  'Office Supplies': 'supplies',
  'Contract Services': 'contractual',
  'Participant Training': 'participant-training',
  Travel: 'travel',
  Meals: 'skip',
}
const request = (extra: Partial<ImportRequest> = {}): ImportRequest => ({
  columns: COLUMNS,
  categories: CATEGORIES,
  ...extra,
})

function service(
  months: Month[] = [AUG_SUBMITTED, SEP_DRAFT],
  existing: {
    itemNumber: string
    reportLine: string
    importFingerprint: string | null
    monthlyReport?: { period: string }
    /** A line Month End Close saved from the books. */
    booksKey?: string | null
    date?: Date
    vendor?: string
    allocatedAmount?: number
  }[] = [],
  saved: object[] = []
) {
  const prisma = {
    engagement: scoped(engagement(months)),
    importMapping: {
      findMany: jest.fn().mockResolvedValue(saved),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'm-1', ...data })),
      update: jest.fn(),
    },
    expense: {
      findMany: jest
        .fn()
        .mockResolvedValue(existing.map((x) => ({ monthlyReport: { period: '2026-09' }, ...x }))),
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
    },
    monthlyReport: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: { period: string } }) => ({
        id: `r-new-${data.period}`,
        ...data,
      })),
    },
  }
  const checks = { refresh: jest.fn().mockResolvedValue([]) }
  const engagements = { detail: jest.fn().mockResolvedValue({ id: 'e-1' }) }
  const reports = { fresh: jest.fn().mockResolvedValue({ id: 'r-sep' }) }
  const aliases = { rows: jest.fn().mockResolvedValue([]), learn: jest.fn().mockResolvedValue(0) }
  const log = fakeLog(prisma)
  const s = new ImportsService(
    prisma as never,
    checks as never,
    log as never,
    engagements as never,
    reports as never,
    aliases as never
  )
  const writes = [
    prisma.expense.createMany,
    prisma.monthlyReport.create,
    prisma.importMapping.create,
    prisma.importMapping.update,
  ]
  return { s, prisma, checks, log, reports, writes, aliases }
}

beforeAll(() => {
  delete process.env.ANTHROPIC_API_KEY
})

describe('ImportsService', () => {
  it('answers a member of another workspace with 404 and reads nothing of the file', async () => {
    const { s, writes, log } = service()
    const who = stranger()
    await expect(s.read(who, 'e-1', SAMPLE)).rejects.toThrow(NotFoundException)
    await expect(s.preview(who, 'e-1', SAMPLE, request())).rejects.toThrow(NotFoundException)
    await expect(s.import(who, 'e-1', SAMPLE, request())).rejects.toThrow(NotFoundException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('lets an auditor import nothing, nor read a file in', async () => {
    const { s, writes, log } = service()
    const who = member('auditor')
    await expect(s.read(who, 'e-1', SAMPLE)).rejects.toThrow(ForbiddenException)
    await expect(s.preview(who, 'e-1', SAMPLE, request())).rejects.toThrow(ForbiddenException)
    await expect(s.import(who, 'e-1', SAMPLE, request())).rejects.toThrow(ForbiddenException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('reads the file: its columns, a few rows, the guess, and the budget lines this engagement uses', async () => {
    const { s, log } = service()
    const file = await s.read(member('bookkeeper'), 'e-1', SAMPLE)
    expect(file.headers).toContain('Split')
    expect(file.rowCount).toBe(19)
    expect(file.sample).toHaveLength(5)
    expect(file.guessedBy).toBe('headers')
    expect(file.guess).toEqual(COLUMNS)
    expect(file.mappingId).toBeNull()
    // The engagement's own budget lines, in its order, by id and name.
    expect(file.budgetOptions.map((i) => [i.key, i.label])).toEqual([
      ['supplies', 'Supplies'],
      ['contractual', 'Contractual / Subawards'],
      ['participant-training', 'Participant / Training Costs'],
      ['travel', 'Travel'],
    ])
    // Reading a file in is no record read and no change: nothing is logged.
    expect(log.entries).toEqual([])
  })

  describe('with ANTHROPIC_API_KEY set', () => {
    beforeEach(() => {
      process.env.ANTHROPIC_API_KEY = 'test'
      mockCreate.mockReset()
      mockCreate.mockResolvedValue({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"date":"Date","vendor":"Name","amount":"Amount"}' }],
      })
    })
    afterEach(() => {
      delete process.env.ANTHROPIC_API_KEY
    })
    const csv = (text: string) => ({ originalname: 'x.csv', buffer: Buffer.from(text) })

    it('never asks the AI when the file is read: the guess is by the names, and the button is offered', async () => {
      const { s } = service()
      const file = await s.read(member('owner'), 'e-1', SAMPLE)
      expect(file.guessedBy).toBe('headers')
      expect(file.aiAvailable).toBe(true)
      expect(mockCreate).not.toHaveBeenCalled()
    })

    it('asks only when the person presses the button, with the column names and no row below them', async () => {
      const { s, log } = service()
      const out = await s.suggest(member('bookkeeper'), 'e-1', SAMPLE)
      expect(out.columns).toBeTruthy()
      expect(mockCreate).toHaveBeenCalledTimes(1)
      const sent = JSON.stringify(mockCreate.mock.calls)
      expect(sent).toContain('Memo/Description')
      expect(sent).not.toContain('Bright Path Office Supply')
      expect(log.entries).toEqual([])
    })

    it('lets an auditor or another workspace ask nothing', async () => {
      const { s } = service()
      await expect(s.suggest(member('auditor'), 'e-1', SAMPLE)).rejects.toThrow(ForbiddenException)
      await expect(s.suggest(stranger(), 'e-1', SAMPLE)).rejects.toThrow(NotFoundException)
      expect(mockCreate).not.toHaveBeenCalled()
    })

    it('never asks when no header row was found: the first row may be a transaction', async () => {
      const { s } = service()
      const file = csv(
        '09/02/2026,Bright Path Office Supply,212.18\n09/03/2026,Lakeside Transit Co.,320.00\n'
      )
      expect((await s.read(member('owner'), 'e-1', file)).aiAvailable).toBe(false)
      await expect(s.suggest(member('owner'), 'e-1', file)).rejects.toThrow(BadRequestException)
      expect(mockCreate).not.toHaveBeenCalled()
    })

    it('never asks when a cell of the header row looks like a value', async () => {
      const { s } = service()
      const file = csv('Date,Name,Amount,212.18\n09/02/2026,Bright Path Office Supply,212.18,\n')
      await expect(s.suggest(member('owner'), 'e-1', file)).rejects.toThrow(BadRequestException)
      expect(mockCreate).not.toHaveBeenCalled()
    })

    it("says in the import's line when the person had AI suggest the columns", async () => {
      const { s, log } = service()
      await s.import(member('owner'), 'e-1', SAMPLE, request({ aiSuggested: true }))
      expect(log.entries[0]!.description).toBe(
        'Imported 7 transactions into Coding Pathway from a CSV file: 1 month, columns suggested with AI'
      )
      expect(mockCreate).not.toHaveBeenCalled()
    })
  })

  it('offers no AI without the key, and its line never claims AI', async () => {
    const { s, log } = service()
    expect((await s.read(member('owner'), 'e-1', SAMPLE)).aiAvailable).toBe(false)
    expect(await s.suggest(member('owner'), 'e-1', SAMPLE)).toEqual({ columns: null })
    await s.import(member('owner'), 'e-1', SAMPLE, request({ aiSuggested: true }))
    expect(log.entries[0]!.description).toBe(
      'Imported 7 transactions into Coding Pathway from a CSV file: 1 month'
    )
  })

  it('offers a saved mapping for the same columns first', async () => {
    const t = tableOf([
      [
        '',
        'Date',
        'Transaction Type',
        'Num',
        'Name',
        'Memo/Description',
        'Account',
        'Split',
        'Amount',
      ],
      ['', '1', '', '', '', '', '', '', ''],
    ])
    const saved = {
      id: 'm-qb',
      name: 'QuickBooks mapping',
      headers: t.headers.map((h) => h.toUpperCase()),
      columns: { ...COLUMNS, memo: undefined },
      categories: CATEGORIES,
    }
    const { s } = service(undefined, [], [saved])
    const file = await s.read(member('owner'), 'e-1', SAMPLE)
    expect(file.mappingId).toBe('m-qb')
    expect(file.guessedBy).toBe('saved')
    expect(file.mappings[0]).toMatchObject({ name: 'QuickBooks mapping', matches: true })
  })

  it('gives a saved mapping back with its columns only: where each category goes is on the QuickBooks names list', async () => {
    const saved = {
      id: 'm-other',
      name: 'Made before the list',
      headers: ['Date'],
      columns: COLUMNS,
      categories: { 'Office supplies': 'supplies' },
    }
    const { s } = service(undefined, [], [saved])
    const file = await s.read(member('owner'), 'e-1', SAMPLE)
    expect(file.mappings[0]!.categories).toEqual({})
    expect(file.aliases).toEqual([])
  })

  it('places each row in its month, and says why every other row stays out', async () => {
    const { s, writes } = service()
    const p = await s.preview(member('bookkeeper'), 'e-1', SAMPLE, request())
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(p.months).toEqual([{ period: '2026-09', isNew: false, rows: 7, total: 3713.33 }])
    expect(p.rows.map((r) => [r.itemNumber, r.reportLine, r.amount])).toEqual([
      ['2105', 'program-costs', 212.18],
      ['2106', 'program-costs', 1250],
      ['2107', 'program-costs', 1480],
      ['2108', 'program-costs', 320],
      ['IMP-1', 'program-costs', 86.25],
      ['2109', 'program-costs', 300],
      ['2111', 'program-costs', 64.9],
    ])
    const why = Object.fromEntries(p.notImported.map((r) => [r.line, r.reason]))
    expect(why).toEqual({
      6: 'A heading or total line, not a transaction',
      7: 'August 2026 is submitted; only a draft month takes new lines',
      8: 'August 2026 is submitted; only a draft month takes new lines',
      9: 'August 2026 is submitted; only a draft month takes new lines',
      10: 'August 2026 is submitted; only a draft month takes new lines',
      11: 'August 2026 is submitted; only a draft month takes new lines',
      12: 'A negative amount (a refund or credit): enter it by hand if it belongs',
      19: 'Unallowable',
      21: 'Choose a budget line for "Rent"',
      22: 'A heading or total line, not a transaction',
      23: 'A heading or total line, not a transaction',
      25: 'A heading or total line, not a transaction',
    })
    expect(p.categories.find((c) => c.value === 'Office Supplies')).toEqual({
      value: 'Office Supplies',
      match: null,
      from: null,
      rows: 4,
      total: 415.28,
    })
  })

  // A books export with a class column (fictional, December): read as Month End Close reads it (owner's decision,
  // 2026-12-29), once the workspace's program names say which program this engagement is.
  const BOOKS_FILE = {
    originalname: 'books-split-export.csv',
    buffer: readFileSync(join(__dirname, '../../test/fixtures/books-split-export.csv')),
  }
  const booksRequest = (): ImportRequest => ({
    columns: {
      date: 'Transaction date',
      vendor: 'Name',
      memo: 'Description',
      amount: 'Amount',
      reference: 'Transaction ID',
      account: 'Account Name',
      category: 'Account Name',
    },
    categories: {
      'Contract services': 'contractual',
      'Program supplies': 'supplies',
      Training: 'participant-training',
      Entertainment: 'skip',
    },
  })
  const booksService = (programNames: object[]) => {
    const t = service()
    t.prisma.engagement = scoped({
      ...engagement([AUG_SUBMITTED, SEP_DRAFT]),
      workspace: { id: W, programNames },
    }) as never
    return t
  }

  it("imports a books export by its classes: this program's rows, its share of a shared cost, never another's", async () => {
    const { s, prisma } = booksService([
      { names: ['Youth Coding Program'], engagementId: 'e-1' },
      { names: ['Adult IT'], engagementId: null },
    ])
    const p = await s.preview(member('bookkeeper'), 'e-1', BOOKS_FILE, booksRequest())
    expect(p.rows.map((r) => [r.line, r.vendor, r.amount, r.shareOf])).toEqual([
      [5, 'Harbor Tech Instructors', 1800, 3000],
      [8, 'Northline Computers', 640, undefined],
      // The allocation entry names no payee: the bill it shares out does.
      [12, 'Ledger & Co. Bookkeeping', 540, 3000],
    ])
    const why = Object.fromEntries(p.notImported.map((r) => [r.line, r.reason]))
    expect(why[6]).toBe('Another program\'s class in the books ("Adult IT")')
    expect(why[10]).toBe(
      'Held for sharing out ("Allocation Required"): the books\' allocation entry charges each program its share'
    )
    expect(why[14]).toBe('Another class in the books ("G&A"): not this program\'s')
    expect(why[18]).toBe('Unallowable')

    await s.import(member('bookkeeper'), 'e-1', BOOKS_FILE, booksRequest())
    const data = (
      prisma.expense.createMany.mock.calls[0]![0] as { data: Record<string, unknown>[] }
    ).data
    expect(data.map((d) => [d.allocatedAmount, d.totalCost, d.allocationType])).toEqual([
      ['1800.00', '3000.00', 'books'],
      ['640.00', '640.00', 'direct'],
      ['540.00', '3000.00', 'books'],
    ])
    expect(data[2]!.allocationNote).toBe(
      "$540.00 of $3,000.00, as the books' allocation entry 7104 shares it out"
    )
    expect(data[0]!.booksSplit).toMatchObject({ how: 'split', total: 3000, billed: 1800 })
  })

  describe('a books export Month End Close saved lines of', () => {
    const PROGRAMS = [
      { names: ['Youth Coding Program'], engagementId: 'e-1' },
      { names: ['Adult IT'], engagementId: null },
    ]
    const laptops = {
      itemNumber: 'QB-7102',
      reportLine: 'program-costs',
      importFingerprint: null,
      booksKey: `2026-12:7102:${programKey('Program supplies')}:${programKey('Youth Coding Program')}:1`,
      date: new Date('2026-12-07T00:00:00Z'),
      vendor: 'Northline Computers',
      allocatedAmount: 640,
    }

    it('skips the same transaction line by its ID, account, class and amount, with no way to import it', async () => {
      const { s } = booksService(PROGRAMS)
      ;(s as unknown as { prisma: { expense: { findMany: jest.Mock } } }).prisma.expense.findMany =
        jest.fn().mockResolvedValue([{ ...laptops, monthlyReport: { period: '2026-12' } }])
      for (const importAnyway of [undefined, { '8': 'Another order' }]) {
        const p = await s.preview(member('bookkeeper'), 'e-1', BOOKS_FILE, {
          ...booksRequest(),
          importAnyway,
        })
        expect(p.rows.map((r) => r.line)).toEqual([5, 12])
        expect(p.duplicates).toEqual([])
        expect(p.notImported.find((r) => r.line === 8)?.reason).toBe(
          'Already saved by Month End Close (QB-7102)'
        )
      }
    })

    it('calls the same ID with another amount a possible duplicate: the books changed since', async () => {
      const { s } = booksService(PROGRAMS)
      ;(s as unknown as { prisma: { expense: { findMany: jest.Mock } } }).prisma.expense.findMany =
        jest
          .fn()
          .mockResolvedValue([
            { ...laptops, allocatedAmount: 600, monthlyReport: { period: '2026-12' } },
          ])
      const p = await s.preview(member('bookkeeper'), 'e-1', BOOKS_FILE, booksRequest())
      expect(p.duplicates.map((d) => [d.line, d.saved.itemNumber, d.saved.amount])).toEqual([
        [8, 'QB-7102', 600],
      ])
    })

    it('never skips as saved a row of a file with no transaction ID: another purchase may read the same', async () => {
      // Two purchases from one payee on one day, no number: without an ID column the books know a transaction only by
      // its date, type, number and payee, so the one Month End Close saved and this one would read alike.
      const csv =
        'Transaction date,Transaction type,Num,Name,Class full name,Description,Account Name,Amount\n' +
        '12/07/2026,Expense,,Northline Computers,Youth Coding Program,Mouse and keyboard,Program supplies,85\n'
      const { s } = booksService(PROGRAMS)
      ;(s as unknown as { prisma: { expense: { findMany: jest.Mock } } }).prisma.expense.findMany =
        jest.fn().mockResolvedValue([
          {
            ...laptops,
            booksKey: `2026-12:2026-12-07|Expense||Northline Computers:${programKey('Program supplies')}:${programKey('Youth Coding Program')}:1`,
            monthlyReport: { period: '2026-12' },
          },
        ])
      const p = await s.preview(
        member('bookkeeper'),
        'e-1',
        { originalname: 'no-id.csv', buffer: Buffer.from(csv) },
        {
          ...booksRequest(),
          columns: { ...booksRequest().columns, reference: undefined },
        }
      )
      expect(p.rows.map((r) => [r.line, r.amount])).toEqual([[2, 85]])
      expect(p.duplicates).toEqual([])
    })

    it('calls a row with a blank ID cell only a possible duplicate, though the file has an ID column', async () => {
      const csv =
        'Transaction date,Transaction type,Num,Name,Class full name,Description,Account Name,Amount,Transaction ID\n' +
        '12/07/2026,Expense,,Northline Computers,Youth Coding Program,Two more laptops,Program supplies,640,\n'
      const { s } = booksService(PROGRAMS)
      ;(s as unknown as { prisma: { expense: { findMany: jest.Mock } } }).prisma.expense.findMany =
        jest.fn().mockResolvedValue([
          {
            ...laptops,
            booksKey: `2026-12:2026-12-07|Expense||Northline Computers:${programKey('Program supplies')}:${programKey('Youth Coding Program')}:1`,
            monthlyReport: { period: '2026-12' },
          },
        ])
      const p = await s.preview(
        member('bookkeeper'),
        'e-1',
        { originalname: 'blank-id.csv', buffer: Buffer.from(csv) },
        booksRequest()
      )
      expect(p.duplicates.map((d) => [d.line, d.saved.itemNumber])).toEqual([[2, 'QB-7102']])
      expect(p.notImported.map((r) => r.reason)).toEqual([
        'Possible duplicate of QB-7102, saved by Month End Close',
      ])
    })
  })

  it("keeps another program's payroll off this engagement by its class, as its expenses are", async () => {
    const { s } = booksService([
      { names: ['Youth Coding Program'], engagementId: 'e-1' },
      { names: ['Adult IT'], engagementId: null },
    ])
    const withPay = {
      originalname: 'books-split-export.csv',
      buffer: Buffer.concat([
        BOOKS_FILE.buffer,
        Buffer.from(
          [
            ',12/15/2026,Paycheck,,Yes,Casey Demo,,DEC PAY,10000 Lakeside Checking 1234,-3500,7107',
            ',12/15/2026,Paycheck,,Yes,Casey Demo,Adult IT,December pay,Salaries & Wages,2000,7107',
            ',12/15/2026,Paycheck,,Yes,Casey Demo,Youth Coding Program,December pay,Salaries & Wages,1500,7107',
            ',12/15/2026,Paycheck,,Yes,Casey Demo,,December pay,Salaries & Wages,300,7107',
            ',12/15/2026,Paycheck,,Yes,Casey Demo,Allocation Required,December pay,Salaries & Wages,200,7107',
            '',
          ].join('\n')
        ),
      ]),
    }
    const p = await s.preview(member('bookkeeper'), 'e-1', withPay, booksRequest())
    const why = Object.fromEntries(p.notImported.map((r) => [r.line, r.reason]))
    expect(why[20]).toBe(
      'Another program\'s class in the books ("Adult IT"): its payroll is that program\'s'
    )
    // This program's pay goes on to the payroll step, as before (here no budget line holds staff pay yet).
    expect(why[21]).toBe('Payroll: no budget line has "Staff pay" ticked')
    expect(p.payroll.map((r) => [r.line, r.amount])).toEqual([[21, 1500]])
    // Unclassified pay, and pay held for sharing out, are charged to no program here either.
    expect(why[22]).toBe('No class in the books: they charge it to no program')
    expect(why[23]).toMatch(/^Held for sharing out \("Allocation Required"\)/)
  })

  it('charges no row of a books export whose class column is blank on every row', async () => {
    const { s } = booksService([
      { names: ['Youth Coding Program'], engagementId: 'e-1' },
      { names: ['Adult IT'], engagementId: null },
    ])
    const rows = BOOKS_FILE.buffer.toString('utf8').split('\n')
    const blank = rows
      .map((r, i) => {
        if (i < 3) return r
        const cells = r.split(',')
        if (cells.length > 6) cells[6] = ''
        return cells.join(',')
      })
      .join('\n')
    const p = await s.preview(
      member('bookkeeper'),
      'e-1',
      { originalname: 'books-split-export.csv', buffer: Buffer.from(blank) },
      booksRequest()
    )
    expect(p.notImported.some((r) => /No class in the books/.test(r.reason ?? ''))).toBe(true)
  })

  it('imports a books export as before when the program names do not say which program this is', async () => {
    const { s } = booksService([{ names: ['Adult IT'], engagementId: null }])
    const p = await s.preview(member('bookkeeper'), 'e-1', BOOKS_FILE, booksRequest())
    expect(p.rows.some((r) => r.shareOf != null)).toBe(false)
    expect(p.rows.some((r) => r.line === 6)).toBe(true)
  })

  it('refuses rows outside the contract period and in a month whose closing is approved', async () => {
    const { s } = service([{ id: 'r-aug', period: '2026-08', status: 'closed' }, SEP_DRAFT])
    const p = await s.preview(member('owner'), 'e-1', SAMPLE, request())
    expect(p.notImported.find((r) => r.line === 7)?.reason).toBe(
      'The month-end closing of August 2026 is approved; send it back to add lines'
    )
    const one = await s.preview(
      member('owner'),
      'e-1',
      {
        originalname: 'x.csv',
        buffer: Buffer.from(
          'Date,Name,Amount,Split\n06/30/2026,Bright Path,10.00,Office Supplies\n'
        ),
      },
      {
        columns: { date: 'Date', vendor: 'Name', amount: 'Amount', category: 'Split' },
        categories: CATEGORIES,
      }
    )
    expect(one.notImported[0].reason).toBe('Outside the contract period (2026-07-01 to 2027-06-30)')
  })

  it("files a row dated in the grace period on the contract's first month, and refuses one before it (#92)", async () => {
    const { s, prisma } = service([{ id: 'r-jul', period: '2026-07', status: 'draft' }])
    Object.assign((await prisma.engagement.findFirst())!, { graceBefore: 30, graceAfter: 0 })
    const p = await s.preview(
      member('owner'),
      'e-1',
      {
        originalname: 'x.csv',
        buffer: Buffer.from(
          'Date,Name,Amount,Split\n06/15/2026,Bright Path,10.00,Office Supplies\n05/31/2026,Bright Path,12.00,Office Supplies\n'
        ),
      },
      {
        columns: { date: 'Date', vendor: 'Name', amount: 'Amount', category: 'Split' },
        categories: CATEGORIES,
      }
    )
    expect(p.rows.map((r) => [r.date, r.period])).toEqual([['2026-06-15', '2026-07']])
    expect(p.notImported.map((r) => r.reason)).toEqual([
      "Outside the award's dates with its grace period (2026-06-01 to 2027-06-30)",
    ])
  })

  it('flags a row imported before, and keeps identical purchases and split lines as rows of their own', async () => {
    const csv =
      'Date,Num,Name,Memo,Amount,Split\n' +
      '09/02/2026,2105,Bright Path Office Supply,Lab supplies,212.18,Office Supplies\n' +
      '09/03/2026,,Lakeside Transit Co.,Bus passes,320.00,Participant Training\n' +
      '09/03/2026,,Lakeside Transit Co.,Bus passes,320.00,Participant Training\n' +
      '09/03/2026,,Lakeside Transit Co.,Bus passes,320.00,Travel\n'
    const file = { originalname: 'x.csv', buffer: Buffer.from(csv) }
    const columns = {
      date: 'Date',
      vendor: 'Name',
      memo: 'Memo',
      amount: 'Amount',
      reference: 'Num',
      category: 'Split',
    }
    const rows = transactionsOf(
      tableOf(
        csv
          .trim()
          .split('\n')
          .map((l) => l.split(','))
      ),
      columns
    )
    const { s } = service(undefined, [
      {
        itemNumber: '2105',
        reportLine: 'program-costs',
        importFingerprint: fingerprintOf(rows[0]!),
      },
      { itemNumber: 'IMP-1', reportLine: 'wex', importFingerprint: null },
    ])
    const p = await s.preview(member('owner'), 'e-1', file, { columns, categories: CATEGORIES })
    expect(p.notImported.map((r) => [r.line, r.reason])).toEqual([[2, 'Already imported']])
    // A generated item number never takes one the engagement has.
    expect(p.rows.map((r) => [r.line, r.itemNumber])).toEqual([
      [3, 'IMP-2'],
      [4, 'IMP-3'],
      [5, 'IMP-4'],
    ])

    // The same file again: each identical row is refused as the one it was, none twice.
    const again = service(
      undefined,
      fingerprintsOf(rows).map((importFingerprint, i) => ({
        itemNumber: `IMP-${i + 1}`,
        reportLine: 'program-costs',
        importFingerprint,
      }))
    )
    const q = await again.s.preview(member('owner'), 'e-1', file, {
      columns,
      categories: CATEGORIES,
    })
    expect(q.rows).toEqual([])
    expect(q.notImported.map((r) => r.reason)).toEqual(Array(4).fill('Already imported'))
  })

  describe('a line Month End Close saved from the books', () => {
    const CSV =
      'Date,Num,Name,Memo,Amount,Split\n' +
      '09/02/2026,2105,Bright Path Office Supply,Lab supplies,212.18,Office Supplies\n' +
      '09/03/2026,,Lakeside Transit Co.,Bus passes,320.00,Participant Training\n'
    const columns = {
      date: 'Date',
      vendor: 'Name',
      memo: 'Memo',
      amount: 'Amount',
      reference: 'Num',
      category: 'Split',
    }
    const saved = {
      itemNumber: 'QB-2105',
      reportLine: 'program-costs',
      importFingerprint: null,
      booksKey: '2026-09:2105:office supplies::1',
      date: new Date('2026-09-02T00:00:00Z'),
      vendor: 'Bright Path Office Supply',
      allocatedAmount: 212.18,
    }
    const file = { originalname: 'x.csv', buffer: Buffer.from(CSV) }

    it('skips a row with its date, amount and payee as a possible duplicate, and imports it when asked', async () => {
      const { s } = service(undefined, [saved])
      const p = await s.preview(member('bookkeeper'), 'e-1', file, {
        columns,
        categories: CATEGORIES,
      })
      expect(p.rows.map((r) => r.line)).toEqual([3])
      expect(p.duplicates.map((d) => [d.line, d.importAnyway, d.saved.itemNumber])).toEqual([
        [2, false, 'QB-2105'],
      ])
      expect(p.notImported.map((r) => [r.line, r.reason])).toEqual([
        [2, 'Possible duplicate of QB-2105, saved by Month End Close'],
      ])

      // A blank reason is no answer: the row stays skipped.
      const blank = await s.preview(member('bookkeeper'), 'e-1', file, {
        columns,
        categories: CATEGORIES,
        importAnyway: { '2': '  ' },
      })
      expect(blank.rows.map((r) => r.line)).toEqual([3])

      const why = { columns, categories: CATEGORIES, importAnyway: { '2': ' A second order ' } }
      const q = await s.preview(member('bookkeeper'), 'e-1', file, why)
      expect(q.rows.map((r) => r.line)).toEqual([2, 3])
      expect(q.duplicates.map((d) => [d.line, d.importAnyway, d.reason])).toEqual([
        [2, true, 'A second order'],
      ])
      expect(q.notImported).toEqual([])

      const { s: s2, prisma } = service(undefined, [saved])
      await s2.import(member('bookkeeper'), 'e-1', file, why)
      const data = (
        prisma.expense.createMany.mock.calls[0]![0] as { data: Record<string, unknown>[] }
      ).data
      expect(data.map((d) => d.duplicateReason)).toEqual(['A second order', undefined])
    })

    it('puts a reason only on a row that is a possible duplicate, never on another line', async () => {
      const { s, prisma } = service(undefined, [saved])
      await s.import(member('bookkeeper'), 'e-1', file, {
        columns,
        categories: CATEGORIES,
        importAnyway: { '3': 'Not a duplicate at all' },
      })
      const data = (
        prisma.expense.createMany.mock.calls[0]![0] as { data: Record<string, unknown>[] }
      ).data
      expect(data.map((d) => d.duplicateReason)).toEqual([undefined])
    })

    it('keeps a skipped possible duplicate on Maps to when the file has no category column', async () => {
      const { s } = service(undefined, [saved])
      const p = await s.preview(member('bookkeeper'), 'e-1', file, {
        columns: { ...columns, category: undefined },
        categories: {},
      })
      expect(p.assignable.map((r) => r.line)).toContain(2)
      expect(p.duplicates.map((d) => d.line)).toEqual([2])
    })

    it('never takes a row of another day or amount for one', async () => {
      const { s } = service(undefined, [
        { ...saved, allocatedAmount: 212.2 },
        { ...saved, itemNumber: 'QB-3', booksKey: 'k3', date: new Date('2026-09-01T00:00:00Z') },
      ])
      const p = await s.preview(member('bookkeeper'), 'e-1', file, {
        columns,
        categories: CATEGORIES,
      })
      expect(p.rows.map((r) => r.line)).toEqual([2, 3])
      expect(p.duplicates).toEqual([])
    })

    it('flags the same day and amount whatever the payee, and a cent off, as Month End Close does', async () => {
      const { s } = service(undefined, [
        { ...saved, booksKey: 'k2', vendor: 'BRIGHTPATH #0042', allocatedAmount: 212.19 },
      ])
      const p = await s.preview(member('bookkeeper'), 'e-1', file, {
        columns,
        categories: CATEGORIES,
      })
      expect(p.rows.map((r) => r.line)).toEqual([3])
      expect(p.duplicates.map((d) => [d.line, d.saved.vendor])).toEqual([[2, 'BRIGHTPATH #0042']])
    })
  })

  it('refuses an amount written another way (1.234,50) instead of reading it as 1.23', async () => {
    const csv =
      'Date,Name,Amount,Split\n' +
      '09/02/2026,Bright Path Office Supply,"1.234,50",Office Supplies\n' +
      '09/03/2026,Lakeside Transit Co.,12.345,Travel\n' +
      '09/04/2026,Lakeside Transit Co.,"1,234.50",Travel\n'
    const file = { originalname: 'x.csv', buffer: Buffer.from(csv) }
    const columns = { date: 'Date', vendor: 'Name', amount: 'Amount', category: 'Split' }
    const { s } = service()
    const p = await s.preview(member('owner'), 'e-1', file, { columns, categories: CATEGORIES })
    expect(p.notImported.map((r) => [r.line, r.reason])).toEqual([
      [2, expect.stringMatching(/cannot be read: write it like 1,234.50/)],
      [3, expect.stringMatching(/cannot be read/)],
    ])
    expect(p.rows.map((r) => r.amount)).toEqual([1234.5])
  })

  it('gives a reference another line already uses a suffix, so the item number stays unique on its line', async () => {
    const csv =
      'Date,Num,Name,Amount,Split\n09/02/2026,2105,Bright Path,10.00,Office Supplies\n09/03/2026,2105,Bright Path,11.00,Office Supplies\n'
    const { s } = service(undefined, [
      { itemNumber: '2105', reportLine: 'program-costs', importFingerprint: null },
    ])
    const p = await s.preview(
      member('owner'),
      'e-1',
      { originalname: 'x.csv', buffer: Buffer.from(csv) },
      {
        columns: {
          date: 'Date',
          vendor: 'Name',
          amount: 'Amount',
          reference: 'Num',
          category: 'Split',
        },
        categories: CATEGORIES,
      }
    )
    expect(p.rows.map((r) => r.itemNumber)).toEqual(['2105-2', '2105-3'])
  })

  it('refuses a mapping to a budget line the engagement does not use', async () => {
    const { s } = service()
    await expect(
      s.preview(member('owner'), 'e-1', SAMPLE, request({ categories: { Rent: 'personnel' } }))
    ).rejects.toThrow(BadRequestException)
  })

  it.each(['owner', 'bookkeeper'] as Role[])(
    'lets the %s import: months started as drafts, one line each row, one log line, the checks run again',
    async (role) => {
      const { s, prisma, checks, log } = service([SEP_DRAFT])
      const result = await s.import(member(role), 'e-1', SAMPLE, request())
      expect(prisma.monthlyReport.create).toHaveBeenCalledTimes(1)
      expect(prisma.monthlyReport.create).toHaveBeenCalledWith({
        data: {
          engagementId: 'e-1',
          period: '2026-08',
          dueDate: new Date('2026-09-12T23:59:59Z'),
        },
      })
      const rows = prisma.expense.createMany.mock.calls[0][0].data as Record<string, unknown>[]
      expect(rows).toHaveLength(11)
      expect(rows[0]).toEqual({
        engagementId: 'e-1',
        monthlyReportId: 'r-new-2026-08',
        itemNumber: '2101',
        date: new Date('2026-08-04T00:00:00Z'),
        vendor: 'Bright Path Office Supply',
        memo: 'Printer paper, toner',
        account: 'Checking',
        totalCost: '186.40',
        allocatedAmount: '186.40',
        allocationType: 'direct',
        budgetLineId: 'supplies',
        reportLine: 'program-costs',
        importFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        createdById: `u-${role}-${W}`,
        payrollKind: null,
      })
      expect(new Set(rows.map((r) => r.monthlyReportId))).toEqual(
        new Set(['r-new-2026-08', 'r-sep'])
      )
      expect(checks.refresh.mock.calls.map((c) => c[0])).toEqual(['r-new-2026-08', 'r-sep'])
      expect(log.entries).toHaveLength(1)
      const line = log.entries[0]
      expect(line).toMatchObject({
        workspaceId: W,
        resource: 'expense',
        action: 'create',
        description: 'Imported 11 transactions into Coding Pathway from a CSV file: 2 months',
      })
      expect(line.changes?.slice(0, 5)).toEqual([
        { field: 'Transactions', after: '11' },
        { field: 'Total', after: '6069.73' },
        { field: 'August 2026', after: '4 transactions, $2,356.40 (month started)' },
        { field: 'September 2026', after: '7 transactions, $3,713.33' },
        { field: 'Not imported', after: '8' },
      ])
      // Counts and totals only: no payee or memo of any row reaches the log.
      expect(JSON.stringify(line)).not.toContain('Bright Path')
      expect(JSON.stringify(line)).not.toContain('Printer paper')
      expect(result).toMatchObject({ imported: 11, total: 6069.73, notImported: 8, report: null })
    }
  )

  it('starts no month on a lost proposal, as Start month refuses one (#89 review)', async () => {
    const { s, prisma, writes } = service([SEP_DRAFT])
    ;(prisma as Record<string, unknown>).engagement = scoped({
      ...engagement([SEP_DRAFT]),
      status: 'lost',
    })
    await expect(s.import(member('owner'), 'e-1', SAMPLE, request())).rejects.toThrow(
      'This proposal was marked lost; undo that before starting a month'
    )
    for (const w of writes) expect(w).not.toHaveBeenCalled()
  })

  it('answers with the month page it was started from', async () => {
    const { s, reports } = service()
    const result = await s.import(member('owner'), 'e-1', SAMPLE, request({ reportId: 'r-sep' }))
    expect(reports.fresh).toHaveBeenCalledWith(expect.anything(), 'r-sep')
    expect(result.report).toEqual({ id: 'r-sep' })
    await expect(
      s.import(member('owner'), 'e-1', SAMPLE, request({ reportId: 'r-other' }))
    ).rejects.toThrow(NotFoundException)
  })

  it('imports nothing and logs nothing when no row is ready and no answer is new', async () => {
    const { s, writes, log } = service([AUG_SUBMITTED, { ...SEP_DRAFT, status: 'submitted' }])
    await expect(
      s.import(
        member('owner'),
        'e-1',
        SAMPLE,
        request({ categories: {}, saveAs: 'QuickBooks mapping' })
      )
    ).rejects.toThrow(/Nothing to import/)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('keeps new category answers on the list even when no row is ready', async () => {
    const { s, aliases } = service([AUG_SUBMITTED, { ...SEP_DRAFT, status: 'submitted' }])
    const result = await s.import(member('owner'), 'e-1', SAMPLE, request())
    expect(result).toMatchObject({ imported: 0, months: [] })
    expect(aliases.learn).toHaveBeenCalled()
  })

  it('saves the mapping by name on the workspace, with its own line', async () => {
    const { s, prisma, log } = service()
    await s.import(
      member('bookkeeper'),
      'e-1',
      SAMPLE,
      request({ saveAs: '  QuickBooks mapping ' })
    )
    expect(prisma.importMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: W,
        name: 'QuickBooks mapping',
        columns: COLUMNS,
        // The columns only: the categories go on the QuickBooks names list (#132).
        categories: {},
        headers: expect.arrayContaining(['Date', 'Split']),
      }),
    })
    expect(log.entries[0]).toMatchObject({
      resource: 'workspace',
      action: 'create',
      description: 'Saved the import mapping QuickBooks mapping',
    })
    expect(log.entries).toHaveLength(2)
    await expect(
      s.import(member('bookkeeper'), 'e-1', SAMPLE, request({ saveAs: ' ' }))
    ).rejects.toThrow(/Name the mapping/)
  })

  describe('Payroll transactions confirmation', () => {
    // A payroll provider's run as an accounting export has it (fictional): its work-experience pay, and a fee.
    const file = {
      originalname: 'books.csv',
      buffer: Buffer.from(
        [
          'Date,Name,Memo/Description,Amount,Num,Account,Split',
          '09/25/2026,PayPeople Payroll,Run 09/25,-784.00,PR-1,63103 Payroll Expenses:Salaries - Work Experience (WEX),Payroll',
          '09/25/2026,PayPeople Payroll,Run 09/25 fees,-12.00,PR-2,63301 Payroll Expenses:Payroll Fees,Supplies',
        ].join('\n')
      ),
    }

    it('finds payroll by account, keeps fees as expenses, and waits for a line that holds its kind', async () => {
      const { s } = service()
      const p = await s.preview(
        member('owner'),
        'e-1',
        file,
        request({ categories: { Supplies: 'supplies', Payroll: 'supplies' } })
      )
      expect(p.payroll.map((r) => [r.line, r.found, r.included, r.kind, r.budgetLineName])).toEqual(
        [[2, true, true, 'participant-pay', null]]
      )
      // No budget line here holds participant pay yet: the row waits, with the reason.
      expect(p.notImported.map((r) => r.reason)).toContain(
        'Payroll: no budget line has "Participant pay" ticked'
      )
      expect(p.rows.map((r) => r.vendor)).toEqual(['PayPeople Payroll'])
      expect(p.categories.map((c) => c.value)).toEqual(['Supplies'])
    })

    it('changes a row imported before when its payroll choice is different now, and skips it when not', async () => {
      const cats = { Supplies: 'supplies', Payroll: 'supplies' }
      // Imported once as an expense: its fingerprint is what a second import knows it by.
      const first = service()
      await first.s.import(
        member('owner'),
        'e-1',
        file,
        request({ categories: cats, payroll: { '2': false } })
      )
      const rows = first.prisma.expense.createMany.mock.calls[0][0].data as {
        itemNumber: string
        reportLine: string
        importFingerprint: string
      }[]
      const wex = rows.find((x) => x.itemNumber === 'PR-1')!
      // As though the first import had kept it as payroll.
      const again = service(
        [AUG_SUBMITTED, SEP_DRAFT],
        [{ ...wex, id: 'x-9', payrollKind: 'participant-pay' } as never]
      )
      const same = await again.s.preview(
        member('owner'),
        'e-1',
        file,
        request({ categories: cats })
      )
      expect(same.updates).toEqual([])
      expect(same.notImported.map((r) => r.reason)).toContain('Already imported')
      const changed = await again.s.preview(
        member('owner'),
        'e-1',
        file,
        request({ categories: cats, payroll: { '2': false } })
      )
      expect(changed.updates).toEqual([
        expect.objectContaining({
          line: 2,
          itemNumber: 'PR-1',
          change: 'Now an expense, not payroll',
        }),
      ])
    })

    it('changes a row imported before on the month it was saved on, not the month its date files in now (#92)', async () => {
      const cats = { Supplies: 'supplies', Payroll: 'supplies' }
      const first = service()
      await first.s.import(
        member('owner'),
        'e-1',
        file,
        request({ categories: cats, payroll: { '2': false } })
      )
      const rows = first.prisma.expense.createMany.mock.calls[0][0].data as {
        itemNumber: string
        reportLine: string
        importFingerprint: string
      }[]
      const wex = rows.find((x) => x.itemNumber === 'PR-1')!
      // Saved on August (the contract's dates moved since): August is the month the change is made on.
      const saved = [
        {
          ...wex,
          id: 'x-9',
          payrollKind: 'participant-pay',
          monthlyReport: { period: '2026-08' },
        } as never,
      ]
      const augDraft = { ...AUG_SUBMITTED, status: 'draft' }
      const open = await service([augDraft, SEP_DRAFT], saved).s.preview(
        member('owner'),
        'e-1',
        file,
        request({ categories: cats, payroll: { '2': false } })
      )
      expect(open.updates).toEqual([expect.objectContaining({ line: 2, period: '2026-08' })])
      // August submitted: the change waits, though September is a draft.
      const locked = await service([AUG_SUBMITTED, SEP_DRAFT], saved).s.preview(
        member('owner'),
        'e-1',
        file,
        request({ categories: cats, payroll: { '2': false } })
      )
      expect(locked.updates).toEqual([])
      expect(locked.notImported.find((r) => r.line === 2)?.reason).toMatch(/^August 2026 is /)
    })

    it('imports a row the person says is not payroll as an expense, by its category', async () => {
      const { s } = service()
      const p = await s.preview(
        member('owner'),
        'e-1',
        file,
        request({
          categories: { Supplies: 'supplies', Payroll: 'supplies' },
          payroll: { '2': false },
        })
      )
      expect(p.payroll[0]).toMatchObject({ line: 2, found: true, included: false })
      expect(p.rows).toHaveLength(2)
    })
  })
})
