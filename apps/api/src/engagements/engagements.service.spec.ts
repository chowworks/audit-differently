import { Prisma } from '@prisma/client'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common'
import {
  blankFunder,
  DEFAULT_ELIGIBILITY_ITEMS,
  DEFAULT_TAG_TYPES,
  type EngagementInput,
  type Role,
} from '@ad/types'
import { member, OTHER, scoped, stranger, W } from '../core/testing/callers'
import { expectNoneOf, fakeLog } from '../core/testing/log'
import { EngagementsService, toFix } from './engagements.service'

/** Who may read and change an engagement, and that a foreign one is a 404 and nothing more. */
const engagement = () => ({
  id: 'e-1',
  workspaceId: W,
  kind: 'grant',
  name: 'Coding Pathway',
  funder: 'Demo Workforce Board',
  funderContact: null,
  solicitation: null,
  number: 'DEMO-1',
  status: 'active',
  tracks: ['proposal', 'award-letter', 'contract'],
  periodStart: new Date('2026-07-01T00:00:00Z'),
  periodEnd: new Date('2027-06-30T00:00:00Z'),
  graceBefore: 0,
  graceAfter: 0,
  proposalSubmittedOn: null,
  awardedOn: null,
  requestedAmount: null,
  awardAmount: 125000,
  tags: [] as string[],
  reportDueDay: 12,
  indirectTerms: null,
  reportTo: null,
  submissionMethod: null,
  preparerName: null,
  preparerOrganization: null,
  authorizerName: null,
  authorizerOrganization: null,
  eligibilityItems: [],
  waivers: {},
  ruleSets: [] as string[],
  ownRuleSets: false,
  workspace: {
    name: 'Riverbend Youth Services',
    tagTypes: DEFAULT_TAG_TYPES,
    ruleSets: ['federal-cost-principles'],
  },
  monthlyReports: [],
  documents: [],
  budgetLines: [],
  participants: [
    {
      id: 'p-1',
      participantId: '900001',
      displayName: 'Jordan Sample',
      enrollmentStatus: 'new',
      currentStatus: 'active',
      documents: [],
      // A submitted month pays them, so an auditor sees them (#185).
      wexPayments: [{ id: 'wx-1' }],
    },
    {
      id: 'p-3',
      participantId: '900003',
      displayName: 'Riley Example',
      enrollmentStatus: 'new',
      currentStatus: 'active',
      documents: [],
      // No submitted month pays them yet: not an auditor's.
      wexPayments: [],
    },
  ],
  _count: { budgetLines: 0 },
})

function service() {
  const prisma = {
    workspace: scoped({ id: W, tagTypes: DEFAULT_TAG_TYPES }),
    // The names other engagements' budget lines have, to suggest.
    budgetLine: { findMany: jest.fn().mockResolvedValue([]) },
    // What was spent on each budget line to date, and the participants' pay, counted on the line that holds it.
    expense: { findMany: jest.fn().mockResolvedValue([]) },
    wexPayment: { groupBy: jest.fn().mockResolvedValue([]) },
    // The net of saved budget modifications per line (#93); none in these tests.
    budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    // The most funders an award may have: none set, so the default.
    systemSetting: { findFirst: jest.fn().mockResolvedValue(null) },
    engagement: {
      ...scoped(engagement()),
      create: jest.fn().mockResolvedValue({ id: 'e-1' }),
      update: jest.fn(),
    },
    // The custom fields' lock a save of an engagement takes (pg_advisory_xact_lock).
    $queryRaw: jest.fn().mockResolvedValue([{ locked: 1 }]),
    monthlyReport: {
      findMany: jest.fn().mockResolvedValue([{ id: 'r-7' }, { id: 'r-8' }]),
      create: jest.fn(async ({ data }: { data: object }) => ({
        id: 'r-1',
        status: 'draft',
        submittedAt: null,
        ...data,
      })),
    },
    participant: {
      create: jest.fn(async ({ data }: { data: object }) => ({
        id: 'p-2',
        currentStatus: 'active',
        documents: [],
        ...data,
      })),
    },
  }
  const checks = { refresh: jest.fn().mockResolvedValue([]) }
  Object.assign(checks, {
    refreshEach: async (ids: string[]) => {
      for (const id of ids) await checks.refresh(id)
      return { months: ids.length, failed: 0 }
    },
  })
  const log = fakeLog(prisma)
  const writes = [
    prisma.engagement.create,
    prisma.engagement.update,
    prisma.monthlyReport.create,
    prisma.participant.create,
  ]
  return {
    service: new EngagementsService(prisma as never, checks as never, log as never),
    prisma,
    checks,
    log,
    writes,
  }
}

const input: EngagementInput = {
  workspaceId: W,
  kind: 'grant',
  name: 'Coding Pathway',
  eligibilityItems: [{ key: 'enrollment-form', label: 'Enrollment form', required: true }],
}
const newcomer = { participantId: '900002', displayName: 'Riley Example' }

/** The month checks: `refreshEach` runs `refresh` on each month, as the service does. */
function fakeChecks() {
  const checks = { refresh: jest.fn().mockResolvedValue([]) }
  return Object.assign(checks, {
    refreshEach: async (ids: string[]) => {
      for (const id of ids) await checks.refresh(id)
      return { months: ids.length, failed: 0 }
    },
  })
}

