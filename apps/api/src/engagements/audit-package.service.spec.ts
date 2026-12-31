import { NotFoundException } from '@nestjs/common'
import { strFromU8, unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import type { Role } from '@ad/types'
import type { Caller } from '../core/caller'
import { encryptedPdf } from '../payroll/testing'
import { AuditPackageService, csv, packageListing } from './audit-package.service'

/**
 * The zip is laid out the way the funder's own package is (see the README it writes). These cases pin that
 * layout: folder names, file names, the CSVs, what a statement shared by several lines does, and what a
 * bookkeeper's copy leaves out.
 */
const W = 'ws-1'
const doc = (id: string, fileName: string, kind: string, extra: Partial<Doc> = {}): Doc => ({
  id,
  workspaceId: W,
  engagementId: 'e-1',
  storageKey: `${W}/e-1/general/${id}`,
  fileName,
  kind,
  sensitivity: 'financial',
  period: null,
  uploadedAt: new Date('2026-10-01T00:00:00Z'),
  ...extra,
})
type Doc = {
  id: string
  workspaceId: string
  engagementId: string | null
  storageKey: string
  fileName: string
  kind: string
  sensitivity: string
  period: string | null
  uploadedAt: Date
}

const statement = doc('d-stmt', '2026-09 Bank Statement.pdf', 'bank-statement')
const register = doc('d-reg', 'RYS-13 payroll register.pdf', 'payroll-register')
const timesheet = doc('d-ts', 'RYS-13 timesheets.pdf', 'timesheet')
const stub = doc('d-stub', 'Jordan pay stub.pdf', 'pay-stub', { sensitivity: 'personal' })

const engagement = () => ({
  id: 'e-1',
  workspaceId: W,
  name: 'Coding Pathway',
  number: 'DEMO-1',
  funder: 'Demo Workforce Board',
  periodStart: new Date('2026-07-01T00:00:00Z'),
  periodEnd: new Date('2027-06-30T00:00:00Z'),
  awardAmount: 125000,
  preparerName: 'Dana Okafor',
  preparerOrganization: null,
  authorizerName: 'Sam Whitfield',
  authorizerOrganization: 'Riverbend Youth Services',
  tracks: ['proposal', 'award-letter', 'contract'],
  waivers: { 'budget-narrative': 'this funder does not use one' },
  ruleSets: [] as string[],
  ownRuleSets: false,
  awardTerms: {},
  eligibilityItems: [
    { key: 'enrollment-form', label: 'Enrollment form', required: true },
    { key: 'proof-of-age', label: 'Proof of age', required: true },
  ],
  workspace: { name: 'Riverbend Youth Services', ruleSets: [] as string[] },
  documents: [
    doc('d-prop', 'proposal.pdf', 'proposal'),
    doc('d-award', 'award.pdf', 'award-letter'),
    doc('d-contract', 'contract.pdf', 'contract'),
    doc('d-letter', 'to the auditors.pdf', 'audit-letter'),
    doc('d-memo', 'memo.pdf', 'other'),
    doc('d-signed', 'signed Sep.pdf', 'signed-report', { period: '2026-09' }),
  ],
  budgetLines: [],
  monthlyReports: [
    {
      period: '2026-09',
      // Submitted: an auditor's package holds submitted months only (#185).
      status: 'submitted',
      reopenings: [] as object[],
      explanations: [] as object[],
      expenses: [
        {
          itemNumber: 'RYS-11',
          date: new Date('2026-09-02T00:00:00Z'),
          vendor: 'Ledger & Co.',
          memo: 'Monthly accounting',
          account: '60701',
          totalCost: 3000,
          allocatedAmount: 555,
          allocationType: 'payroll',
          allocationNote: '18.5% of payroll hours',
          reportLine: 'program-costs',
          documents: [
            { purpose: 'invoice', document: doc('d-inv11', 'inv 11.pdf', 'invoice') },
            { purpose: 'payment', document: statement },
            {
              purpose: 'allocation',
              document: doc('d-alloc11', 'alloc 11.xlsx', 'allocation-calculation'),
            },
          ],
        },
        {
          itemNumber: 'RYS-16',
          date: new Date('2026-09-09T00:00:00Z'),
          vendor: 'Northline Computers',
          memo: null,
          account: null,
          totalCost: 5200,
          allocatedAmount: 5200,
          allocationType: 'direct',
          allocationNote: null,
          reportLine: 'program-costs',
          documents: [
            { purpose: 'invoice', document: doc('d-inv16', 'inv 16.pdf', 'invoice') },
            { purpose: 'payment', document: statement },
          ],
        },
        {
          itemNumber: 'RYS-13',
          date: new Date('2026-09-25T00:00:00Z'),
          vendor: 'PayPeople Payroll',
          memo: 'Work experience wages',
          account: '63103',
          totalCost: 280,
          allocatedAmount: 280,
          allocationType: 'direct',
          allocationNote: null,
          reportLine: 'wex',
          documents: [
            { purpose: 'timesheet', document: timesheet },
            { purpose: 'register', document: register },
          ],
        },
      ],
      wexPayments: [
        {
          payPeriodStart: new Date('2026-09-07T00:00:00Z'),
          payPeriodEnd: new Date('2026-09-20T00:00:00Z'),
          hours: 20,
          grossAmount: 280,
          participantId: 'p-1',
          participant: { displayName: 'Jordan Sample', participantId: '900001' },
          documents: [
            { purpose: 'timesheet', document: timesheet },
            { purpose: 'register', document: register },
            { purpose: 'payment', document: stub },
          ],
        },
      ],
    },
  ],
  participants: [
    {
      id: 'p-1',
      participantId: '900001',
      displayName: 'Jordan Sample',
      enrollmentStatus: 'new',
      currentStatus: 'active',
      documents: [
        {
          purpose: 'enrollment-form',
          document: doc('d-enr', 'Jordan enrollment.pdf', 'enrollment-form', {
            sensitivity: 'personal',
          }),
        },
        {
          purpose: 'proof-of-age',
          document: doc('d-age', 'Jordan birth certificate.pdf', 'eligibility-record', {
            sensitivity: 'personal',
          }),
        },
      ],
    },
    {
      // No submitted month pays Riley: not in an auditor's package (#185).
      id: 'p-2',
      participantId: '900002',
      displayName: 'Riley Example',
      enrollmentStatus: 'carryover',
      currentStatus: 'offboarded',
      documents: [
        {
          purpose: 'enrollment-form',
          document: doc('d-enr2', 'Riley enrollment.pdf', 'enrollment-form', {
            sensitivity: 'personal',
          }),
        },
      ],
    },
  ],
})

const caller = (role: Role): Caller => ({
  userId: `u-${role}`,
  displayName: `The ${role}`,
  memberships: [{ workspaceId: W, workspaceName: 'Riverbend Youth Services', role }],
  workspaceIds: [W],
})

const build = async (role: Role, e: object = engagement()) => {
  const prisma = {
    engagement: { findFirst: jest.fn().mockResolvedValue(e) },
    budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    budgetModification: { findMany: jest.fn().mockResolvedValue([]) },
  }
  const log = { log: jest.fn().mockResolvedValue(undefined) }
  const storage = {
    read: jest.fn(async (key: string) => Buffer.from(`bytes of ${key}`)),
    upload: jest.fn(),
    getSignedUrl: jest.fn(),
    delete: jest.fn(),
    deleteByPrefix: jest.fn(),
    putFile: jest.fn(),
  }
  // The service only touches engagement.findFirst, log.log and storage.read.
  const service = new AuditPackageService(prisma as never, log as never, storage)
  const out = await service.build(caller(role), 'e-1')
  const entries = unzipSync(new Uint8Array(out.bytes))
  const root = 'Coding Pathway (DEMO-1)'
  const paths = Object.keys(entries).map((p) => p.slice(root.length + 1))
  const text = (path: string) => strFromU8(entries[`${root}/${path}`]!)
  return { out, paths, text, log }
}

const MONTH = 'Months/September 2026 - $6,035.00'

describe('AuditPackageService', () => {
  it('lays the owner copy out like the funder package', async () => {
    const { out, paths, text, log } = await build('owner')
    expect(out.name).toBe('Coding Pathway (DEMO-1) - audit package.zip')
    expect(out.personal).toBe(true)

    // Root: the letter, the lists, the README and the index.
    expect(paths).toEqual(
      expect.arrayContaining([
        'Letter to the auditors - to the auditors.pdf',
        'Engagement records/01 Proposal - proposal.pdf',
        'Engagement records/02 Award letter - award.pdf',
        'Engagement records/04 Contract - contract.pdf',
        'Other records/memo.pdf',
        'Participants.csv',
        'README.txt',
        'Index.csv',
      ])
    )

    // The month: named with the amount billed; signed report, ledger, flat program-cost files.
    expect(paths).toEqual(
      expect.arrayContaining([
        `${MONTH}/Signed report - signed Sep.pdf`,
        `${MONTH}/Ledger.csv`,
        `${MONTH}/Payroll.csv`,
        `${MONTH}/Program Costs/RYS-11 - Ledger & Co. - $555.00 - 09.02.26 - Invoice.pdf`,
        `${MONTH}/Program Costs/RYS-11 - Ledger & Co. - $555.00 - 09.02.26 - Allocation worksheet.xlsx`,
        `${MONTH}/Program Costs/RYS-16 - Northline Computers - $5,200.00 - 09.09.26 - Invoice.pdf`,
        `${MONTH}/Proof of Purchase - Bank Statements/2026-09 Bank Statement.pdf`,
        `${MONTH}/Payroll and Timesheet Reports/RYS-13 payroll register.pdf`,
        `${MONTH}/Payroll and Timesheet Reports/RYS-13 timesheets.pdf`,
        `${MONTH}/WEX Documentation/Jordan Sample (900001)/Payroll Verification/Evidence of payment - Jordan pay stub.pdf`,
      ])
    )
    // A statement shared by two lines is filed once, not once per line; RYS-11 is a shared cost, so it also gets its
    // own copy, opening with the note of its share.
    expect(paths.filter((p) => p.includes('Bank Statement'))).toEqual([
      `${MONTH}/Proof of Purchase - Bank Statements/2026-09 Bank Statement.pdf`,
      `${MONTH}/Shared costs/RYS-11 - Ledger & Co./Evidence of payment - 2026-09 Bank Statement.pdf`,
    ])
    expect(paths.filter((p) => p.includes('payroll register'))).toHaveLength(1)
    expect(paths.some((p) => p.includes('Program Costs/RYS-13'))).toBe(false)

    // The ledger names every file behind a line, the shared statement included.
    const ledger = text(`${MONTH}/Ledger.csv`).split('\r\n')
    expect(ledger[0]).toBe(
      '"Item #","Date","Vendor","Memo","Account","Total cost","Allocated","Allocation type","Allocation note","Budget line","Report line","Files"'
    )
    expect(ledger[1]).toContain(
      '"RYS-11","2026-09-02","Ledger & Co.","Monthly accounting","60701","3000.00","555.00","payroll","18.5% of payroll hours","Needs a budget line","program-costs"'
    )
    expect(ledger[1]).toContain('Proof of Purchase - Bank Statements/2026-09 Bank Statement.pdf')
    expect(ledger[3]).toContain('Payroll and Timesheet Reports/RYS-13 payroll register.pdf')

    const payroll = text(`${MONTH}/Payroll.csv`).split('\r\n')
    expect(payroll[1]).toContain(
      '"Jordan Sample","900001","2026-09-07","2026-09-20","20.00","280.00"'
    )
    expect(payroll[1]).toContain('Payroll Verification/Evidence of payment - Jordan pay stub.pdf')

    // Every participant on the list; the eligibility folder for the roles that may open it.
    const list = text('Participants.csv').split('\r\n')
    expect(list[0]).toBe(
      '"Participant id","Name","Beginning enrollment status","Current status","Eligibility file"'
    )
    expect(list[1]).toBe('"900001","Jordan Sample","new","active","complete"')
    expect(list[2]).toBe(
      '"900002","Riley Example","carryover","offboarded","missing: Proof of age"'
    )
    expect(paths).toEqual(
      expect.arrayContaining([
        'Participant Eligibility and Enrollment Forms/Jordan Sample - 900001/Enrollment form - Jordan enrollment.pdf',
        'Participant Eligibility and Enrollment Forms/Jordan Sample - 900001/Proof of age - Jordan birth certificate.pdf',
        'Participant Eligibility and Enrollment Forms/Riley Example - 900002 - offboarded/Enrollment form - Riley enrollment.pdf',
      ])
    )

    // README: the layout and the records never issued; no list of the team's open checks.
    const readme = text('README.txt')
    expect(readme).toContain('Authorized by: Sam Whitfield, Riverbend Youth Services')
    expect(readme).toContain('budget-narrative: this funder does not use one')
    expect(readme).toContain('Participant Eligibility and Enrollment Forms/')
    expect(readme).not.toContain('CHECKS STILL OPEN')

    // The index carries the amount of each line.
    const index = text('Index.csv').split('\r\n')
    expect(index[0]).toBe(
      '"Step","Month","Item","Vendor or participant","Purpose","Amount","Document type","File","Uploaded"'
    )
    expect(index.find((l) => l.includes('"RYS-16"'))).toContain(
      '"06 Monthly ledger and proof","September 2026","RYS-16","Northline Computers","Invoice","5200.00"'
    )

    // Every download is logged as an export.
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-owner' }),
      expect.objectContaining({ workspaceId: W, resource: 'export', action: 'export' })
    )
    // README, Index, Participants, Budget vs actual, Ledger and Payroll are generated
    expect(out.files).toBe(paths.length - 6)
  })

  it('leaves personal records out of a bookkeeper copy and says so', async () => {
    const { out, paths, text } = await build('bookkeeper')
    expect(out.personal).toBe(false)
    expect(paths.some((p) => p.startsWith('Participant Eligibility'))).toBe(false)
    expect(paths.some((p) => p.includes('pay stub'))).toBe(false)
    // The list, the ledger and the month-level registers stay: they are not personal records.
    expect(paths).toEqual(
      expect.arrayContaining([
        'Participants.csv',
        `${MONTH}/Payroll.csv`,
        `${MONTH}/Payroll and Timesheet Reports/RYS-13 payroll register.pdf`,
      ])
    )
    expect(text('README.txt')).toContain('are personal records and are not in this copy')
  })

  it('says "personal records included" only when the copy holds one', async () => {
    const description = async (role: Role, e = engagement()) => {
      const prisma = {
        engagement: { findFirst: jest.fn().mockResolvedValue(e) },
        budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
      }
      const log = { log: jest.fn().mockResolvedValue(undefined) }
      const service = new AuditPackageService(prisma as never, log as never, {} as never)
      const plan = await service.plan(caller(role), 'e-1')
      await service.logExport(caller(role), plan)
      expect(log.log).toHaveBeenCalledTimes(1)
      return {
        plan,
        text: (log.log.mock.calls[0] as [unknown, { description: string }])[1].description,
      }
    }
    const owner = await description('owner')
    expect(owner.text).toBe(
      `Downloaded the audit package of Coding Pathway: ${owner.plan.objects.length} files, personal records included`
    )
    expect((await description('bookkeeper')).text).not.toContain('personal')
    // An owner's copy of an engagement with no personal record says nothing of them.
    const none = engagement()
    const noPersonal = {
      ...none,
      participants: none.participants.map((p) => ({ ...p, documents: [] })),
      monthlyReports: none.monthlyReports.map((r) => ({
        ...r,
        wexPayments: r.wexPayments.map((w) => ({ ...w, documents: [] })),
      })),
    }
    const plain = await description('owner', noPersonal as never)
    expect(plain.plan.personal).toBe(true)
    expect(plain.text).not.toContain('personal')
  })

  it("words a part's line from that part's own files", async () => {
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(engagement()) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const log = { log: jest.fn().mockResolvedValue(undefined) }
    const service = new AuditPackageService(prisma as never, log as never, {} as never)
    const plan = await service.plan(caller('owner'), 'e-1')
    const personal = [...plan.personalPaths]
    const financial = plan.objects.map(([p]) => p).filter((p) => !plan.personalPaths.has(p))
    expect(personal.length).toBeGreaterThan(0)
    const layout = (n: number, paths: string[]) => ({ n, fileName: 'x', sourceBytes: 0, paths })
    await service.logExport(caller('owner'), plan, { layout: layout(1, financial), total: 2 })
    await service.logExport(caller('owner'), plan, { layout: layout(2, personal), total: 2 })
    expect(
      log.log.mock.calls.map((c) => (c as [unknown, { description: string }])[1].description)
    ).toEqual([
      `Downloaded the audit package of Coding Pathway (part 1 of 2): ${financial.length} files`,
      `Downloaded the audit package of Coding Pathway (part 2 of 2): ${personal.length} file${personal.length === 1 ? '' : 's'}, personal records included`,
    ])
  })

  it('leaves an expense excluded from the grant out of every package but the copy before a delete (#116)', async () => {
    const e = engagement()
    const [september] = e.monthlyReports
    const excluded = {
      ...e,
      monthlyReports: [
        {
          ...september!,
          expenses: september!.expenses.map((x) =>
            x.itemNumber === 'RYS-16' ? { ...x, excludedFromGrant: true } : x
          ),
        },
      ],
    }
    for (const role of ['owner', 'auditor'] as const) {
      const { paths, text } = await build(role, excluded)
      expect(paths.some((p) => p.includes('RYS-16') || p.includes('Northline'))).toBe(false)
      const month = 'Months/September 2026 - $835.00'
      expect(paths).toContain(`${month}/Ledger.csv`)
      expect(text(`${month}/Ledger.csv`)).not.toContain('Northline')
    }
  })

  it('gives an auditor the personal records', async () => {
    const { out, paths } = await build('auditor')
    expect(out.personal).toBe(true)
    expect(paths.some((p) => p.startsWith('Participant Eligibility'))).toBe(true)
  })

  it("keeps an auditor's package to what the final report cites, and the team's whole (#185)", async () => {
    const auditor = (await build('auditor')).paths
    const owner = (await build('owner')).paths
    const has = (paths: string[], words: string) => paths.some((p) => p.includes(words))
    // A participant no submitted month pays, and a file kept with no month that is not an engagement record.
    for (const words of ['Riley', 'memo.pdf']) {
      expect(has(auditor, words)).toBe(false)
      expect(has(owner, words)).toBe(true)
    }
    expect(has(auditor, 'Jordan birth certificate')).toBe(true)
    expect(has(auditor, 'contract.pdf')).toBe(true)
  })

  it("leaves the months not yet submitted out of an auditor's package, and keeps them in the team's (#185)", async () => {
    const e = engagement()
    const september = e.monthlyReports[0]!
    const withDraft = {
      ...e,
      monthlyReports: [september, { ...september, period: '2026-10', status: 'draft' }],
    }
    const months = (paths: string[]) =>
      [...new Set(paths.filter((p) => p.startsWith('Months/')).map((p) => p.split('/')[1]!))].map(
        (m) => m.split(' - ')[0]
      )
    expect(months((await build('auditor', withDraft)).paths)).toEqual(['September 2026'])
    expect(months((await build('owner', withDraft)).paths)).toEqual([
      'September 2026',
      'October 2026',
    ])
  })

  it("gives any member the auditor's package from the final report (?final=1, #187): submitted months only", async () => {
    const e = engagement()
    const september = e.monthlyReports[0]!
    const withDraft = {
      ...e,
      monthlyReports: [september, { ...september, period: '2026-10', status: 'draft' }],
    }
    const service = new AuditPackageService(
      {
        engagement: { findFirst: jest.fn().mockResolvedValue(withDraft) },
        budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
        budgetModification: { findMany: jest.fn().mockResolvedValue([]) },
      } as never,
      { log: jest.fn() } as never,
      { read: jest.fn() } as never
    )
    const plan = await service.plan(caller('owner'), 'e-1', { final: true })
    const paths = [...Object.keys(plan.text), ...plan.objects.map(([path]) => path)]
    expect(paths.some((p) => p.includes('October 2026'))).toBe(false)
    expect(paths.some((p) => p.includes('September 2026'))).toBe(true)
    // Nor the participant no submitted month pays, as in an auditor's.
    expect(paths.some((p) => p.includes('Riley'))).toBe(false)
  })

  it('asks only for the caller workspaces, and answers 404 for an engagement of another one', async () => {
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(null) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const log = { log: jest.fn() }
    const storage = {
      read: jest.fn(),
      upload: jest.fn(),
      getSignedUrl: jest.fn(),
      delete: jest.fn(),
      deleteByPrefix: jest.fn(),
      putFile: jest.fn(),
    }
    const service = new AuditPackageService(prisma as never, log as never, storage)
    await expect(service.build(caller('owner'), 'e-other')).rejects.toThrow(NotFoundException)
    expect(prisma.engagement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'e-other', workspaceId: { in: [W] } } })
    )
    expect(storage.read).not.toHaveBeenCalled()
    expect(log.log).not.toHaveBeenCalled()
  })
})

