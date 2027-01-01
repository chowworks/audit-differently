import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { DEFAULT_TAG_TYPES, type Role } from '@ad/types'
import type { Caller } from '../core/caller'
import { member, OTHER, scoped, stranger, W } from '../core/testing/callers'
import { expectNoneOf, fakeLog } from '../core/testing/log'
import { tenantContext, withTenantContext } from '../core/tenant-context'
import { WorkspacesService } from './workspaces.service'

/** The platform admin on an admin route (CallerService.loadAdmin): a member of no workspace. */
const admin = (over: Partial<Caller> = {}): Caller => ({
  userId: 'u-admin',
  displayName: 'The admin',
  email: 'admin@example.org',
  memberships: [],
  workspaceIds: [],
  admin: true,
  ...over,
})
const newWorkspace = {
  name: 'Riverbend Youth Services',
  ownerEmail: ' Pat@Example.org ',
  ownerName: 'Pat',
}

/** Who may do what to a workspace: its members read it, owners run it, nobody outside sees it. */
const workspace = () => ({
  id: W,
  name: 'Riverbend Youth Services',
  tagTypes: [
    {
      key: 'age-group',
      label: 'Age group',
      appliesTo: ['participant'],
      values: [{ key: 'under-18', label: 'Under 18' }],
    },
  ],
  receiptsAddress: null as string | null,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  termsAcceptedAt: null,
  _count: { memberships: 2, engagements: 1 },
  memberships: [
    {
      userId: 'u-owner-ws-1',
      role: 'owner',
      user: { displayName: 'Sam', email: 'sam@example.org' },
    },
    {
      userId: 'u-bookkeeper-ws-1',
      role: 'bookkeeper',
      user: { displayName: 'Dana', email: 'dana@example.org' },
    },
  ],
  suggestions: [],
})

function service() {
  const prisma = {
    systemSetting: { findFirst: jest.fn().mockResolvedValue(null) },
    workspace: {
      ...scoped(workspace()),
      create: jest.fn(async ({ data }: { data: { name: string } }) => ({ id: W, ...data })),
      update: jest.fn(),
    },
    membership: {
      // An invited person (a pending placeholder) is not a member yet; the people in the fixture are.
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
        where.userId.startsWith('pending-')
          ? null
          : {
              id: 'm-1',
              role: 'bookkeeper',
              user: { displayName: 'Dana', email: 'dana@example.org' },
            }
      ),
      // keepAnOwner asks first whether the person is an owner (yes), then how many other owners there are.
      count: jest.fn(async ({ where }: { where: { userId: unknown } }) =>
        typeof where.userId === 'string' ? 1 : 0
      ),
      create: jest.fn(async ({ data }: { data: { workspaceId: string } }) => ({
        id: 'm-2',
        ...data,
      })),
      update: jest.fn().mockResolvedValue({ id: 'm-1', workspaceId: W }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    suggestion: {
      create: jest.fn(async ({ data }: { data: { workspaceId: string } }) => ({
        id: 's-1',
        ...data,
      })),
    },
    dataAccessLog: { findMany: jest.fn().mockResolvedValue([]) },
    // The setup list (#143): nothing mapped and no staff unless a test says so.
    lineAlias: {
      findMany: jest.fn().mockResolvedValue([] as { name: string }[]),
      count: jest.fn().mockResolvedValue(0),
    },
    staffMember: { count: jest.fn().mockResolvedValue(0) },
    engagement: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn() },
    // Records of a closed or submitted month that hold a tag being removed: none unless a test says so.
    expense: { count: jest.fn().mockResolvedValue(0) },
    wexPayment: { count: jest.fn().mockResolvedValue(0) },
    // Taking a tag off the records (one UPDATE per kind of record), and counting the tags in use.
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: { id: string } }) => data),
    },
  }
  const writes = [
    prisma.workspace.update,
    prisma.membership.create,
    prisma.membership.update,
    prisma.membership.deleteMany,
    prisma.suggestion.create,
    prisma.user.create,
    prisma.workspace.create,
  ]
  const log = fakeLog(prisma)
  // The admin's verified Clerk addresses, asked only on the admin path.
  const clerk = { verifiedEmails: jest.fn().mockResolvedValue([] as string[]) }
  return {
    service: new WorkspacesService(prisma as never, log as never, clerk as never),
    prisma,
    log,
    clerk,
    writes,
  }
}

const invite = { email: 'jules@example.org', role: 'auditor' as Role }