describe('EngagementsService', () => {
  it('answers a member of another workspace with 404 and writes nothing', async () => {
    const { service: s, log, writes } = service()
    const who = stranger()
    await expect(s.create(who, input)).rejects.toThrow(ForbiddenException)
    await expect(s.get(who, 'e-1')).rejects.toThrow(NotFoundException)
    await expect(s.update(who, 'e-1', { name: 'x' })).rejects.toThrow(NotFoundException)
    await expect(s.createReport(who, 'e-1', '2026-09')).rejects.toThrow(NotFoundException)
    await expect(s.createParticipant(who, 'e-1', newcomer)).rejects.toThrow(NotFoundException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('gives an auditor its submitted months only: their totals, no open checks, and their files (#185)', async () => {
    const { service: s, prisma } = service()
    const month = (id: string, period: string, status: string, billed: number) => ({
      id,
      period,
      status,
      dueDate: new Date(`${period}-12T00:00:00Z`),
      submittedAt: status === 'submitted' ? new Date(`${period}-10T00:00:00Z`) : null,
      expenses: [
        { allocatedAmount: billed, monthlyReportId: id, payrollKey: null, payrollKind: null },
      ],
      wexPayments: [] as { grossAmount: number }[],
      checks: [
        { severity: 'blocker', code: 'a', expenseId: 'x' },
        { severity: 'blocker', code: 'b', expenseId: 'x' },
        { severity: 'attention', code: 'c', expenseId: 'x' },
        { severity: 'attention', code: 'd', expenseId: 'y' },
      ],
      reopenings: [],
    })
    const file = (id: string, period: string | null, kind = period ? 'receipt' : 'contract') => ({
      id,
      workspaceId: W,
      engagementId: 'e-1',
      kind,
      sensitivity: 'financial',
      fileName: `${id}.pdf`,
      contentType: 'application/pdf',
      size: 1,
      period,
      uploadedAt: new Date('2026-10-01T00:00:00Z'),
    })
    const withMonths = {
      ...engagement(),
      monthlyReports: [
        month('r-7', '2026-07', 'submitted', 100),
        month('r-8', '2026-08', 'closed', 200),
        month('r-9', '2026-09', 'draft', 400),
      ],
      documents: [
        file('d-contract', null),
        file('d-jul', '2026-07'),
        file('d-jul-signed', '2026-07', 'signed-report'),
        file('d-sep', '2026-09'),
        file('d-sep-signed', '2026-09', 'signed-report'),
        {
          ...file('d-mod-draft', null, 'contract-modification'),
          budgetModifications: [{ status: 'draft' }],
        },
      ],
    }
    // The fake's rows are typed as the plain engagement's: this one carries months and files.
    prisma.engagement.findFirst.mockResolvedValue(withMonths as never)
    prisma.engagement.findMany.mockResolvedValue([withMonths] as never)

    for (const seen of [
      (await s.list(member('auditor')))[0]!,
      await s.get(member('auditor'), 'e-1'),
    ]) {
      expect(seen.reports.map((r) => r.period)).toEqual(['2026-07'])
      expect(seen.cumulativeBilled).toBe(100)
      expect(seen.reports[0]).toMatchObject({ openBlockers: 0, openAttention: 0 })
      // The engagement's records and July's signed copy; July's receipts are cited on July's page, not here, and a
      // contract modification only a draft budget modification holds is work in progress.
      expect(seen.documents.map((d) => d.id).sort()).toEqual(['d-contract', 'd-jul-signed'])
      // Only the participants a submitted month pays are counted.
      expect(seen.participantCount).toBe(1)
    }
    // Its spending on each budget line counts the submitted months only.
    expect(prisma.expense.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ monthlyReport: { status: 'submitted' } }),
      })
    )

    const owner = await s.get(member('owner'), 'e-1')
    expect(owner.reports.map((r) => r.status)).toEqual(['submitted', 'closed', 'draft'])
    expect(owner.cumulativeBilled).toBe(700)
    expect(owner.reports[2]).toMatchObject({ openBlockers: 1, openAttention: 1 })

    // September with a participant's payment: it counts, and the books' own row of that pay stops counting.
    const wages = { reportLine: 'wages', amount: 900, payroll: ['participant-pay'] }
    const paid = {
      ...month('r-9', '2026-09', 'draft', 400),
      expenses: [
        { allocatedAmount: 400, monthlyReportId: 'r-9', payrollKey: null, payrollKind: null },
        {
          allocatedAmount: 75,
          monthlyReportId: 'r-9',
          payrollKey: null,
          payrollKind: 'participant-pay',
        },
      ],
      wexPayments: [{ grossAmount: 80.5 }],
    }
    prisma.engagement.findMany.mockResolvedValue([
      { ...withMonths, budgetLines: [{ id: 'b-1', ...wages }], monthlyReports: [paid] },
    ] as never)
    const [counted] = await s.list(member('owner'))
    expect(counted!.reports[0]!.billedThisPeriod).toBe(480.5)
    prisma.engagement.findMany.mockResolvedValue([withMonths] as never)
    expect(owner.documents).toHaveLength(6)
    expect(owner.participantCount).toBe(2)
    expect(prisma.expense.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ monthlyReport: {} }) })
    )
  })

  it('scopes the list to the caller workspaces', async () => {
    const { service: s, prisma } = service()
    await s.list(stranger())
    expect(prisma.engagement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: { in: [OTHER] } } })
    )
  })

  it('lets an auditor read an engagement and change nothing', async () => {
    const { service: s, log, writes } = service()
    const who = member('auditor')
    const detail = await s.get(who, 'e-1')
    expect(detail.canManage).toBe(false)
    // Only the participants a submitted month pays (#185).
    expect(detail.participants.map((p) => p.id)).toEqual(['p-1'])
    // Opening it writes one line, with the participant rows it lists counted.
    expect(log.entries).toEqual([
      {
        workspaceId: W,
        resource: 'engagement',
        subjectId: 'e-1',
        action: 'read',
        description: 'Viewed Coding Pathway: 0 records, 1 participant',
      },
    ])
    await expect(s.create(who, input)).rejects.toThrow(ForbiddenException)
    await expect(s.update(who, 'e-1', { name: 'x' })).rejects.toThrow(ForbiddenException)
    await expect(s.createReport(who, 'e-1', '2026-09')).rejects.toThrow(ForbiddenException)
    await expect(s.createParticipant(who, 'e-1', newcomer)).rejects.toThrow(ForbiddenException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
  })

  it('marks only a proposal lost, logs it, undoes it, and starts no month on a lost one (#89)', async () => {
    const { service: s, prisma, log } = service()
    const owner = member('bookkeeper')
    // An active award is not a proposal.
    await expect(s.setLost(owner, 'e-1', true)).rejects.toThrow(BadRequestException)
    const proposal = { ...engagement(), status: 'proposed', awardAmount: null as unknown as number }
    prisma.engagement.findFirst.mockResolvedValue(proposal)
    log.entries.length = 0
    await s.setLost(owner, 'e-1', true)
    expect(prisma.engagement.update).toHaveBeenCalledWith({
      where: { id: 'e-1' },
      data: { status: 'lost' },
    })
    expect(log.entries[0]).toMatchObject({ description: 'Marked Coding Pathway lost (not funded)' })
    prisma.engagement.findFirst.mockResolvedValue({ ...proposal, status: 'lost' })
    await expect(s.createReport(owner, 'e-1', '2026-09')).rejects.toThrow(BadRequestException)
    prisma.engagement.update.mockClear()
    await s.setLost(owner, 'e-1', false)
    // Undo gives back the status its facts give: no award amount, a proposal.
    expect(prisma.engagement.update).toHaveBeenCalledWith({
      where: { id: 'e-1' },
      data: { status: 'proposed' },
    })
    await expect(s.setLost(member('auditor'), 'e-1', true)).rejects.toThrow(ForbiddenException)
  })

  afterEach(() => jest.useRealTimers())

  it("an owner gives it its own retention or puts it back on the workspace's, logged (#238)", async () => {
    // Today is fixed, so the reminder never depends on when the test runs.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    jest.setSystemTime(new Date('2026-12-22T12:00:00Z'))
    const { service: s, prisma, log } = service()
    prisma.engagement.findFirst.mockResolvedValue({
      ...engagement(),
      awardedOn: new Date('2024-02-29T00:00:00Z'),
      retentionOwn: false,
      retentionYears: null,
      workspace: { retentionYears: 7 },
    } as never)
    const r = await s.setRetention(member('owner'), 'e-1', true, 3)
    expect(prisma.engagement.update).toHaveBeenCalledWith({
      where: { id: 'e-1' },
      data: { retentionOwn: true, retentionYears: 3 },
    })
    // Feb 29 plus three years ends on Mar 1, still ahead of today.
    expect(r).toMatchObject({
      own: true,
      years: 3,
      workspaceYears: 7,
      endsOn: '2027-03-01',
      ended: false,
    })
    expect(log.entries.at(-1)).toMatchObject({
      description:
        'Set how long the documents of Coding Pathway are kept: 3 years after the award date',
      changes: [
        {
          field: 'Keep documents',
          before: "The workspace's setting",
          after: '3 years after the award date',
        },
      ],
    })
    // Back on the workspace's: any years sent are not kept.
    prisma.engagement.update.mockClear()
    await s.setRetention(member('owner'), 'e-1', false, 9)
    expect(prisma.engagement.update).not.toHaveBeenCalled()
    await expect(s.setRetention(member('owner'), 'e-1', true, 0)).rejects.toThrow(
      BadRequestException
    )
    for (const who of [member('bookkeeper'), member('auditor')])
      await expect(s.setRetention(who, 'e-1', true, 3)).rejects.toThrow(ForbiddenException)
    // Awarded long ago: the period has ended, so the reminder shows.
    prisma.engagement.findFirst.mockResolvedValue({
      ...engagement(),
      awardedOn: new Date('2019-06-01T00:00:00Z'),
      retentionOwn: false,
      retentionYears: null,
      workspace: { retentionYears: 7 },
    } as never)
    expect(await s.setRetention(member('owner'), 'e-1', true, 3)).toMatchObject({
      endsOn: '2022-06-01',
      ended: true,
    })
  })

  it('creates one without a checklist, so the defaults apply (the setup flow sends none)', async () => {
    const { service: s, prisma } = service()
    await s.create(member('bookkeeper'), { ...input, eligibilityItems: undefined })
    const data = prisma.engagement.create.mock.calls[0]![0].data
    expect(data).not.toHaveProperty('eligibilityItems')
  })

  it("refuses an auditor's engagement", async () => {
    const { service: s, prisma, log } = service()
    await expect(s.create(member('auditor'), input)).rejects.toThrow(ForbiddenException)
    expect(prisma.engagement.create).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('keeps the records it is told to, logs the change, and refuses any other record', async () => {
    const { service: s, prisma, log } = service()
    const who = member('bookkeeper')
    await s.create(who, { ...input, tracks: [] })
    expect(prisma.engagement.create.mock.calls[0]![0].data).toMatchObject({ tracks: [] })
    // Stored in the list's own order, whatever order it came in.
    await s.update(who, 'e-1', { tracks: ['contract', 'proposal'] })
    expect(prisma.engagement.update.mock.calls[0]![0].data).toMatchObject({
      tracks: ['proposal', 'contract'],
    })
    expect(log.entries.at(-1)!.changes).toContainEqual({
      field: 'Records kept',
      before: 'Proposal, Award letter, Signed contract',
      after: 'Proposal, Signed contract',
    })
    await expect(s.update(who, 'e-1', { tracks: ['audit' as never] })).rejects.toThrow(
      BadRequestException
    )
  })

  it('keeps an engagement code in capitals, logs it, and refuses a malformed or doubled one', async () => {
    const { service: s, prisma, log } = service()
    const who = member('bookkeeper')
    await s.update(who, 'e-1', { code: ' cp-26 ' })
    expect(prisma.engagement.update.mock.calls[0]![0].data).toMatchObject({ code: 'CP-26' })
    expect(log.entries.at(-1)!.changes).toContainEqual({
      field: 'Engagement code',
      before: null,
      after: 'CP-26',
    })
    for (const bad of ['x', 'has space', '-CP', 'C'.repeat(21)])
      await expect(s.update(who, 'e-1', { code: bad })).rejects.toThrow(BadRequestException)
    prisma.engagement.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('taken', {
        code: 'P2002',
        clientVersion: 'x',
        meta: { target: ['workspaceId', 'code'] },
      })
    )
    await expect(s.update(who, 'e-1', { code: 'YB' })).rejects.toThrow(
      'Another engagement in this workspace uses the code YB'
    )
  })

  it('names the engagement that already uses a contract number (#196)', async () => {
    const { service: s, prisma } = service()
    const who = member('bookkeeper')
    const other = { id: 'e-9', name: 'Youth Jobs 2025', funder: 'Riverbend Workforce Board' }
    // Asked from the page: a blank number asks nothing, an auditor is answered 404.
    expect(await s.numberInUse(who, W, '  ')).toBeNull()
    await expect(s.numberInUse(member('auditor'), W, 'C-1')).rejects.toThrow(NotFoundException)
    prisma.engagement.findFirst.mockResolvedValueOnce(other as never)
    expect(await s.numberInUse(who, W, ' C-1 ')).toEqual(other)
    expect(prisma.engagement.findFirst.mock.calls.at(-1)![0]).toMatchObject({
      where: { workspaceId: W, number: 'C-1' },
      select: { id: true, name: true, funder: true },
    })
    // Create refused for the same number carries it, with the words the page shows.
    prisma.engagement.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('taken', {
        code: 'P2002',
        clientVersion: 'x',
        meta: { target: ['workspaceId', 'number'] },
      })
    )
    prisma.engagement.findFirst.mockResolvedValueOnce(other as never)
    const refused = await s.create(who, { ...input, number: 'C-1' }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(BadRequestException)
    expect((refused as BadRequestException).getResponse()).toEqual({
      statusCode: 400,
      message: 'Youth Jobs 2025 (Riverbend Workforce Board) already uses this contract number',
      inUse: other,
    })
  })

  it.each(['owner', 'bookkeeper'] as Role[])('lets a %s create and change one', async (role) => {
    const { service: s, prisma } = service()
    const who = member(role)
    expect((await s.create(who, input)).canManage).toBe(true)
    expect(prisma.engagement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ workspaceId: W, status: 'proposed' }),
      })
    )
    await s.update(who, 'e-1', {
      eligibilityItems: [{ key: 'proof-of-age', label: 'Proof of age', required: true }],
      waivers: { 'budget-narrative': 'this funder does not use one' },
      // Another workspace named in the body changes nothing: the engagement stays where it is.
      workspaceId: OTHER,
    })
    const [{ data }] = prisma.engagement.update.mock.calls[0] as [{ data: Record<string, unknown> }]
    expect(data).toEqual({
      eligibilityItems: [{ key: 'proof-of-age', label: 'Proof of age', required: true }],
      waivers: { 'budget-narrative': 'this funder does not use one' },
      status: 'active',
    })
    expect(data).not.toHaveProperty('workspaceId')
    await s.createReport(who, 'e-1', '2026-09')
    expect(prisma.monthlyReport.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ engagementId: 'e-1' }) })
    )
    await s.createParticipant(who, 'e-1', newcomer)
    expect(prisma.participant.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ engagementId: 'e-1' }) })
    )
  })

  it("logs each change in the screen's words, with amounts and dates but no names, reasons or participants", async () => {
    const { service: s, log } = service()
    const who = member('bookkeeper')
    await s.create(who, { ...input, awardAmount: 90000, preparerName: 'Pat Preparer' })
    await s.update(who, 'e-1', { waivers: { 'award-letter': 'Issued by phone to Pat' } })
    await s.update(who, 'e-1', { awardAmount: 130000, funderContact: 'casey@funder.example' })
    await s.createReport(who, 'e-1', '2026-09')
    await s.createParticipant(who, 'e-1', newcomer)
    // One line per action, and none for the engagement each change hands back: that is not the page being opened.
    expect(log.log).not.toHaveBeenCalled()
    expect(log.entries.map((e) => [e.resource, e.action, e.subjectId, e.description])).toEqual([
      ['engagement', 'create', 'e-1', 'Created the engagement Coding Pathway'],
      ['engagement', 'update', 'e-1', 'Recorded that Coding Pathway has no award letter'],
      ['engagement', 'update', 'e-1', 'Changed the details of Coding Pathway'],
      ['report', 'create', 'r-1', 'Started September 2026 of Coding Pathway'],
      ['participant', 'create', 'p-2', 'Added a participant to Coding Pathway'],
    ])
    const changes = log.entries
    expect(changes[0]!.changes).toEqual(
      expect.arrayContaining([
        { field: 'Kind', after: 'Grant' },
        { field: 'Status', after: 'awarded' },
        { field: 'Award amount', after: '90000.00' },
        { field: 'Prepared by' },
        { field: 'Participant files' },
      ])
    )
    expect(changes[1]!.changes).toEqual([{ field: 'No award letter' }])
    expect(changes[2]!.changes).toEqual([
      { field: 'Funding organization contact' },
      { field: 'Award amount', before: '125000.00', after: '130000.00' },
    ])
    expect(changes[4]!.changes).toEqual([
      { field: 'Name' },
      { field: 'Participant number' },
      { field: 'Enrollment' },
    ])
    expectNoneOf(log.entries, ['Pat Preparer', 'to Pat', 'casey@', 'Riley', '900002'])
  })

  it("tags a new participant from the workspace's list, logging the field by name alone", async () => {
    const { service: s, prisma, log } = service()
    const who = member('bookkeeper')
    const tags = ['funding-source:youth-workforce-fund']
    expect((await s.createParticipant(who, 'e-1', { ...newcomer, tags })).tags).toEqual(tags)
    expect(prisma.participant.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tags }) })
    )
    expect(log.entries[0]!.changes).toEqual(expect.arrayContaining([{ field: 'Tags' }]))
    expectNoneOf(log.entries, ['Youth Workforce'])
    await expect(
      s.createParticipant(who, 'e-1', { ...newcomer, participantId: '900003', tags: ['under 18'] })
    ).rejects.toThrow(BadRequestException)
  })

  it('answers a waiver change with the engagement and a new participant with itself, each with one line', async () => {
    const { service: s, log } = service()
    const who = member('bookkeeper')
    const saved = await s.update(who, 'e-1', { waivers: { proposal: 'invited directly' } })
    expect(saved).toMatchObject({ id: 'e-1', participantCount: 2, canManage: true })
    const added = await s.createParticipant(who, 'e-1', newcomer)
    expect(added).toEqual({
      id: 'p-2',
      participantId: '900002',
      displayName: 'Riley Example',
      enrollmentStatus: 'new',
      currentStatus: 'active',
      tags: [],
      documents: [],
    })
    expect(log.log).not.toHaveBeenCalled()
    expect(log.entries.map((e) => [e.resource, e.action])).toEqual([
      ['engagement', 'update'],
      ['participant', 'create'],
    ])
  })

  it("starts only the contract's own months: a grace period adds none (#92)", async () => {
    const { service: s, prisma } = service()
    const who = member('bookkeeper')
    prisma.engagement.findFirst.mockResolvedValue({
      ...engagement(),
      graceBefore: 30,
      graceAfter: 90,
    })
    for (const p of ['2026-06', '2027-07'])
      await expect(s.createReport(who, 'e-1', p)).rejects.toThrow(
        'period must be within the contract (2026-07 to 2027-06)'
      )
    await s.createReport(who, 'e-1', '2027-06')
  })

  it('saves a grace period of 0 to 90 days, and an end on or after the start', async () => {
    const { service: s, prisma } = service()
    const who = member('owner')
    await s.update(who, 'e-1', { graceBefore: 30, graceAfter: 90 })
    const [{ data }] = prisma.engagement.update.mock.calls[0] as [{ data: Record<string, unknown> }]
    expect(data).toMatchObject({ graceBefore: 30, graceAfter: 90 })
    for (const bad of [-1, 1.5, 91])
      await expect(s.update(who, 'e-1', { graceAfter: bad })).rejects.toThrow(
        'A grace period is a whole number of days from 0 to 90'
      )
    await expect(s.update(who, 'e-1', { periodEnd: '2026-06-30' })).rejects.toThrow(
      'The end date must be on or after the start date'
    )
    await s.update(who, 'e-1', { periodEnd: '2026-07-01' })
  })

  it('keeps a grace period saved before the longest allowed was lowered, and refuses a new one past it', async () => {
    const { service: s, prisma } = service()
    const who = member('owner')
    prisma.engagement.findFirst.mockResolvedValue({ ...engagement(), graceAfter: 120 })
    await s.update(who, 'e-1', { name: 'Coding Pathway 2', graceBefore: 0, graceAfter: 120 })
    await expect(s.update(who, 'e-1', { graceAfter: 121 })).rejects.toThrow(
      'A grace period is a whole number of days from 0 to 90'
    )
  })

  it('checks every month again when the dates or the grace period change, and not otherwise', async () => {
    const prisma = service().prisma
    const checks = fakeChecks()
    const s = new EngagementsService(prisma as never, checks as never, fakeLog(prisma) as never)
    await s.update(member('owner'), 'e-1', { name: 'Coding Pathway 2' })
    expect(checks.refresh).not.toHaveBeenCalled()
    await s.update(member('owner'), 'e-1', { graceAfter: 2 })
    expect(checks.refresh.mock.calls).toEqual([['r-7'], ['r-8']])
  })

  it('checks every month again when the rule sets or award terms change (#116), and not when they are sent unchanged', async () => {
    const prisma = service().prisma
    const checks = fakeChecks()
    const s = new EngagementsService(prisma as never, checks as never, fakeLog(prisma) as never)
    await s.update(member('owner'), 'e-1', { ruleSets: [] })
    expect(checks.refresh).not.toHaveBeenCalled()
    await s.update(member('owner'), 'e-1', { ruleSets: ['federal-cost-principles'] })
    expect(checks.refresh.mock.calls).toEqual([['r-7'], ['r-8']])
    checks.refresh.mockClear()
    await s.update(member('owner'), 'e-1', { awardTerms: { adminCapPct: 10 } })
    expect(checks.refresh.mock.calls).toEqual([['r-7'], ['r-8']])
  })

  it('returns the new month with the checks its first run opened', async () => {
    const { service: s, prisma } = service()
    const checks = { refresh: jest.fn().mockResolvedValue([{ severity: 'blocker' }]) }
    const s2 = new EngagementsService(prisma as never, checks as never, fakeLog(prisma) as never)
    expect((await s.createReport(member('owner'), 'e-1', '2026-09')).openBlockers).toBe(0)
    expect((await s2.createReport(member('owner'), 'e-1', '2026-10')).openBlockers).toBe(1)
  })

  it('names a waiver as RecordModal does: recorded, reason changed, reason removed', async () => {
    const { service: s, log, prisma } = service()
    const who = member('owner')
    prisma.engagement.findFirst.mockResolvedValue({
      ...engagement(),
      waivers: { 'award-letter': 'none issued', proposal: 'invited directly' },
    })
    await s.update(who, 'e-1', { waivers: { proposal: 'invited directly' } })
    await s.update(who, 'e-1', {
      waivers: { 'award-letter': 'a new reason', proposal: 'invited directly' },
    })
    await s.update(who, 'e-1', {
      waivers: {
        'award-letter': 'none issued',
        proposal: 'invited directly',
        contract: 'by letter',
      },
    })
    expect(log.entries.map((e) => e.description)).toEqual([
      'Removed the reason Coding Pathway has no award letter',
      'Changed why Coding Pathway has no award letter',
      'Recorded that Coding Pathway has no signed contract',
    ])
    expect(log.entries[2]!.changes).toEqual([{ field: 'No signed contract' }])
  })

  it("picks the engagement's funding sources from the workspace's tags, logging them in its words", async () => {
    const { service: s, prisma, log } = service()
    const who = member('bookkeeper')
    await s.create(who, { ...input, tags: ['funding-source:adult-training-fund'] })
    expect(prisma.engagement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tags: ['funding-source:adult-training-fund'] }),
      })
    )
    expect(log.entries[0]!.changes).toEqual(
      expect.arrayContaining([{ field: 'Tags', after: 'Funding source: Adult Training Fund' }])
    )
    await s.update(who, 'e-1', { tags: ['funding-source:youth-workforce-fund'] })
    expect(log.entries[1]!.changes).toEqual([
      { field: 'Tags', before: null, after: 'Funding source: Youth Workforce Fund' },
    ])
    await expect(s.update(who, 'e-1', { tags: ['Youth Workforce Fund'] })).rejects.toThrow(
      BadRequestException
    )
  })

  /** What the Details modal sends on Save: every field, as the form holds it. */
  const detailsForm = (): Partial<EngagementInput> => ({
    kind: 'grant',
    name: 'Coding Pathway',
    solicitation: '',
    funder: 'Demo Workforce Board',
    funderContact: '',
    tags: [],
    requestedAmount: null,
    proposalSubmittedOn: '',
    awardedOn: '',
    awardAmount: 125000,
    number: 'DEMO-1',
    periodStart: '2026-07-01',
    periodEnd: '2027-06-30',
    reportDueDay: 12,
    reportTo: '',
    submissionMethod: '',
    preparerName: '',
    preparerOrganization: '',
    authorizerName: '',
    authorizerOrganization: '',
    // The engagement holds no checklist of its own, so the modal shows (and sends back) the defaults.
    eligibilityItems: DEFAULT_ELIGIBILITY_ITEMS.map((i) => ({ ...i })),
    waivers: {},
  })

  it('refuses a Save whose custom fields an owner changed while it waited for them (#95)', async () => {
    const { service: s, prisma, log } = service()
    // Read without custom fields; under the lock, the workspace has one.
    prisma.workspace.findFirst.mockResolvedValue({
      customFields: [
        {
          key: 'officer-a1b2',
          label: 'Program officer',
          type: 'text',
          kinds: ['grant'],
          required: false,
          options: [],
        },
      ],
    } as never)
    await expect(
      s.update(member('owner'), 'e-1', { kind: 'contract', customValues: {} })
    ).rejects.toThrow(ConflictException)
    expect(prisma.engagement.update).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  describe('several funders (#96)', () => {
    const funder = (id: string, name: string, percent: number, amount: number) => ({
      ...blankFunder(id),
      name,
      percent,
      amount,
    })
    const board = funder('funder-1', 'Demo Workforce Board', 60, 75000)
    const city = funder('f-2', 'Demo City Fund', 40, 50000)
    /** The service over an award that already has these two funders. */
    const shared = () => {
      const made = service()
      made.prisma.engagement.findFirst.mockResolvedValue({
        ...engagement(),
        funder: 'Demo Workforce Board and Demo City Fund',
        funders: [board, city],
      } as never)
      return made
    }

    it('shows an award from before the list as its one funder, with all of it', async () => {
      const { service: s } = service()
      expect((await s.get(member('owner'), 'e-1')).funders).toMatchObject([
        { name: 'Demo Workforce Board', awardNumber: 'DEMO-1', amount: 125000, percent: 100 },
      ])
    })

    it('adds a second one, names both on the award and logs the share that changed', async () => {
      const { service: s, prisma, log } = service()
      await s.update(member('bookkeeper'), 'e-1', { funders: [board, city] })
      expect(prisma.engagement.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            funder: 'Demo Workforce Board and Demo City Fund',
            funders: [board, city],
          }),
        })
      )
      expect(log.entries[0]!.changes).toEqual(
        expect.arrayContaining([
          {
            field: 'Demo Workforce Board: Percentage of the award',
            before: '100',
            after: '60',
          },
          { field: 'Funder added', after: 'Demo City Fund: 40%, $50,000.00 committed' },
        ])
      )
    })

    it('logs a removed funder with its share, and no contact by value', async () => {
      const { service: s, prisma, log } = shared()
      await s.update(member('owner'), 'e-1', {
        funders: [{ ...board, contactName: 'Dana Reyes', contactEmail: 'dana@example.org' }],
      })
      expect(log.entries[0]!.changes).toEqual(
        expect.arrayContaining([
          { field: 'Funder removed', before: 'Demo City Fund: 40%, $50,000.00 committed' },
          { field: 'Demo Workforce Board: Contact email' },
        ])
      )
      expectNoneOf(log.entries, ['Dana Reyes', 'dana@example.org'])
      // One funder alone: its share is the award's again.
      const [{ data }] = prisma.engagement.update.mock.calls[0] as [{ data: { funders: unknown } }]
      expect(data.funders).toMatchObject([
        { name: 'Demo Workforce Board', percent: null, amount: null },
      ])
    })

    it('holds an award to the limit in force, and lets one from before it was lowered keep its funders', async () => {
      const who = member('owner')
      const thirds = [
        { ...board, percent: 40, amount: 50000 },
        { ...city, percent: 40, amount: 50000 },
        { ...blankFunder('f-3'), name: 'Demo Elm Trust', percent: 20, amount: 25000 },
      ]
      const lowered = shared()
      lowered.prisma.systemSetting.findFirst.mockResolvedValue({ value: 2 } as never)
      expect((await lowered.service.detail(who, 'e-1')).maxFunders).toBe(2)
      await expect(lowered.service.update(who, 'e-1', { funders: thirds })).rejects.toThrow(
        'At most 2 funders on one award'
      )
      expect(lowered.prisma.engagement.update).not.toHaveBeenCalled()
      const had = shared()
      had.prisma.systemSetting.findFirst.mockResolvedValue({ value: 2 } as never)
      had.prisma.engagement.findFirst.mockResolvedValue({
        ...engagement(),
        funders: thirds,
      } as never)
      await had.service.update(who, 'e-1', {
        funders: [{ ...thirds[0]!, city: 'Dover' }, ...thirds.slice(1)],
      })
      expect(had.prisma.engagement.update).toHaveBeenCalled()
    })

    it('refuses totals that miss the award, from either side, and writes nothing', async () => {
      const { service: s, prisma, log } = shared()
      const who = member('owner')
      await expect(
        s.update(who, 'e-1', { funders: [board, { ...city, percent: 30, amount: 37500 }] })
      ).rejects.toThrow('The percentages total 90%; they must total 100%')
      await expect(s.update(who, 'e-1', { awardAmount: 130000 })).rejects.toThrow(
        'The amounts total $125,000.00; the award is $130,000.00'
      )
      await expect(
        s.create(who, { ...input, awardAmount: 1000, funders: [board, city] })
      ).rejects.toThrow('the award is $1,000.00')
      await expect(s.update(who, 'e-1', { funder: 'Someone else' })).rejects.toThrow(
        'This award keeps a list of funders'
      )
      expect(prisma.engagement.update).not.toHaveBeenCalled()
      expect(prisma.engagement.create).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    /** The service over an award with these facts, and what its one update wrote. */
    const over = (facts: object) => {
      const made = service()
      made.prisma.engagement.findFirst.mockResolvedValue({ ...engagement(), ...facts } as never)
      const written = () =>
        (made.prisma.engagement.update.mock.calls[0] as unknown as [{ data: object }])[0].data
      return { ...made, written }
    }

    it('saves a contact moved from one funder to another, logged by field name alone', async () => {
      const dana = { contactName: 'Dana Reyes', contactEmail: 'dana@example.org' }
      const {
        service: s,
        log,
        written,
      } = over({
        funder: 'Demo Workforce Board and Demo City Fund',
        funderContact: 'Dana Reyes, dana@example.org',
        funders: [{ ...board, ...dana }, city],
      })
      await s.update(member('owner'), 'e-1', { funders: [board, { ...city, ...dana }] })
      expect(written()).toMatchObject({ funders: [board, { ...city, ...dana }] })
      expect(log.entries[0]!.changes).toEqual([
        { field: 'Demo Workforce Board: Contact name' },
        { field: 'Demo Workforce Board: Contact email' },
        { field: 'Demo City Fund: Contact name' },
        { field: 'Demo City Fund: Contact email' },
      ])
    })

    it('keeps an old contact as it was written until its name or email changes', async () => {
      const funderContact = 'Dana Reyes (dana@example.org), Program Officer'
      const old = over({ funderContact })
      const [one] = (await old.service.detail(member('owner'), 'e-1')).funders
      await old.service.update(member('owner'), 'e-1', { funders: [{ ...one!, city: 'Dover' }] })
      expect(old.written()).not.toHaveProperty('funderContact')
      expect(old.log.entries[0]!.changes).toEqual([
        { field: 'Demo Workforce Board: City', before: null, after: 'Dover' },
      ])
      const edited = over({ funderContact })
      await edited.service.update(member('owner'), 'e-1', {
        funders: [{ ...one!, contactName: 'Lee Park' }],
      })
      expect(edited.written()).toMatchObject({ funderContact: 'Lee Park, dana@example.org' })
    })

    it("gives the award the last funder's own number and rate where it has none", async () => {
      const own = { ...city, awardNumber: 'CF-1', indirectRate: '5%' }
      const both = { funder: 'Demo Workforce Board and Demo City Fund', funders: [board, own] }
      const bare = over({ ...both, number: null, indirectTerms: null })
      await bare.service.update(member('owner'), 'e-1', { funders: [own] })
      expect(bare.written()).toMatchObject({ number: 'CF-1', indirectTerms: '5%' })
      const has = over({ ...both, number: 'DEMO-1', indirectTerms: 'none' })
      await has.service.update(member('owner'), 'e-1', { funders: [own] })
      expect(has.written()).not.toHaveProperty('number')
      expect(has.written()).not.toHaveProperty('indirectTerms')
    })

    it("keeps the last funder's number and rate when the same save clears the award's own", async () => {
      const own = { ...city, awardNumber: 'CF-1', indirectRate: '5%' }
      const made = over({
        funder: 'Demo Workforce Board and Demo City Fund',
        funders: [board, own],
        number: 'DEMO-1',
        indirectTerms: 'none',
      })
      const cleared = { number: null, indirectTerms: null }
      await made.service.update(member('owner'), 'e-1', { funders: [own], ...cleared })
      expect(made.written()).toMatchObject({ number: 'CF-1', indirectTerms: '5%' })
    })

    it('does not bring back a number cleared on an award of one funder', async () => {
      const made = over({})
      const [one] = (await made.service.detail(member('owner'), 'e-1')).funders
      const funders = [{ ...one!, city: 'Dover' }]
      await made.service.update(member('owner'), 'e-1', { funders, number: null })
      expect(made.written()).toMatchObject({ number: null })
    })

    it('keeps a number typed for the only funder, though nothing else about it changed', async () => {
      const made = over({ number: null })
      const [one] = (await made.service.detail(member('owner'), 'e-1')).funders
      await made.service.update(member('owner'), 'e-1', {
        funders: [{ ...one!, awardNumber: 'WB-1' }],
      })
      expect(made.written()).toMatchObject({ number: 'WB-1' })
    })

    it('clears the only funder, saying which of its facts went and no contact by value', async () => {
      const made = over({
        funderContact: 'Dana Reyes, dana@example.org',
        funders: [
          {
            ...blankFunder('funder-1'),
            name: 'Demo Workforce Board',
            city: 'Dover',
            contactName: 'Dana Reyes',
            contactEmail: 'dana@example.org',
          },
        ],
      })
      await made.service.update(member('owner'), 'e-1', { funders: [blankFunder('funder-1')] })
      expect(made.written()).toMatchObject({ funders: [], funder: null, funderContact: null })
      expect(made.log.entries[0]!.changes).toEqual([
        { field: 'Funding organization', before: 'Demo Workforce Board', after: null },
        { field: 'Demo Workforce Board: City', before: 'Dover' },
        { field: 'Demo Workforce Board: Contact name' },
        { field: 'Demo Workforce Board: Contact email' },
      ])
      // An old award with a contact and no funder named.
      const old = over({ funder: null, funderContact: 'Dana Reyes, dana@example.org' })
      await old.service.update(member('owner'), 'e-1', { funders: [blankFunder('funder-1')] })
      expect(old.written()).toMatchObject({ funderContact: null })
      expect(old.log.entries[0]!.changes).toEqual([
        { field: 'Contact name' },
        { field: 'Contact email' },
      ])
    })

    it('refuses the old funder text when a list was added while the save waited', async () => {
      const { service: s, prisma } = service()
      prisma.engagement.findFirst
        .mockResolvedValueOnce({ ...engagement(), funders: [] } as never)
        .mockResolvedValue({ ...engagement(), funders: [board, city] } as never)
      await expect(s.update(member('owner'), 'e-1', { funder: 'Someone else' })).rejects.toThrow(
        'This award keeps a list of funders'
      )
      expect(prisma.engagement.update).not.toHaveBeenCalled()
    })

    it('saves an unrelated change to an old award whose contact is long or has no funder', async () => {
      const old = over({ funder: null, funderContact: 'c'.repeat(300) })
      const { funders } = await old.service.detail(member('owner'), 'e-1')
      await old.service.update(member('owner'), 'e-1', { funders, awardAmount: 130000 })
      expect(old.written()).toMatchObject({ awardAmount: '130000.00' })
    })

    it('locks the award before reading what it checks the shares against', async () => {
      const { service: s, prisma } = shared()
      await s.update(member('owner'), 'e-1', { funders: [board, { ...city, city: 'Dover' }] })
      const sql = prisma.$queryRaw.mock.calls.map((c) => (c as unknown as [string[]])[0].join('?'))
      expect(sql).toContainEqual(
        expect.stringMatching(/FROM "Engagement" WHERE "id" = \? FOR UPDATE/)
      )
      const lockedAt = prisma.$queryRaw.mock.invocationCallOrder.at(-1)!
      expect(prisma.engagement.findFirst.mock.invocationCallOrder[1]).toBeGreaterThan(lockedAt)
    })

    it('writes nothing for the same funders saved again', async () => {
      for (const { service: s, prisma, log } of [service(), shared()]) {
        const { funders } = await s.detail(member('owner'), 'e-1')
        await s.update(member('owner'), 'e-1', { funders })
        expect(prisma.engagement.update).not.toHaveBeenCalled()
        expect(log.entries).toEqual([])
      }
    })
  })

  it('writes nothing and logs nothing for a Save that changes nothing', async () => {
    const { service: s, log, prisma } = service()
    const detail = await s.update(member('owner'), 'e-1', detailsForm())
    expect(detail.id).toBe('e-1')
    expect(prisma.engagement.update).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('keeps an unchanged default checklist out of the row and out of the line', async () => {
    const { service: s, log, prisma } = service()
    await s.update(member('owner'), 'e-1', { ...detailsForm(), awardAmount: 130000 })
    const [{ data }] = prisma.engagement.update.mock.calls[0] as [{ data: Record<string, unknown> }]
    expect(data).not.toHaveProperty('eligibilityItems')
    expect(log.entries.map((e) => [e.description, e.changes])).toEqual([
      [
        'Changed the details of Coding Pathway',
        [{ field: 'Award amount', before: '125000.00', after: '130000.00' }],
      ],
    ])
  })

  it('words a Details Save that only ticks "No signed contract" as the waiver', async () => {
    const { service: s, log } = service()
    await s.update(member('owner'), 'e-1', {
      ...detailsForm(),
      waivers: { contract: 'the award letter is the agreement', proposal: '' },
    })
    expect(log.entries.map((e) => e.description)).toEqual([
      'Recorded that Coding Pathway has no signed contract',
    ])
  })

  it('words a custom checkbox named like a waiver as a change of the details, not the waiver', async () => {
    const { service: s, prisma, log } = service()
    const box = {
      key: 'nsc-a1b2',
      label: 'No signed contract',
      type: 'checkbox',
      kinds: ['grant'],
      required: false,
      options: [],
    }
    const withBox = {
      ...engagement(),
      workspace: { ...engagement().workspace, customFields: [box] },
    }
    prisma.engagement.findFirst.mockResolvedValue(withBox as never)
    prisma.workspace.findFirst.mockResolvedValue({ customFields: [box] } as never)
    await s.update(member('owner'), 'e-1', { customValues: { 'nsc-a1b2': true } })
    expect(log.entries.map((e) => e.description)).toEqual(['Changed the details of Coding Pathway'])
  })

  it('logs a changed checklist by name alone', async () => {
    const { service: s, log } = service()
    const items = DEFAULT_ELIGIBILITY_ITEMS.map((i) => ({ ...i, required: true }))
    await s.update(member('owner'), 'e-1', { ...detailsForm(), eligibilityItems: items })
    expect(log.entries.map((e) => [e.description, e.changes])).toEqual([
      ['Changed the details of Coding Pathway', [{ field: 'Participant files' }]],
    ])
  })

  it('logs nothing on a refused or invalid change', async () => {
    const { service: s, log, writes } = service()
    await expect(s.update(member('auditor'), 'e-1', { awardAmount: 1 })).rejects.toThrow(
      ForbiddenException
    )
    await expect(
      s.update(member('owner'), 'e-1', { periodStart: '2028-01-01', periodEnd: '2027-01-01' })
    ).rejects.toThrow(BadRequestException)
    await expect(s.create(member('owner'), { ...input, name: ' ' })).rejects.toThrow(
      BadRequestException
    )
    await expect(s.createReport(member('owner'), 'e-1', '2030-01')).rejects.toThrow(
      BadRequestException
    )
    await expect(
      s.createParticipant(member('owner'), 'e-1', { participantId: '', displayName: '' })
    ).rejects.toThrow(BadRequestException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('logs the list once per workspace, each with its own counts', async () => {
    const { service: s, prisma, log } = service()
    const row = (id: string, workspaceId: string, documents: number) => ({
      ...engagement(),
      id,
      workspaceId,
      participants: [],
      documents: Array.from({ length: documents }, (_, i) => ({
        id: `${id}-d${i}`,
        workspaceId,
        engagementId: id,
        storageKey: `${workspaceId}/${id}/general/${i}.pdf`,
        fileName: `${i}.pdf`,
        kind: 'invoice',
        sensitivity: 'financial',
        period: null,
        size: 1,
        sha256: 'x',
        contentType: 'application/pdf',
        uploadedAt: new Date('2026-10-01T00:00:00Z'),
        uploadedById: 'u',
      })),
    })
    prisma.engagement.findMany.mockResolvedValue([
      row('e-1', W, 2),
      row('e-2', W, 1),
      row('e-3', OTHER, 0),
    ] as never)
    const both = {
      ...member('owner'),
      memberships: [
        { workspaceId: W, workspaceName: W, role: 'owner' as const },
        { workspaceId: OTHER, workspaceName: OTHER, role: 'auditor' as const },
      ],
      workspaceIds: [W, OTHER],
    }
    expect(await s.list(both)).toHaveLength(3)
    expect(log.entries.map((e) => [e.workspaceId, e.resource, e.action, e.description])).toEqual([
      [W, 'engagement', 'list', 'Viewed the list of engagements: 2 engagements, 3 records'],
      [OTHER, 'engagement', 'list', 'Viewed the list of engagements: 1 engagement, 0 records'],
    ])
    // The header fetching them after the person's own change is the same read, not another.
    expect(await s.list(both, true)).toHaveLength(3)
    expect(log.entries).toHaveLength(2)
    // Asked for by someone who never opened the list, it is a read like any other.
    expect(await s.list({ ...both, userId: 'u-other' }, true)).toHaveLength(3)
    expect(log.entries).toHaveLength(4)
  })

  it('counts a charge once, and each finding on the whole month as its own', () => {
    const k = (over: object) => ({ severity: 'attention', code: 'x', message: 'm', ...over })
    expect(
      toFix([
        k({ expenseId: 'e1', severity: 'blocker' }),
        k({ expenseId: 'e1', code: 'y' }),
        k({ code: 'budget-overrun', message: 'Supplies: over by $5.' }),
        k({ code: 'budget-overrun', message: 'Travel: over by $9.' }),
      ])
    ).toEqual({ openBlockers: 1, openAttention: 2 })
  })

  it("shows the rule sets that apply: the workspace's, or its own list when it keeps one (#116)", async () => {
    const { service: s, prisma } = service()
    const follows = await s.detail(member('owner'), 'e-1')
    expect(follows).toMatchObject({
      ruleSets: ['federal-cost-principles'],
      ownRuleSets: false,
      workspaceRuleSets: ['federal-cost-principles'],
    })
    prisma.engagement.findFirst.mockResolvedValue({
      ...engagement(),
      ownRuleSets: true,
      ruleSets: ['wioa-admin'],
    })
    expect((await s.detail(member('owner'), 'e-1')).ruleSets).toEqual(['wioa-admin'])
  })

  it("keeps its own rule sets, and following the workspace's again keeps no list of its own (#116)", async () => {
    const { service: s, prisma, log } = service()
    await s.update(member('owner'), 'e-1', { ownRuleSets: true, ruleSets: ['wioa-admin'] })
    expect(prisma.engagement.update.mock.calls[0]).toEqual([
      {
        where: { id: 'e-1' },
        data: expect.objectContaining({ ownRuleSets: true, ruleSets: ['wioa-admin'] }),
      },
    ])
    prisma.engagement.findFirst.mockResolvedValue({
      ...engagement(),
      ownRuleSets: true,
      ruleSets: ['wioa-admin'],
    })
    await s.update(member('owner'), 'e-1', { ownRuleSets: false, ruleSets: ['wioa-admin'] })
    expect(prisma.engagement.update.mock.calls[1]).toEqual([
      { where: { id: 'e-1' }, data: expect.objectContaining({ ownRuleSets: false, ruleSets: [] }) },
    ])
    // The log says where the rules now come from, never "Rule sets: … → none".
    expect(log.entries[1].changes).toEqual([
      { field: 'Rule sets from', before: 'its own list', after: "the workspace's" },
    ])
  })

  it('saves ruleSets and awardTerms, and checks the months again without sending any back (#14, #116)', async () => {
    const { service: s, prisma, checks, log } = service()
    // An unknown rule set or an out-of-range cap is refused by the body reader (engagement-body.spec.ts).

    // Saving unchanged ruleSets / awardTerms writes nothing.
    await s.update(member('owner'), 'e-1', { ruleSets: [], awardTerms: {} })
    expect(prisma.engagement.update).not.toHaveBeenCalled()
    expect(checks.refresh).not.toHaveBeenCalled()

    await s.update(member('owner'), 'e-1', {
      ruleSets: ['wioa-admin', 'federal-cost-principles'],
      awardTerms: { adminCapPct: 10, foreignTravelAllowed: false, reportingForms: 'Secret note' },
    })
    expect(prisma.engagement.update).toHaveBeenCalledWith({
      where: { id: 'e-1' },
      data: expect.objectContaining({
        ruleSets: ['federal-cost-principles', 'wioa-admin'],
        awardTerms: { adminCapPct: 10, foreignTravelAllowed: false, reportingForms: 'Secret note' },
      }),
    })
    // The cost rule checks are read again (#116). They only need attention, so closed and submitted months keep their
    // approval and signature (owner's decision, 2026-12-22): nothing here sends a month back.
    expect(checks.refresh.mock.calls).toEqual([['r-7'], ['r-8']])
    expectNoneOf(log.entries, ['Secret note'])
  })
})