describe('AuditPackageService: payroll lines marked on a bank statement', () => {
  const pdf = readFileSync(
    join(__dirname, '../../test/fixtures/statements/riverbend-2026-09-statement.pdf')
  )
  const mark = { page: 2, x: 48, y: 677, width: 520, height: 14.4 }
  it("highlights the line on the item's own copy, files the statement once as stored, and leaves it unchanged", async () => {
    const e = engagement()
    const month = e.monthlyReports[0]!
    const marked = {
      ...e,
      monthlyReports: [
        {
          ...month,
          expenses: month.expenses.map((x) =>
            x.itemNumber === 'RYS-13'
              ? {
                  ...x,
                  documents: [...x.documents, { purpose: 'payment', document: statement, mark }],
                }
              : x
          ),
        },
      ],
    }
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(marked) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const storage = {
      read: jest.fn(async (key: string) =>
        key === statement.storageKey ? Buffer.from(pdf) : Buffer.from(`bytes of ${key}`)
      ),
    }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      storage as never
    )
    const plan = await service.plan(caller('owner'), 'e-1')
    const [[copyPath, copyMarks]] = [...(plan.marks ?? new Map()).entries()]
    expect(copyPath).toMatch(
      /\/Payroll\/RYS-13 - .+\/Evidence of payment - 2026-09 Bank Statement\.pdf$/
    )
    expect(copyMarks).toEqual([mark])
    const out = await service.build(caller('owner'), 'e-1')
    const entries = unzipSync(new Uint8Array(out.bytes))
    const shared =
      entries[
        `Coding Pathway (DEMO-1)/${MONTH}/Proof of Purchase - Bank Statements/2026-09 Bank Statement.pdf`
      ]!
    expect(Buffer.from(shared).equals(pdf)).toBe(true)
    const copy = entries[copyPath]!
    expect(Buffer.from(copy).equals(pdf)).toBe(false)
    expect((await PDFDocument.load(copy)).getPageCount()).toBe(2)
    const copied = Object.entries(entries).find(([p]) => p.endsWith('Jordan pay stub.pdf'))!
    expect(strFromU8(copied[1])).toBe(`bytes of ${stub.storageKey}`)
    const readme = strFromU8(entries['Coding Pathway (DEMO-1)/README.txt']!)
    expect(readme).toContain('highlighted (the stored files are unchanged)')
    expect(readme).not.toContain('NOT DRAWN')
  })

  it("lists what the zip holds, each file with its record and an item's copy with its item, reading no file (#214)", async () => {
    const e = engagement()
    const month = e.monthlyReports[0]!
    const rys13 = month.expenses.find((x) => x.itemNumber === 'RYS-13')!
    const marked = {
      ...e,
      monthlyReports: [
        {
          ...month,
          status: 'submitted',
          expenses: month.expenses.map((x) =>
            x === rys13
              ? {
                  ...x,
                  id: 'x-13',
                  documents: [...x.documents, { purpose: 'payment', document: statement, mark }],
                }
              : x
          ),
        },
      ],
    }
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(marked) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
      budgetModification: { findMany: jest.fn().mockResolvedValue([]) },
    }
    const storage = { read: jest.fn() }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      storage as never
    )
    const listing = packageListing(
      await service.plan(caller('owner'), 'e-1', { final: true, listOnly: true })
    )
    expect(storage.read).not.toHaveBeenCalled()
    expect(listing.fileName).toBe('Coding Pathway (DEMO-1) - audit package.zip')
    const at = (path: string) => listing.files.find((f) => f.path === path)
    // The statement as stored, once in its month, and this line's own highlighted copy, which opens as that copy.
    expect(
      at(`${MONTH}/Proof of Purchase - Bank Statements/2026-09 Bank Statement.pdf`)
    ).toMatchObject({ document: { id: statement.id }, proofOf: null })
    const copy = listing.files.find((f) => /\/Payroll\/RYS-13 - /.test(f.path))!
    expect(copy).toMatchObject({
      document: { id: statement.id },
      proofOf: { target: 'expense', id: 'x-13' },
    })
    // The files the package writes itself have no record behind them.
    expect(at('README.txt')).toEqual({ path: 'README.txt', document: null, proofOf: null })
    expect(at(`${MONTH}/Ledger.csv`)?.document).toBeNull()
    // Sorted by path, as a tree reads them.
    const paths = listing.files.map((f) => f.path)
    expect(paths).toEqual([...paths].sort((x, y) => x.localeCompare(y)))
  })

  it('puts an encrypted statement in as stored and says in the README which marks are not drawn', async () => {
    const encrypted = Buffer.from(await encryptedPdf())
    const e = engagement()
    const month = e.monthlyReports[0]!
    const marked = {
      ...e,
      monthlyReports: [
        {
          ...month,
          expenses: month.expenses.map((x) =>
            x.itemNumber === 'RYS-13'
              ? {
                  ...x,
                  documents: [...x.documents, { purpose: 'payment', document: statement, mark }],
                }
              : x
          ),
        },
      ],
    }
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(marked) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const storage = {
      read: jest.fn(async (key: string) =>
        key === statement.storageKey ? encrypted : Buffer.from(`bytes of ${key}`)
      ),
    }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      storage as never
    )
    const out = await service.build(caller('owner'), 'e-1')
    const entries = unzipSync(new Uint8Array(out.bytes))
    const path = Object.keys(entries)
      .find((p) => p.includes('/Payroll/RYS-13 - '))!
      .slice('Coding Pathway (DEMO-1)/'.length)
    expect(Buffer.from(entries[`Coding Pathway (DEMO-1)/${path}`]!).equals(encrypted)).toBe(true)
    const readme = strFromU8(entries['Coding Pathway (DEMO-1)/README.txt']!)
    expect(readme).toContain('highlighted where it could be drawn (see MARKED LINES NOT DRAWN')
    expect(readme).toContain(
      `MARKED LINES NOT DRAWN\n  ${path}\n    The marked lines could not be drawn on this copy (encrypted, damaged or too large to open):\n      page 2, at 48, 677\n`
    )
  })
})