describe('WorkspacesService', () => {
  it('shows a member of another workspace nothing: 404 from every route, no query, no write', async () => {
    const { service: s, prisma, log, writes } = service()
    const who = stranger()
    await expect(s.get(who, W)).rejects.toThrow(NotFoundException)
    await expect(s.activity(who, W)).rejects.toThrow(NotFoundException)
    await expect(s.suggest(who, W, 'a fund')).rejects.toThrow(NotFoundException)
    await expect(s.setTagTypes(who, W, [])).rejects.toThrow(NotFoundException)
    await expect(s.addMember(who, W, invite)).rejects.toThrow(NotFoundException)
    await expect(s.setRole(who, W, 'u-bookkeeper-ws-1', 'owner')).rejects.toThrow(NotFoundException)
    await expect(s.removeMember(who, W, 'u-bookkeeper-ws-1')).rejects.toThrow(NotFoundException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
    expect(prisma.dataAccessLog.findMany).not.toHaveBeenCalled()
    expect(await s.list(who)).toEqual([])
    expect(prisma.workspace.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [OTHER] } } })
    )
  })

  it.each(['bookkeeper', 'auditor'] as Role[])(
    'lets a %s read the workspace, and nothing of its lists or people; the access log is for the auditor',
    async (role) => {
      const { service: s, writes } = service()
      const who = member(role)
      expect((await s.get(who, W)).canManage).toBe(false)
      if (role === 'auditor') expect(await s.activity(who, W)).toEqual([])
      else await expect(s.activity(who, W)).rejects.toThrow(ForbiddenException)
      await expect(s.setTagTypes(who, W, [])).rejects.toThrow(ForbiddenException)
      await expect(s.addMember(who, W, invite)).rejects.toThrow(ForbiddenException)
      await expect(s.setRole(who, W, 'u-bookkeeper-ws-1', 'owner')).rejects.toThrow(
        ForbiddenException
      )
      await expect(s.removeMember(who, W, 'u-owner-ws-1')).rejects.toThrow(ForbiddenException)
      for (const w of writes) expect(w).not.toHaveBeenCalled()
    }
  )

  it('takes a suggestion from a bookkeeper and none from an auditor', async () => {
    const { service: s, prisma } = service()
    await expect(s.suggest(member('auditor'), W, 'a fund')).rejects.toThrow(ForbiddenException)
    expect(prisma.suggestion.create).not.toHaveBeenCalled()
    await s.suggest(member('bookkeeper'), W, '  a fund ')
    expect(prisma.suggestion.create).toHaveBeenCalledWith({
      data: { workspaceId: W, userId: 'u-bookkeeper-ws-1', kind: 'list', text: 'a fund' },
    })
  })

  it('lets an owner edit the lists and manage people', async () => {
    const { service: s, prisma } = service()
    const owner = member('owner')
    expect((await s.get(owner, W)).canManage).toBe(true)
    await s.addMember(owner, W, invite)
    expect(prisma.membership.create).toHaveBeenCalledWith({
      data: { userId: expect.stringMatching(/^pending-/), workspaceId: W, role: 'auditor' },
    })
    await expect(s.addMember(owner, W, { ...invite, role: 'funder' as Role })).rejects.toThrow(
      BadRequestException
    )
    // An address that is not one, and a long run of dots that a quadratic pattern would take seconds over: refused
    // at once.
    for (const email of ['a@b..org', 'a@b.org.', 'a@b', `!@${'!.'.repeat(50_000)}@`]) {
      const started = Date.now()
      await expect(s.addMember(owner, W, { ...invite, email })).rejects.toThrow(
        'An email address is needed'
      )
      expect(Date.now() - started).toBeLessThan(200)
    }
    await s.addMember(owner, W, { ...invite, email: 'sam@sub.example.org' })
    await expect(s.setRole(owner, W, 'u-bookkeeper-ws-1', 'funder' as Role)).rejects.toThrow(
      BadRequestException
    )
    await s.setRole(owner, W, 'u-bookkeeper-ws-1', 'owner')
    expect(prisma.membership.update).toHaveBeenCalledWith({
      where: { id: 'm-1' },
      data: { role: 'owner' },
    })
  })

  describe('the tag types', () => {
    const types = [
      {
        key: 'age-group',
        label: 'Age band',
        appliesTo: ['participant', 'payroll'],
        values: [{ key: 'under-18', label: 'Under 18' }, { label: '18 to 24' }],
      },
      { label: 'Site', appliesTo: ['expense'], values: [{ label: 'North campus' }] },
    ]

    it('lets an owner rename, add and remove types and values, keeping each key, and logs the list', async () => {
      const { service: s, prisma, log } = service()
      await s.setTagTypes(member('owner'), W, types)
      const saved = prisma.workspace.update.mock.calls[0][0].data.tagTypes
      expect(saved).toEqual([
        {
          key: 'age-group',
          label: 'Age band',
          appliesTo: ['payroll', 'participant'],
          values: [
            { key: 'under-18', label: 'Under 18' },
            { key: expect.stringMatching(/^18-to-24-[0-9a-f]{4}$/), label: '18 to 24' },
          ],
        },
        {
          key: expect.stringMatching(/^site-[0-9a-f]{4}$/),
          label: 'Site',
          appliesTo: ['expense'],
          values: [
            { key: expect.stringMatching(/^north-campus-[0-9a-f]{4}$/), label: 'North campus' },
          ],
        },
      ])
      expect(log.entries).toEqual([
        {
          workspaceId: W,
          resource: 'workspace',
          subjectId: W,
          action: 'update',
          description: 'Changed the tags',
          changes: [
            {
              field: 'Tag types',
              before: 'Age group (Participants): Under 18',
              after:
                'Age band (Payroll items, Participants): Under 18, 18 to 24, Site (Expenses): North campus',
            },
          ],
        },
      ])
    })

    it('refuses an unknown key, a blank or doubled name, no target and no value', async () => {
      const { service: s, prisma } = service()
      const owner = member('owner')
      const v = [{ label: 'A' }]
      for (const bad of [
        [{ key: 'gone', label: 'Gone', appliesTo: ['expense'], values: v }],
        [{ label: ' ', appliesTo: ['expense'], values: v }],
        [
          { label: 'Site', appliesTo: ['expense'], values: v },
          { label: 'site', appliesTo: ['expense'], values: v },
        ],
        [{ label: 'Site', appliesTo: [], values: v }],
        [{ label: 'Site', appliesTo: ['budget'], values: v }],
        [{ label: 'Site', appliesTo: ['expense'], values: [] }],
        [{ label: 'Site', appliesTo: ['expense'], values: [{ label: 'A' }, { label: 'a' }] }],
        [{ label: 'Site', appliesTo: ['expense'], values: [{ key: 'gone', label: 'A' }] }],
        'Site',
      ])
        await expect(s.setTagTypes(owner, W, bad)).rejects.toThrow(BadRequestException)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
    })

    it('writes nothing when nothing differs', async () => {
      const { service: s, prisma, log } = service()
      await s.setTagTypes(member('owner'), W, workspace().tagTypes)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('is for owners and the platform admin: a bookkeeper suggests, an auditor reads, a stranger gets 404', async () => {
      const { service: s, prisma, log } = service()
      await expect(s.setTagTypes(member('bookkeeper'), W, types)).rejects.toThrow(
        ForbiddenException
      )
      await expect(s.setTagTypes(member('auditor'), W, types)).rejects.toThrow(ForbiddenException)
      await expect(s.setTagTypes(stranger(), W, types)).rejects.toThrow(NotFoundException)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      await s.setTagTypes(admin(), W, types)
      expect(log.entries.map((e) => e.description)).toEqual([
        'Changed the tags (by a platform admin)',
      ])
      expect((await s.get(member('auditor'), W)).tagTypes).toHaveLength(1)
    })

    const funding = {
      key: 'funding-source',
      label: 'Funding source',
      appliesTo: ['engagement', 'expense', 'payroll', 'participant'],
      values: [
        { key: 'youth-fund', label: 'Youth Fund' },
        { key: 'old-fund', label: 'Old Fund' },
      ],
    }
    const withFunding = () => ({ ...workspace(), tagTypes: [funding, ...workspace().tagTypes] })

    it('treats Funding source like any type: a rename keeps the key, so every record shows the new name', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withFunding())
      const renamed = [
        {
          ...funding,
          values: [{ key: 'youth-fund', label: 'Youth Futures Fund' }, funding.values[1]],
        },
        ...workspace().tagTypes,
      ]
      await s.setTagTypes(member('owner'), W, renamed)
      expect(prisma.workspace.update.mock.calls[0][0].data.tagTypes[0].values[0]).toEqual({
        key: 'youth-fund',
        label: 'Youth Futures Fund',
      })
      // No record changes: they hold the key.
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
      expect(log.entries[0]!.description).toBe('Changed the tags')
    })

    it('takes a removed value off every record that has it, in the same change, and says how many', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withFunding())
      // One UPDATE per kind of record, in order: engagements, expenses, payroll items, participants.
      for (const n of [2, 3, 0, 1]) prisma.$executeRaw.mockResolvedValueOnce(n)
      await s.setTagTypes(member('owner'), W, [
        { ...funding, values: [funding.values[0]] },
        ...workspace().tagTypes,
      ])
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(4)
      for (const [sql, ...values] of prisma.$executeRaw.mock.calls) {
        expect((sql as string[]).join('?')).toMatch(/SET "tags" = array_remove\("tags", \?\)/)
        expect(values).toEqual(['funding-source:old-fund', W, 'funding-source:old-fund'])
      }
      expect(prisma.expense.count).toHaveBeenCalledWith({
        where: {
          workspaceId: W,
          tags: { hasSome: ['funding-source:old-fund'] },
          monthlyReport: { status: { not: 'draft' } },
        },
      })
      expect(log.entries.map((e) => e.description)).toEqual([
        'Removed the funding source Old Fund from 3 expenses, 1 participant and 2 engagements',
      ])
      // A whole type removed comes off too; its values say so one by one.
      const second = service()
      second.prisma.workspace.findFirst.mockResolvedValue(withFunding())
      await second.service.setTagTypes(member('owner'), W, workspace().tagTypes)
      expect(second.prisma.$executeRaw).toHaveBeenCalledTimes(8)
      expect(second.log.entries[0]!.description).toBe(
        'Removed the funding source Youth Fund from no records; the funding source Old Fund from no records'
      )
    })

    it('removes nothing that sits in a closed or submitted month, and nothing for an admin outside the workspace', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withFunding())
      prisma.wexPayment.count.mockResolvedValueOnce(2)
      const without = [{ ...funding, values: [funding.values[0]] }, ...workspace().tagTypes]
      await expect(s.setTagTypes(member('owner'), W, without)).rejects.toThrow(
        /2 expenses or payroll items in a closed or submitted month/
      )
      // The platform admin who is not a member sees none of the records, so removes nothing; adding stays open.
      await expect(s.setTagTypes(admin(), W, without)).rejects.toThrow(ConflictException)
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
      await s.setTagTypes(admin(), W, [
        { ...funding, values: [...funding.values, { label: 'New Fund' }] },
        ...workspace().tagTypes,
      ])
      expect(log.entries.map((e) => e.description)).toEqual([
        'Changed the tags (by a platform admin)',
      ])
    })

    it('counts the tags in use for an owner only', async () => {
      const { service: s, prisma } = service()
      prisma.$queryRaw.mockResolvedValue([
        { kind: 'expense', tag: 'funding-source:old-fund', n: 3 },
        { kind: 'participant', tag: 'funding-source:old-fund', n: 1 },
      ])
      expect((await s.get(member('owner'), W)).tagUses).toEqual({
        'funding-source:old-fund': { expense: 3, participant: 1 },
      })
      expect((await s.get(member('bookkeeper'), W)).tagUses).toEqual({})
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    })
  })

  it('lists, for an owner only, what a first month-end still needs (#143)', async () => {
    const { service: s, prisma } = service()
    const none = (await s.get(member('owner'), W)).setup
    expect(none.map((x) => [x.key, x.done])).toEqual([
      ['payroll-rollup', false],
      ['financial-categories', false],
      ['program-names', false],
      ['receipts-address', false],
      // The fixture's tags are not the sample list a workspace starts with.
      ['tags', true],
      ['staff', false],
    ])
    // Every payroll category mapped, one financial category, staff all on an engagement.
    prisma.lineAlias.findMany.mockResolvedValue(
      ['staff-pay', 'staff-taxes', 'participant-pay', 'participant-taxes'].map((name) => ({
        name,
        engagementId: null,
      }))
    )
    prisma.lineAlias.count.mockResolvedValue(1)
    prisma.staffMember.count.mockImplementation(async (a: { where: { assignments?: unknown } }) =>
      a.where.assignments ? 0 : 3
    )
    const set = (await s.get(member('owner'), W)).setup
    expect(set.filter((x) => !x.done).map((x) => x.key)).toEqual([
      'program-names',
      'receipts-address',
    ])
    // Three of four categories: not set. A staff member on no engagement: not set.
    prisma.lineAlias.findMany.mockResolvedValue([{ name: 'staff-pay', engagementId: null }])
    prisma.staffMember.count.mockResolvedValue(1)
    const part = (await s.get(member('owner'), W)).setup
    expect(part.find((x) => x.key === 'payroll-rollup')!.done).toBe(false)
    expect(part.find((x) => x.key === 'staff')!.done).toBe(false)
    // Each category set by a row of its own on every engagement counts as set.
    prisma.engagement.findMany.mockResolvedValue([{ id: 'e-1' }, { id: 'e-2' }])
    prisma.lineAlias.findMany.mockResolvedValue(
      ['staff-pay', 'staff-taxes', 'participant-pay', 'participant-taxes'].flatMap((name) =>
        ['e-1', 'e-2'].map((engagementId) => ({ name, engagementId }))
      )
    )
    expect(
      (await s.get(member('owner'), W)).setup.find((x) => x.key === 'payroll-rollup')!.done
    ).toBe(true)
    // The sample tags, as the database gives them back (its own key order), are not set.
    prisma.workspace.findFirst.mockResolvedValueOnce({
      ...workspace(),
      tagTypes: DEFAULT_TAG_TYPES.map(({ values, appliesTo, label, key }) => ({
        values,
        appliesTo,
        label,
        key,
      })),
    } as never)
    expect((await s.get(member('owner'), W)).setup.find((x) => x.key === 'tags')!.done).toBe(false)
    expect((await s.get(member('bookkeeper'), W)).setup).toEqual([])
  })

  it('keeps at least one owner', async () => {
    const { service: s, prisma } = service()
    const owner = member('owner')
    await expect(s.setRole(owner, W, 'u-owner-ws-1', 'bookkeeper')).rejects.toThrow(
      BadRequestException
    )
    await expect(s.removeMember(owner, W, 'u-owner-ws-1')).rejects.toThrow(BadRequestException)
    expect(prisma.membership.update).not.toHaveBeenCalled()
    expect(prisma.membership.deleteMany).not.toHaveBeenCalled()
  })

  it("logs each change to people and lists in the screen's words", async () => {
    const { service: s, prisma, log } = service()
    const owner = member('owner')
    await s.setTagTypes(owner, W, [
      ...workspace().tagTypes,
      { label: 'Site', appliesTo: ['expense'], values: [{ label: 'North campus' }] },
    ])
    await s.suggest(member('bookkeeper'), W, 'Call Jordan Sample about the fund')
    await s.addMember(owner, W, { ...invite, displayName: 'Jules' })
    await s.setRole(owner, W, 'u-bookkeeper-ws-1', 'owner')
    // The count fake says everyone is the last owner; here the person removed is not one.
    prisma.membership.count.mockResolvedValueOnce(0)
    await s.removeMember(owner, W, 'u-bookkeeper-ws-1')
    await s.create(admin(), newWorkspace)
    expect(log.entries.map((e) => [e.workspaceId, e.resource, e.action, e.description])).toEqual([
      [W, 'workspace', 'update', 'Changed the tags'],
      [W, 'workspace', 'create', 'Suggested an addition to the lists'],
      [W, 'member', 'create', 'Invited jules@example.org as auditor'],
      [W, 'member', 'update', 'Changed the role of dana@example.org from bookkeeper to owner'],
      [W, 'member', 'delete', 'Removed dana@example.org from the workspace'],
      [
        W,
        'workspace',
        'create',
        'Created the workspace Riverbend Youth Services with first owner pat@example.org (by a platform admin)',
      ],
    ])
    expect(log.entries.map((e) => e.changes)).toEqual([
      [
        {
          field: 'Tag types',
          before: 'Age group (Participants): Under 18',
          after: 'Age group (Participants): Under 18, Site (Expenses): North campus',
        },
      ],
      [{ field: 'Suggestion' }],
      [{ field: 'Role', after: 'Auditor' }],
      [{ field: 'Role', before: 'Bookkeeper', after: 'Owner' }],
      [{ field: 'Role', before: 'Bookkeeper' }],
      undefined,
    ])
    // People are named by email: the display names given (Jules) or on file (Dana, Sam) never appear.
    expectNoneOf(log.entries, ['Jordan', 'Jules', 'Dana', 'Sam', 'Pat'])
  })

  it('lets only a platform admin create a workspace: a member, an owner included, gets 403', async () => {
    const { service: s, writes, log } = service()
    for (const who of [member('owner'), member('bookkeeper'), stranger()])
      await expect(s.create(who, newWorkspace)).rejects.toThrow(ForbiddenException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  it('creates the workspace, its first owner and its line in one change, and accepts no Terms for it', async () => {
    const { service: s, prisma, log } = service()
    await expect(s.create(admin(), { ...newWorkspace, name: ' ' })).rejects.toThrow(
      BadRequestException
    )
    await expect(s.create(admin(), { ...newWorkspace, ownerEmail: 'nope' })).rejects.toThrow(
      BadRequestException
    )
    const contexts: unknown[] = []
    prisma.user.create.mockImplementation(async ({ data }: { data: { id: string } }) => {
      contexts.push(tenantContext())
      return data
    })
    const made = await withTenantContext(() => s.create(admin(), newWorkspace), {
      userId: 'u-admin',
      admin: true,
    })
    // No Terms on file: the first owner's acceptance is recorded later (MeController).
    expect(prisma.workspace.create).toHaveBeenCalledWith({
      data: { name: 'Riverbend Youth Services', tagTypes: DEFAULT_TAG_TYPES },
    })
    expect(made.termsAcceptedAt).toBeNull()
    // The owner has not signed in: an invitation's placeholder, made under the admin's own flag, not as system.
    expect(prisma.user.create).toHaveBeenCalledWith({
      data: {
        id: expect.stringMatching(/^pending-/),
        email: 'pat@example.org',
        displayName: 'Pat',
      },
    })
    expect(contexts).toEqual([{ userId: 'u-admin', admin: true }])
    expect(prisma.membership.create).toHaveBeenCalledWith({
      data: { userId: expect.stringMatching(/^pending-/), workspaceId: W, role: 'owner' },
    })
    expect(log.change).toHaveBeenCalledTimes(1)
    expect(log.trusted).not.toHaveBeenCalled()
    expect(log.actors).toEqual([admin()])
    expect(log.entries).toEqual([
      {
        workspaceId: W,
        resource: 'workspace',
        subjectId: W,
        action: 'create',
        description:
          'Created the workspace Riverbend Youth Services with first owner pat@example.org (by a platform admin)',
      },
    ])
    // A failed line is a failed create (the real `change` rolls the workspace back).
    log.change.mockRejectedValueOnce(new Error('log down'))
    await expect(s.create(admin(), newWorkspace)).rejects.toThrow('log down')
  })

  it('names an owner who has signed in before by their own account', async () => {
    const { service: s, prisma } = service()
    prisma.user.findFirst.mockResolvedValue({ id: 'user_pat', email: 'pat@example.org' })
    await s.create(admin(), newWorkspace)
    expect(prisma.user.create).not.toHaveBeenCalled()
    expect(prisma.membership.create).toHaveBeenCalledWith({
      data: { userId: 'user_pat', workspaceId: W, role: 'owner' },
    })
  })

  it("lets the platform admin run any workspace's people and lists, with every rule and line kept", async () => {
    const { service: s, prisma, log } = service()
    const a = admin()
    expect((await s.adminList(a)).map((w) => [w.name, w.memberCount])).toEqual([
      ['Riverbend Youth Services', 2],
    ])
    const detail = await s.adminGet(a, W)
    expect(detail.members.map((m) => m.email)).toEqual(['sam@example.org', 'dana@example.org'])
    expect(detail).not.toHaveProperty('engagementCount')
    await s.setTagTypes(a, W, [
      ...workspace().tagTypes,
      { label: 'Site', appliesTo: ['expense'], values: [{ label: 'North campus' }] },
    ])
    await withTenantContext(() => s.addMember(a, W, invite), { userId: 'u-admin', admin: true })
    await s.setRole(a, W, 'u-bookkeeper-ws-1', 'owner')
    // Keep an owner holds for the admin too.
    await expect(s.removeMember(a, W, 'u-owner-ws-1')).rejects.toThrow(BadRequestException)
    // Every line the admin leaves says a platform admin did it.
    expect(log.entries.map((e) => e.description)).toEqual([
      'Changed the tags (by a platform admin)',
      'Invited jules@example.org as auditor (by a platform admin)',
      'Changed the role of dana@example.org from bookkeeper to owner (by a platform admin)',
    ])
    expect(log.actors).toEqual([a, a, a])
    // Nothing below the workspace is asked for.
    expect(prisma.dataAccessLog.findMany).not.toHaveBeenCalled()
    expect(prisma.engagement.findMany).not.toHaveBeenCalled()
    expect(prisma.engagement.count).not.toHaveBeenCalled()
  })

  it("shows the workspace's suggestions to its owners and bookkeepers, never an auditor (#185)", async () => {
    const { service: s, prisma } = service()
    prisma.workspace.findFirst.mockResolvedValue({
      ...workspace(),
      suggestions: [
        {
          id: 's-1',
          text: 'A column for mileage',
          userId: 'u-bookkeeper-ws-1',
          createdAt: new Date('2026-10-05T00:00:00Z'),
        },
      ],
    } as never)
    for (const role of ['owner', 'bookkeeper'] as const)
      expect((await s.get(member(role), W)).suggestions.map((x) => x.text)).toEqual([
        'A column for mileage',
      ])
    expect((await s.get(member('auditor'), W)).suggestions).toEqual([])
  })

  it('gives the admin flag nothing of the access log or suggestions, and a non-admin no admin view', async () => {
    const { service: s, prisma } = service()
    await expect(s.activity(admin(), W)).rejects.toThrow(ForbiddenException)
    await expect(s.suggest(admin(), W, 'a fund')).rejects.toThrow(ForbiddenException)
    expect(prisma.dataAccessLog.findMany).not.toHaveBeenCalled()
    await expect(s.adminList(member('owner'))).rejects.toThrow(ForbiddenException)
    await expect(s.adminGet(member('owner'), W)).rejects.toThrow(ForbiddenException)
  })

  it('keeps an admin who is a member to their member rights on the member routes', async () => {
    const { service: s, writes } = service()
    // CallerService.load (every route but the admin ones) never sets `admin`.
    const both = admin({ admin: undefined, ...member('auditor') })
    await expect(s.setTagTypes(both, W, [])).rejects.toThrow(ForbiddenException)
    await expect(s.addMember(both, W, invite)).rejects.toThrow(ForbiddenException)
    await expect(s.get(both, OTHER)).rejects.toThrow(NotFoundException)
    for (const w of writes) expect(w).not.toHaveBeenCalled()
  })

  describe('the platform admin seating themself', () => {
    /** The fixture's membership lookup says the admin is not in the workspace yet. */
    const notYetIn = (prisma: ReturnType<typeof service>['prisma']) =>
      prisma.membership.findFirst.mockImplementation(async ({ where }) =>
        where.userId === 'u-admin' || where.userId.startsWith('pending-')
          ? null
          : {
              id: 'm-1',
              role: 'bookkeeper',
              user: { displayName: 'Dana', email: 'dana@example.org' },
            }
      )

    it('seats the admin as themself when the address is a second verified one of theirs, and says so', async () => {
      const { service: s, prisma, log, clerk } = service()
      notYetIn(prisma)
      clerk.verifiedEmails.mockResolvedValue(['admin@example.org', 'admin.work@example.org'])
      await s.addMember(admin(), W, { email: ' Admin.Work@example.org ', role: 'owner' })
      expect(clerk.verifiedEmails).toHaveBeenCalledWith('u-admin')
      expect(prisma.user.create).not.toHaveBeenCalled()
      expect(prisma.membership.create).toHaveBeenCalledWith({
        data: { userId: 'u-admin', workspaceId: W, role: 'owner' },
      })
      expect(log.entries.map((e) => [e.subjectId, e.description])).toEqual([
        ['u-admin', 'admin@example.org (platform admin) added themself as owner'],
      ])
    })

    it('knows the address on the admin’s own account without asking Clerk', async () => {
      const { service: s, prisma, log, clerk } = service()
      notYetIn(prisma)
      await s.addMember(admin(), W, { email: 'admin@example.org', role: 'auditor' })
      expect(clerk.verifiedEmails).not.toHaveBeenCalled()
      expect(log.entries[0]?.description).toBe(
        'admin@example.org (platform admin) added themself as auditor'
      )
    })

    it('creates a workspace with the admin as its first owner, themself', async () => {
      const { service: s, prisma, log, clerk } = service()
      clerk.verifiedEmails.mockResolvedValue(['admin.work@example.org'])
      await s.create(admin(), {
        name: 'Riverbend Youth Services',
        ownerEmail: 'admin.work@example.org',
      })
      expect(prisma.user.create).not.toHaveBeenCalled()
      expect(prisma.membership.create).toHaveBeenCalledWith({
        data: { userId: 'u-admin', workspaceId: W, role: 'owner' },
      })
      expect(log.entries.map((e) => e.description)).toEqual([
        'Created the workspace Riverbend Youth Services with admin@example.org (platform admin) as its first owner, themself',
      ])
    })

    it('says so when the admin changes their own role', async () => {
      const { service: s, log } = service()
      const a = admin({ userId: 'u-bookkeeper-ws-1' })
      await s.setRole(a, W, 'u-bookkeeper-ws-1', 'owner')
      expect(log.entries.map((e) => e.description)).toEqual([
        'admin@example.org (platform admin) changed their own role from bookkeeper to owner',
      ])
    })

    it("never asks Clerk on an owner's invitation, and writes the owner's line unmarked", async () => {
      const { service: s, clerk, log } = service()
      await s.addMember(member('owner'), W, invite)
      expect(clerk.verifiedEmails).not.toHaveBeenCalled()
      expect(log.entries.map((e) => e.description)).toEqual([
        'Invited jules@example.org as auditor',
      ])
    })
  })

  it("makes the admin's placeholder inside the change, so a refused invitation leaves none unlogged", async () => {
    const { service: s, prisma, log } = service()
    // The placeholder is made, then the person turns out to be in the workspace already.
    prisma.membership.findFirst.mockResolvedValue({ id: 'm-x', role: 'auditor' } as never)
    await expect(s.addMember(admin(), W, invite)).rejects.toThrow('already in this workspace')
    // Inside the change (the fake's outer client refuses writes then), so the real one rolls it back.
    expect(prisma.user.create).toHaveBeenCalledTimes(1)
    expect(log.change.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.user.create.mock.invocationCallOrder[0]!
    )
    expect(prisma.membership.create).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
  })

  describe('the receipts address', () => {
    /**
     * The database's two answers: whether an address is taken (`taken`), and the workspace's address as the change
     * reads and locks it in its transaction (`locked`), which another owner may have changed since the page loaded.
     */
    const answers = (
      prisma: ReturnType<typeof service>['prisma'],
      locked: string | null,
      taken = false
    ) =>
      prisma.$queryRaw.mockImplementation(async (q: Prisma.Sql) =>
        q.sql.includes('FOR UPDATE') ? [{ receiptsAddress: locked }] : [{ taken }]
      )

    it('lets an owner set it, lowercased, and shows the full address once the domain is set', async () => {
      const { service: s, prisma, log } = service()
      answers(prisma, null)
      await s.setReceiptsAddress(member('owner'), W, ' Riverbend-Youth ')
      expect(prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: W },
        data: { receiptsAddress: 'riverbend-youth' },
      })
      expect(log.entries).toEqual([
        expect.objectContaining({
          description: 'Set the documents address',
          changes: [{ field: 'Documents address', before: null, after: 'riverbend-youth' }],
        }),
      ])
      const before = process.env.DOCS_DOMAIN
      prisma.workspace.findFirst.mockResolvedValueOnce({
        ...workspace(),
        receiptsAddress: 'riverbend-youth',
      })
      process.env.DOCS_DOMAIN = 'docs.example.org'
      try {
        const w = await s.get(member('auditor'), W)
        expect([w.receiptsAddress, w.receiptsEmail]).toEqual([
          'riverbend-youth',
          'riverbend-youth@docs.example.org',
        ])
      } finally {
        if (before === undefined) delete process.env.DOCS_DOMAIN
        else process.env.DOCS_DOMAIN = before
      }
    })

    it('lets an owner change it, with one line naming both addresses', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValueOnce({
        ...workspace(),
        receiptsAddress: 'riverbend-youth',
      })
      answers(prisma, 'riverbend-youth')
      await s.setReceiptsAddress(member('owner'), W, 'riverbend-two')
      expect(prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: W },
        data: { receiptsAddress: 'riverbend-two' },
      })
      expect(log.entries).toEqual([
        expect.objectContaining({
          description: 'Changed the documents address from riverbend-youth to riverbend-two',
          changes: [
            { field: 'Documents address', before: 'riverbend-youth', after: 'riverbend-two' },
          ],
        }),
      ])
    })

    it('names the address it replaced as read inside its own transaction, when another owner changed it since', async () => {
      const { service: s, prisma, log } = service()
      // The page (and the first read) still say riverbend-youth; another owner changed it to riverbend-mid since.
      prisma.workspace.findFirst.mockResolvedValueOnce({
        ...workspace(),
        receiptsAddress: 'riverbend-youth',
      })
      answers(prisma, 'riverbend-mid')
      await s.setReceiptsAddress(member('owner'), W, 'riverbend-two')
      const locked = prisma.$queryRaw.mock.calls.find(([q]) =>
        (q as Prisma.Sql).sql.includes('FOR UPDATE')
      )![0] as Prisma.Sql
      expect(locked.values).toEqual([W])
      // Locked before the change, in the same transaction.
      expect(log.change.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.$queryRaw.mock.invocationCallOrder.at(-1)!
      )
      expect(prisma.$queryRaw.mock.invocationCallOrder.at(-1)!).toBeLessThan(
        prisma.workspace.update.mock.invocationCallOrder[0]!
      )
      expect(log.entries).toEqual([
        expect.objectContaining({
          description: 'Changed the documents address from riverbend-mid to riverbend-two',
          changes: [
            { field: 'Documents address', before: 'riverbend-mid', after: 'riverbend-two' },
          ],
        }),
      ])
    })

    it('changes and logs nothing when another owner set the same address a moment ago', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValueOnce({
        ...workspace(),
        receiptsAddress: 'riverbend-youth',
      })
      answers(prisma, 'riverbend-two')
      await s.setReceiptsAddress(member('owner'), W, 'riverbend-two')
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('refuses to clear an address once it is set (400) and writes nothing', async () => {
      const { service: s, prisma, log } = service()
      for (const empty of ['', '  ', null]) {
        prisma.workspace.findFirst.mockResolvedValueOnce({
          ...workspace(),
          receiptsAddress: 'riverbend-youth',
        })
        await expect(s.setReceiptsAddress(member('owner'), W, empty)).rejects.toThrow(
          'changed, never cleared'
        )
      }
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it("refuses an address any workspace uses or used before (409), asked of the database first, in words that don't say which", async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValueOnce({
        ...workspace(),
        receiptsAddress: 'riverbend-youth',
      })
      answers(prisma, 'riverbend-youth', true)
      const refused = s.setReceiptsAddress(member('owner'), W, 'riverbend-old')
      await expect(refused).rejects.toThrow(ConflictException)
      await expect(refused).rejects.toThrow("That address isn't available; choose another")
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('refuses a malformed or taken address, a bookkeeper (403) and a stranger (404)', async () => {
      const { service: s, prisma } = service()
      for (const bad of ['ab', 'has space', '-start', 'end-', 'a'.repeat(41), 'under_score', 42])
        await expect(s.setReceiptsAddress(member('owner'), W, bad)).rejects.toThrow(
          BadRequestException
        )
      await expect(s.setReceiptsAddress(member('bookkeeper'), W, 'abc')).rejects.toThrow(
        ForbiddenException
      )
      await expect(s.setReceiptsAddress(stranger(), W, 'abc')).rejects.toThrow(NotFoundException)
      // Taken between the check and the change (the unique index): the same words as the check's.
      answers(prisma, null)
      prisma.workspace.update.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' })
      )
      await expect(s.setReceiptsAddress(member('owner'), W, 'abc')).rejects.toThrow(
        "That address isn't available; choose another"
      )
    })

    it('is not the platform admin to set: it is not a name, a list or a membership', async () => {
      const { service: s, prisma, log } = service()
      await expect(s.setReceiptsAddress(admin(), W, 'riverbend')).rejects.toThrow(
        ForbiddenException
      )
      // Seated as an owner, the admin flag still sets nothing: the admin routes carry it.
      await expect(s.setReceiptsAddress(admin(member('owner')), W, 'riverbend')).rejects.toThrow(
        ForbiddenException
      )
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })
  })

  describe('reading emailed documents with AI', () => {
    const off = () => ({ ...workspace(), readEmailedReceiptsWithAi: false })

    it('is off until an owner turns it on, with the line in the words of the screen', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValueOnce(off())
      await s.setReadEmailedReceiptsWithAi(member('owner'), W, true)
      expect(prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: W },
        data: { readEmailedReceiptsWithAi: true },
      })
      expect(log.entries).toEqual([
        expect.objectContaining({
          resource: 'workspace',
          description: 'Turned on reading emailed documents with AI',
          changes: [{ field: 'Read emailed documents with AI', before: 'off', after: 'on' }],
        }),
      ])
    })

    it('changes nothing and logs nothing when it already says so', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValueOnce(off())
      await s.setReadEmailedReceiptsWithAi(member('owner'), W, false)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('refuses a bookkeeper, an auditor and the platform admin (403), a stranger (404) and a non-boolean', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(off())
      for (const who of [member('bookkeeper'), member('auditor'), admin(), admin(member('owner'))])
        await expect(s.setReadEmailedReceiptsWithAi(who, W, true)).rejects.toThrow(
          ForbiddenException
        )
      await expect(s.setReadEmailedReceiptsWithAi(stranger(), W, true)).rejects.toThrow(
        NotFoundException
      )
      await expect(s.setReadEmailedReceiptsWithAi(member('owner'), W, 'yes')).rejects.toThrow(
        BadRequestException
      )
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })
  })

  describe('how long documents are kept (#238)', () => {
    const kept = (retentionYears: number | null) => ({ ...workspace(), retentionYears })

    it('an owner sets years after the award date, or back to indefinitely, each logged in the words of the screen', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValueOnce(kept(null) as never)
      await s.setRetentionYears(member('owner'), W, 7)
      expect(prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: W },
        data: { retentionYears: 7 },
      })
      prisma.workspace.findFirst.mockResolvedValueOnce(kept(7) as never)
      await s.setRetentionYears(member('owner'), W, null)
      expect(log.entries).toEqual([
        expect.objectContaining({
          description: 'Set how long documents are kept: 7 years after the award date',
          changes: [
            {
              field: 'Keep documents',
              before: 'Indefinitely',
              after: '7 years after the award date',
            },
          ],
        }),
        expect.objectContaining({
          description: 'Set how long documents are kept: indefinitely',
          changes: [
            {
              field: 'Keep documents',
              before: '7 years after the award date',
              after: 'Indefinitely',
            },
          ],
        }),
      ])
    })

    it('changes nothing when it already says so, and refuses part years, 0, over 50 and words', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(kept(3) as never)
      await s.setRetentionYears(member('owner'), W, 3)
      for (const bad of [2.5, 0, 51, '3', undefined])
        await expect(s.setRetentionYears(member('owner'), W, bad)).rejects.toThrow(
          BadRequestException
        )
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('refuses a bookkeeper, an auditor and the platform admin (403), and a stranger (404)', async () => {
      const { service: s, prisma } = service()
      prisma.workspace.findFirst.mockResolvedValue(kept(null) as never)
      for (const who of [member('bookkeeper'), member('auditor'), admin(), admin(member('owner'))])
        await expect(s.setRetentionYears(who, W, 5)).rejects.toThrow(ForbiddenException)
      await expect(s.setRetentionYears(stranger(), W, 5)).rejects.toThrow(NotFoundException)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
    })
  })

  describe('the custom fields (#95)', () => {
    const region = {
      key: 'region-c3d4',
      label: 'Region',
      type: 'list',
      kinds: ['grant'],
      required: false,
      options: [
        { key: 'north-0001', label: 'North' },
        { key: 'south-0002', label: 'South' },
      ],
    }
    const withRegion = () => ({ ...workspace(), customFields: [region] })

    it('saves a list whose values read the same in the log but differ, and clears the removed ones', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withRegion() as never)
      // One value named "North, South" in place of North and South: the log's words are alike, the list is not.
      await s.setCustomFields(member('owner'), W, [
        { ...region, options: [{ label: 'North, South' }] },
      ])
      expect(prisma.workspace.update.mock.calls[0][0].data.customFields[0].options).toEqual([
        { key: expect.stringMatching(/^north-south-/), label: 'North, South' },
      ])
      // The lock first, then one clearing per removed value.
      expect((prisma.$queryRaw.mock.calls[0][0] as string[]).join('?')).toMatch(
        /pg_advisory_xact_lock\(hashtext\(\?\)\)/
      )
      expect(prisma.$queryRaw.mock.calls[0][1]).toBe(`custom-fields:${W}`)
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2)
      expect(log.entries).toHaveLength(1)
    })

    it('refuses a save from a page that read an older list, writing nothing', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withRegion() as never)
      // The page read no fields; another owner has added Region since. Saving the page's list must not remove it.
      await expect(
        s.setCustomFields(
          member('owner'),
          W,
          [{ label: 'Site', type: 'text', kinds: ['grant'] }],
          []
        )
      ).rejects.toThrow(ConflictException)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('refuses a removal that would clear more values than the owner was warned of, writing nothing', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withRegion() as never)
      // The page counted South on no engagement; a bookkeeper has chosen it on one since.
      prisma.$executeRaw.mockResolvedValueOnce(1)
      await expect(
        s.setCustomFields(
          member('owner'),
          W,
          [{ ...region, options: [region.options[0]] }],
          [region],
          0
        )
      ).rejects.toThrow(/more engagements were given a value/)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
      // As many as it was warned of: saved.
      prisma.$executeRaw.mockResolvedValueOnce(1)
      await s.setCustomFields(
        member('owner'),
        W,
        [{ ...region, options: [region.options[0]] }],
        [region],
        1
      )
      expect(prisma.workspace.update).toHaveBeenCalledTimes(1)
    })

    it('saves nothing when the list is the same', async () => {
      const { service: s, prisma, log } = service()
      prisma.workspace.findFirst.mockResolvedValue(withRegion() as never)
      await s.setCustomFields(member('owner'), W, [region])
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('refuses a list made before another save changed the fields, writing nothing', async () => {
      const { service: s, prisma, log } = service()
      // Read as it was; by the time the save holds the lock, another owner has removed Region.
      prisma.workspace.findFirst
        .mockResolvedValueOnce(withRegion() as never)
        .mockResolvedValue({ ...workspace(), customFields: [] } as never)
      await expect(
        s.setCustomFields(member('owner'), W, [{ ...region, label: 'Area' }])
      ).rejects.toThrow(ConflictException)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })
  })

  describe("a funder's monitor (#237)", () => {
    const owner = member('owner')
    const rows = [
      { id: 'e-1', name: 'Summer Youth Employment' },
      { id: 'e-2', name: 'Winter Coats' },
    ]
    const invite = {
      email: 'grants@example.org',
      role: 'monitor' as Role,
      engagementIds: ['e-1'],
      confirmPersonal: true,
    }
    function monitored() {
      const s = service()
      s.prisma.engagement.findMany.mockImplementation(
        async ({ where }: { where: { id: { in: string[] } } }) =>
          rows.filter((r) => where.id.in.includes(r.id))
      )
      const monitorEngagement = { createMany: jest.fn(), deleteMany: jest.fn() }
      Object.assign(s.prisma, {
        monitorEngagement,
        $queryRaw: jest.fn(),
        $transaction: jest.fn((write: (tx: unknown) => Promise<unknown>) => write(s.prisma)),
      })
      return { ...s, monitorEngagement }
    }
    const seat = (engagements: typeof rows) => ({
      id: 'm-1',
      role: 'monitor',
      user: { displayName: 'Gale', email: 'grants@example.org' },
      monitorEngagements: engagements.map((engagement) => ({ engagement })),
    })

    it('is invited with the engagements the owner chose, in one change, each named in the log', async () => {
      const { service: workspaces, monitorEngagement, log } = monitored()
      await workspaces.addMember(owner, W, invite)
      expect(monitorEngagement.createMany).toHaveBeenCalledWith({
        data: [{ membershipId: 'm-2', engagementId: 'e-1', createdById: owner.userId }],
      })
      expect(log.entries).toEqual([
        expect.objectContaining({
          description: 'Invited grants@example.org as monitor of Summer Youth Employment',
          changes: [
            { field: 'Role', after: 'Monitor' },
            { field: 'Engagements', after: 'Summer Youth Employment' },
          ],
        }),
      ])
    })

    it("needs an engagement, of this workspace, and an owner: never the platform admin's", async () => {
      const { service: workspaces, prisma } = monitored()
      await expect(
        workspaces.addMember(owner, W, { ...invite, engagementIds: [] })
      ).rejects.toThrow('at least one engagement')
      await expect(
        workspaces.addMember(owner, W, { ...invite, engagementIds: ['e-elsewhere'] })
      ).rejects.toBeInstanceOf(NotFoundException)
      await expect(
        workspaces.addMember(owner, W, { ...invite, role: 'auditor' })
      ).rejects.toBeInstanceOf(BadRequestException)
      for (const who of [admin(), member('bookkeeper'), member('auditor')])
        await expect(workspaces.addMember(who, W, invite)).rejects.toBeInstanceOf(
          ForbiddenException
        )
      expect(prisma.membership.create).not.toHaveBeenCalled()
    })

    it('has their engagements changed by owners alone, only what differs', async () => {
      const { service: workspaces, prisma, monitorEngagement, log } = monitored()
      prisma.membership.findFirst.mockResolvedValue(seat([rows[0]!]) as never)
      await workspaces.setMonitorEngagements(owner, W, 'u-mon', ['e-1'], true)
      expect(log.entries).toEqual([])
      await workspaces.setMonitorEngagements(owner, W, 'u-mon', ['e-2'], true)
      expect(monitorEngagement.deleteMany).toHaveBeenCalledWith({
        where: { membershipId: 'm-1', engagementId: { notIn: ['e-2'] } },
      })
      expect(log.entries).toEqual([
        expect.objectContaining({
          description: 'Changed the engagements grants@example.org monitors',
          changes: [
            { field: 'Engagements', before: 'Summer Youth Employment', after: 'Winter Coats' },
          ],
        }),
      ])
      for (const who of [admin(), member('bookkeeper'), member('auditor')])
        await expect(
          workspaces.setMonitorEngagements(who, W, 'u-mon', ['e-1'], true)
        ).rejects.toBeInstanceOf(ForbiddenException)
      await expect(
        workspaces.setMonitorEngagements(stranger(), W, 'u-mon', ['e-1'], true)
      ).rejects.toBeInstanceOf(NotFoundException)
    })

    it('ends with just what this owner chose, whatever another owner saved a moment before', async () => {
      const { service: workspaces, prisma, monitorEngagement, log } = monitored()
      // Read as they had e-1; by the time this save holds the seat, another owner has given them e-2 instead.
      prisma.membership.findFirst
        .mockResolvedValueOnce(seat([rows[0]!]) as never)
        .mockResolvedValue(seat([rows[1]!]) as never)
      await workspaces.setMonitorEngagements(owner, W, 'u-mon', ['e-1', 'e-2'], true)
      expect(monitorEngagement.deleteMany).toHaveBeenCalledWith({
        where: { membershipId: 'm-1', engagementId: { notIn: ['e-1', 'e-2'] } },
      })
      expect(monitorEngagement.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: ['e-1', 'e-2'].map((engagementId) => ({
            membershipId: 'm-1',
            engagementId,
            createdById: owner.userId,
          })),
        })
      )
      // The log says what it was when the save was made, not when the screen was opened.
      expect(log.entries).toEqual([
        expect.objectContaining({
          changes: [
            {
              field: 'Engagements',
              before: 'Winter Coats',
              after: 'Summer Youth Employment, Winter Coats',
            },
          ],
        }),
      ])
    })

    it('takes away what another owner added meanwhile, even when this owner changed nothing', async () => {
      const { service: workspaces, prisma, monitorEngagement, log } = monitored()
      // Read as they had e-1; by the time this save holds the seat, another owner has added e-2.
      prisma.membership.findFirst
        .mockResolvedValueOnce(seat([rows[0]!]) as never)
        .mockResolvedValue(seat(rows) as never)
      await workspaces.setMonitorEngagements(owner, W, 'u-mon', ['e-1'], true)
      expect(monitorEngagement.deleteMany).toHaveBeenCalledWith({
        where: { membershipId: 'm-1', engagementId: { notIn: ['e-1'] } },
      })
      expect(log.entries).toHaveLength(1)
    })

    it('refuses a monitor invite or engagement save without confirmPersonal: true', async () => {
      const { service: workspaces, prisma, monitorEngagement } = monitored()
      for (const confirmPersonal of [undefined, false]) {
        await expect(
          workspaces.addMember(owner, W, { ...invite, confirmPersonal })
        ).rejects.toThrow(BadRequestException)
      }
      expect(prisma.membership.create).not.toHaveBeenCalled()
      prisma.membership.findFirst.mockResolvedValue(seat([rows[0]!]) as never)
      for (const confirmPersonal of [undefined, false]) {
        await expect(
          workspaces.setMonitorEngagements(owner, W, 'u-mon', ['e-2'], confirmPersonal)
        ).rejects.toThrow(BadRequestException)
      }
      expect(monitorEngagement.createMany).not.toHaveBeenCalled()
      expect(monitorEngagement.deleteMany).not.toHaveBeenCalled()
    })

    it('is never made, or made a member, by a change of role', async () => {
      const { service: workspaces, prisma } = monitored()
      await expect(workspaces.setRole(owner, W, 'u-x', 'monitor')).rejects.toThrow('invite them')
      prisma.membership.findFirst.mockResolvedValue(seat([]) as never)
      await expect(workspaces.setRole(owner, W, 'u-mon', 'owner')).rejects.toThrow('invite them')
      expect(prisma.membership.update).not.toHaveBeenCalled()
    })

    it("gives owners each engagement with its funder contacts' emails", async () => {
      const { service: workspaces, prisma } = service()
      prisma.engagement.findMany.mockResolvedValue([
        {
          id: 'e-1',
          name: 'A',
          funders: [],
          funder: 'City',
          funderContact: 'Gale, Grants@Example.org',
        },
        { id: 'e-2', name: 'B', funders: [], funder: null, funderContact: null },
      ])
      expect(await workspaces.monitorChoices(owner, W)).toEqual([
        { id: 'e-1', name: 'A', contactEmails: ['grants@example.org'] },
        { id: 'e-2', name: 'B', contactEmails: [] },
      ])
      await expect(workspaces.monitorChoices(member('auditor'), W)).rejects.toBeInstanceOf(
        ForbiddenException
      )
    })
  })

  describe('renaming a workspace', () => {
    it('lets an owner rename theirs, trimmed, with the line in the words of the screen', async () => {
      const { service: s, prisma, log } = service()
      await s.rename(member('owner'), W, '  Riverbend Youth  ')
      expect(prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: W },
        data: { name: 'Riverbend Youth' },
      })
      expect(log.entries).toEqual([
        {
          workspaceId: W,
          resource: 'workspace',
          subjectId: W,
          action: 'update',
          description: 'Renamed the workspace from Riverbend Youth Services to Riverbend Youth',
          changes: [
            {
              field: 'Workspace name',
              before: 'Riverbend Youth Services',
              after: 'Riverbend Youth',
            },
          ],
        },
      ])
    })

    it('lets the platform admin rename any, marked as theirs', async () => {
      const { service: s, log } = service()
      await s.rename(admin(), W, 'Harbor Youth')
      expect(log.entries.map((e) => e.description)).toEqual([
        'Renamed the workspace from Riverbend Youth Services to Harbor Youth (by a platform admin)',
      ])
    })

    it('needs a name of at most 120 characters, and writes nothing when it is unchanged', async () => {
      const { service: s, prisma } = service()
      const owner = member('owner')
      for (const bad of ['', '   ', 'x'.repeat(121), 42, null])
        await expect(s.rename(owner, W, bad)).rejects.toThrow(BadRequestException)
      await s.rename(owner, W, 'x'.repeat(120))
      await s.rename(owner, W, ' Riverbend Youth Services ')
      expect(prisma.workspace.update).toHaveBeenCalledTimes(1)
    })

    it('refuses a bookkeeper or auditor (403) and a stranger (404)', async () => {
      const { service: s, prisma } = service()
      await expect(s.rename(member('bookkeeper'), W, 'x')).rejects.toThrow(ForbiddenException)
      await expect(s.rename(member('auditor'), W, 'x')).rejects.toThrow(ForbiddenException)
      await expect(s.rename(stranger(), W, 'x')).rejects.toThrow(NotFoundException)
      expect(prisma.workspace.update).not.toHaveBeenCalled()
    })
  })

  describe('rule-set requests (#14)', () => {
    it('stores a rule-set request with official links from an owner/bookkeeper and blocks auditors', async () => {
      const { service: s, prisma, log } = service()
      await expect(
        s.suggest(member('auditor'), W, {
          kind: 'rule-set',
          name: 'Local Grant Rules',
          links: ['https://example.org/rules.pdf'],
        })
      ).rejects.toThrow(ForbiddenException)
      // A blank name or a link that is not a web address is refused by the body reader (workspace-body.spec.ts).
      expect(prisma.suggestion.create).not.toHaveBeenCalled()

      await s.suggest(member('bookkeeper'), W, {
        kind: 'rule-set',
        name: 'Delaware State Plan',
        links: ['https://example.gov/plan.pdf'],
      })
      expect(prisma.suggestion.create).toHaveBeenCalledWith({
        data: {
          workspaceId: W,
          userId: 'u-bookkeeper-ws-1',
          kind: 'rule-set',
          text: 'Delaware State Plan — https://example.gov/plan.pdf',
        },
      })
      expect(log.entries.map((e) => [e.description, e.changes])).toEqual([
        ['Requested a new rule set', [{ field: 'Rule set request' }]],
      ])
    })
  })
})