describe('AuditPackageService: a month reopened after it was submitted', () => {
  it('files the corrected signed copy, each copy submitted before, and Reopenings.csv; the README says so', async () => {
    const e = engagement()
    const corrected = doc('d-signed-2', 'signed Sep corrected.pdf', 'signed-report', {
      period: '2026-09',
      uploadedAt: new Date('2026-10-10T00:00:00Z'),
    })
    const reopened = {
      ...e,
      documents: [...e.documents, corrected],
      monthlyReports: e.monthlyReports.map((r) => ({
        ...r,
        reopenings: [
          {
            reopenedAt: new Date('2026-10-09T00:00:00Z'),
            reopenedByEmail: 'owner@example.test',
            reason: 'Rent line typo',
            submittedAt: new Date('2026-10-08T00:00:00Z'),
            approvedByName: 'Sam Whitfield',
            approvedAt: new Date('2026-10-05T00:00:00Z'),
            signedDocumentId: 'd-signed',
          },
        ],
      })),
    }
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(reopened) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const storage = { read: jest.fn(async (key: string) => Buffer.from(`bytes of ${key}`)) }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      storage as never
    )
    const out = await service.build(caller('bookkeeper'), 'e-1')
    const entries = unzipSync(new Uint8Array(out.bytes))
    const root = 'Coding Pathway (DEMO-1)'
    const text = (p: string) => strFromU8(entries[`${root}/${p}`]!)
    expect(text(`${MONTH}/Signed report - signed Sep corrected.pdf`)).toBe(
      `bytes of ${corrected.storageKey}`
    )
    expect(text(`${MONTH}/Earlier submissions/Signed report as submitted 2026-10-08.pdf`)).toBe(
      `bytes of ${W}/e-1/general/d-signed`
    )
    expect(text(`${MONTH}/Reopenings.csv`).split('\r\n')[1]).toBe(
      `"2026-10-08","Sam Whitfield","2026-10-05","2026-10-09","owner@example.test","Rent line typo","${MONTH}/Earlier submissions/Signed report as submitted 2026-10-08.pdf"`
    )
    expect(text('README.txt')).toContain('MONTHS REOPENED AFTER THEY WERE SUBMITTED')
    expect(text('README.txt')).toContain('September 2026: Reopened once after it was submitted')
  })
})

describe('AuditPackageService: the full copy taken before a deletion', () => {
  const orphan = doc('d-orphan', 'loose invoice.pdf', 'invoice', { period: '2026-09' })
  const personalOrphan = doc('d-pers', 'loose id.pdf', 'eligibility-record', {
    sensitivity: 'personal',
  })
  const fixture = () => {
    const e = engagement()
    return {
      ...e,
      kind: 'grant',
      ruleSets: ['federal-cost-principles'],
      ownRuleSets: true,
      awardTerms: {
        adminCapPct: 8,
        foreignTravelAllowed: false,
        reportingForms: 'ETA-9130 quarterly',
        waivedApprovals: [{ ruleId: '2-cfr-200-439-equipment', citation: 'Section 2' }],
        dailyCaps: [
          { label: 'Lodging', amount: 150, unit: 'per night', outcome: 'needs-approval' },
        ],
        customTerms: [
          {
            covers: 'Reporting',
            plain: 'Send a photo log.',
            outcome: 'needs-approval',
            citation: 'Section 4',
          },
        ],
      },
      funderContact: 'Lee Park <lee@example.org>',
      indirectTerms: '10% de minimis',
      // The workspace's own facts on it (#95): one filled in, one left empty.
      workspace: {
        ...e.workspace,
        customFields: [
          {
            key: 'officer-a1b2',
            label: 'Program officer',
            type: 'text',
            kinds: ['grant'],
            required: true,
            options: [],
          },
          {
            key: 'counties-c3d4', // gitleaks:allow (a field key, not a secret)
            label: 'Counties served',
            type: 'multi',
            kinds: ['grant', 'contract'],
            required: false,
            options: [{ key: 'marion-0001', label: 'Marion' }],
          },
          // Unticked on a grant: an answer, "No". One for contracts only doesn't apply here.
          {
            key: 'insured-e5f6',
            label: 'Insured',
            type: 'checkbox',
            kinds: ['grant'],
            required: false,
            options: [],
          },
          {
            key: 'bonded-a7b8',
            label: 'Bonded',
            type: 'checkbox',
            kinds: ['contract'],
            required: false,
            options: [],
          },
        ],
      },
      customValues: { 'officer-a1b2': 'Dana Reyes' },
      documents: [...e.documents, orphan, personalOrphan],
      budgetLines: [
        {
          id: 'bl-wex',
          name: 'Work experience',
          category: 'wex',
          reportLine: 'wex',
          amount: 9000,
          narrative: 'Wages',
        },
      ],
      monthlyReports: e.monthlyReports.map((r) => ({
        ...r,
        status: 'submitted',
        dueDate: new Date('2026-10-12T00:00:00Z'),
        submittedAt: new Date('2026-10-10T00:00:00Z'),
        preparedByName: 'Dana Okafor',
        authorizedByName: 'Sam Whitfield',
        authorizedAt: new Date('2026-10-10T00:00:00Z'),
        closingNote: 'Approved by phone',
        sentBackReason: null,
        comments: null,
        isFinal: false,
        explanations: [
          {
            text: 'Behind pace: the laptops arrive in March.',
            confirmedAt: new Date('2026-10-09T00:00:00Z'),
            confirmedByEmail: 'book@ws-1.example.org',
            budgetLine: { name: 'Staff', sortOrder: 0 },
          },
        ],
        checks: [
          {
            code: 'missing-proof',
            severity: 'attention',
            source: 'rule',
            message: 'No invoice',
            status: 'waived',
            resolution: 'Vendor closed',
            resolvedAt: new Date('2026-10-02T00:00:00Z'),
          },
        ],
      })),
    }
  }
  const run = async (role: Role, complete: boolean, e: object = fixture()) => {
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(e) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const storage = {
      read: jest.fn(async (key: string) => Buffer.from(`bytes of ${key}`)),
    }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      storage as never
    )
    const plan = await service.plan(caller(role), 'e-1', { complete })
    const chunks: Uint8Array[] = []
    for await (const c of service.stream(plan)) chunks.push(c)
    const zip = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of chunks) {
      zip.set(c, at)
      at += c.length
    }
    return { plan, storage, entries: unzipSync(zip) }
  }
  const root = 'Coding Pathway (DEMO-1)'

  it('files what the layout does not reach, and adds the budget, months and checks', async () => {
    const { entries, plan } = await run('owner', true)
    const paths = Object.keys(entries).map((p) => p.slice(root.length + 1))
    expect(paths).toEqual(
      expect.arrayContaining([
        'Unfiled records/loose invoice.pdf',
        'Unfiled records/loose id.pdf',
        'Budget.csv',
        'Months.csv',
        'Checks.csv',
      ])
    )
    expect(strFromU8(entries[`${root}/Checks.csv`]!)).toContain('Vendor closed')
    expect(strFromU8(entries[`${root}/Custom workspace fields.csv`]!).split('\r\n')).toEqual([
      '"Field","Type","Applies to","Value"',
      '"Program officer","Text","Grant","Dana Reyes"',
      '"Insured","Checkbox","Grant","No"',
    ])
    // Every fact of the funders, not their shares alone (#96).
    expect(strFromU8(entries[`${root}/Funders.csv`]!).split('\r\n')).toEqual([
      '"Funding organization","Award number","Amount committed","Percentage of the award","Indirect rate","City","State","Country","Contact name","Contact email"',
      '"Demo Workforce Board","DEMO-1","125000.00","100","10% de minimis","","","","Lee Park","lee@example.org"',
    ])
    // Every award term, not a summary: this copy is all that is left after a deletion (#14).
    const rules = strFromU8(entries[`${root}/Rule sets and award terms.csv`]!).split('\r\n')
    expect(rules).toHaveLength(8)
    expect(rules[1]).toContain('"Rule set"')
    expect(rules[2]).toContain('"Administrative cost cap","8","%"')
    expect(rules[5]).toContain('2-cfr-200-439-equipment')
    expect(rules[6]).toContain('"Lodging","150","per night"')
    expect(rules[7]).toContain('Send a photo log.')
    expect(strFromU8(entries[`${root}/Months.csv`]!)).toContain('Approved by phone')
    // A delete never loses a month's budget line explanations (#115 review).
    expect(strFromU8(entries[`${root}/Budget line explanations.csv`]!)).toContain(
      '"Staff","Behind pace: the laptops arrive in March.","2026-10-09","book@ws-1.example.org"'
    )
    expect(strFromU8(entries[`${root}/Index.csv`]!)).toContain('Unfiled records')
    expect(strFromU8(entries[`${root}/README.txt`]!)).toContain('before the engagement was deleted')
    expect(plan.subject).toBe('Coding Pathway')
  })

  it('keeps an expense excluded from the grant in the copy before a delete, marked, and out of the billed amount (#116)', async () => {
    const f = fixture()
    const [september] = f.monthlyReports
    const excluded = {
      ...f,
      monthlyReports: [
        {
          ...september!,
          expenses: september!.expenses.map((x) =>
            x.itemNumber === 'RYS-16' ? { ...x, excludedFromGrant: true } : x
          ),
        },
      ],
    }
    const { entries } = await run('owner', true, excluded)
    const paths = Object.keys(entries)
    // Billed $835.00: the $5,200 laptops are the organization's own.
    const ledger = paths.find((p) => p.endsWith('Months/September 2026 - $835.00/Ledger.csv'))!
    expect(ledger).toBeDefined()
    const row = strFromU8(entries[ledger]!)
      .split('\r\n')
      .find((l) => l.includes('RYS-16'))
    expect(row).toContain('Excluded from the grant: paid by the organization.')
  })

  it('every stored file of the engagement is in the owner copy, and the plain package is unchanged', async () => {
    const full = await run('owner', true)
    const stored = new Set(Object.values(full.entries).map((b) => strFromU8(b)))
    for (const d of fixture().documents) expect(stored).toContain(`bytes of ${d.storageKey}`)
    const plain = await run('owner', false)
    expect(Object.keys(plain.entries).some((p) => p.includes('Unfiled'))).toBe(false)
    expect(Object.keys(plain.entries).some((p) => p.includes('Custom workspace'))).toBe(false)
  })

  it('reads every stored object once while streaming', async () => {
    const { storage, plan } = await run('owner', true)
    expect(storage.read).toHaveBeenCalledTimes(plan.objects.length)
  })
})

describe('csv', () => {
  it('keeps a negative amount a number and quotes anything a spreadsheet would run', () => {
    expect(
      csv([[-224, '-224.00', '-2240', '-2+3', '=1+1', '@x', '+5', '\tx', 'Ledger & Co.']])
    ).toBe(`"-224","-224.00","-2240","'-2+3","'=1+1","'@x","'+5","'\tx","Ledger & Co."`)
  })
})

describe('AuditPackageService: a workspace payroll file shared by engagements (GitHub issue #22)', () => {
  // One register filed for the whole workspace, linked from this engagement's participant pay with its highlights.
  const shared = doc('d-reg-ws', 'September register.pdf', 'payroll-register', {
    engagementId: null,
    period: '2026-09',
    storageKey: `${W}/workspace/2026-09/d-reg-ws.pdf`,
  })
  const marks = [{ page: 1, x: 50, y: 640, width: 200, height: 12, text: 'Jordan Sample 280.00' }]
  const withShared = () => {
    const e = engagement()
    const month = e.monthlyReports[0]!
    return {
      ...e,
      monthlyReports: [
        {
          ...month,
          // What the full copy before a deletion also reads of a month.
          status: 'draft',
          dueDate: new Date('2026-10-12T00:00:00Z'),
          submittedAt: null,
          preparedByName: null,
          authorizedByName: null,
          authorizedAt: null,
          closingNote: null,
          sentBackReason: null,
          comments: null,
          isFinal: false,
          checks: [],
          wexPayments: month.wexPayments.map((w) => ({
            ...w,
            documents: [
              ...w.documents.filter((d) => d.purpose !== 'register'),
              { purpose: 'register', document: shared, mark: marks[0], marks },
            ],
          })),
        },
      ],
    }
  }

  it('files the shared original once, as stored, and the item its own highlighted copy; the deletion copy too', async () => {
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(withShared()) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      { read: jest.fn(async (key: string) => Buffer.from(`bytes of ${key}`)) } as never
    )
    for (const complete of [false, true]) {
      const plan = await service.plan(caller('owner'), 'e-1', { complete })
      const of = plan.objects.filter((o) => o[1] === shared.storageKey).map((o) => o[0])
      expect(of).toEqual([
        `Coding Pathway (DEMO-1)/${MONTH}/Payroll and Timesheet Reports/September register.pdf`,
        expect.stringMatching(
          /\/WEX Documentation\/Jordan Sample \(900001\)\/Payroll Verification\/Payroll register - September register\.pdf$/
        ),
      ])
      expect([...(plan.marks ?? new Map()).values()]).toContainEqual(marks)
      // Never filed as an unfiled record of this engagement: it is the workspace's, reached through its link.
      expect(plan.objects.some((o) => o[0].includes('Unfiled') && o[1] === shared.storageKey)).toBe(
        false
      )
    }
  })

  it('reaches a workspace payroll file only through a link: one matched to nothing is never in the package', async () => {
    // The same month with the register linked from nothing: the workspace's file stays out, full copy included.
    const e = withShared()
    const month = e.monthlyReports[0]!
    const unlinked = {
      ...e,
      monthlyReports: [
        {
          ...month,
          wexPayments: month.wexPayments.map((w) => ({
            ...w,
            documents: w.documents.filter((d) => d.document.id !== shared.id),
          })),
        },
      ],
    }
    const prisma = {
      engagement: { findFirst: jest.fn().mockResolvedValue(unlinked) },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const service = new AuditPackageService(
      prisma as never,
      { log: jest.fn() } as never,
      { read: jest.fn(async (key: string) => Buffer.from(`bytes of ${key}`)) } as never
    )
    for (const complete of [false, true]) {
      const plan = await service.plan(caller('owner'), 'e-1', { complete })
      expect(plan.objects.some((o) => o[1] === shared.storageKey)).toBe(false)
    }
    // The engagement's own documents are asked by the engagement alone (a workspace file has none); a workspace file
    // comes in only as an item's link.
    const asked = prisma.engagement.findFirst.mock.calls[0][0] as {
      include: { documents: unknown }
    }
    expect(asked.include.documents).toEqual({
      orderBy: { uploadedAt: 'asc' },
      include: { budgetModifications: { select: { status: true } } },
    })
  })
})
