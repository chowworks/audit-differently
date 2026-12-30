import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { ruleSetsOf } from '@ad/types'
import { member, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { WorkspaceRuleSetsService } from './workspace-rule-sets.service'

/** #116: the rule sets every engagement of a workspace follows, unless it keeps its own. Fictional rows. */
function setup(workspaceRuleSets: string[] = ['federal-cost-principles']) {
  const prisma = {
    workspace: {
      findUniqueOrThrow: jest.fn(async () => ({ ruleSets: workspaceRuleSets })),
      update: jest.fn(async () => ({ id: W, workspaceId: W })),
    },
    engagement: {
      findMany: jest.fn(async () => [
        {
          id: 'e-1',
          name: 'Adult IT Training',
          ownRuleSets: true,
          ruleSets: ['federal-cost-principles', 'wioa-admin'],
          monthlyReports: [{ id: 'r-1' }],
        },
        {
          id: 'e-2',
          name: 'Coding Pathway',
          ownRuleSets: false,
          ruleSets: [],
          monthlyReports: [{ id: 'r-2' }, { id: 'r-3' }],
        },
        {
          id: 'e-3',
          name: 'Youth Summer Jobs 2026',
          ownRuleSets: false,
          ruleSets: [],
          monthlyReports: [],
        },
      ]),
    },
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
    s: new WorkspaceRuleSetsService(prisma as never, log as never, checks as never),
    prisma,
    log,
    checks,
  }
}

describe('ruleSetsOf', () => {
  it("is the engagement's own list when it keeps one, else the workspace's", () => {
    const workspace = { ruleSets: ['federal-cost-principles', 'dol-additions'] }
    expect(ruleSetsOf({ ownRuleSets: true, ruleSets: ['wioa-admin'] }, workspace)).toEqual([
      'wioa-admin',
    ])
    // Its own list replaces the workspace's even when empty: only the award's own terms apply.
    expect(ruleSetsOf({ ownRuleSets: true, ruleSets: [] }, workspace)).toEqual([])
    expect(ruleSetsOf({ ownRuleSets: false, ruleSets: ['wioa-admin'] }, workspace)).toEqual(
      workspace.ruleSets
    )
  })
})

describe('WorkspaceRuleSetsService', () => {
  it("lists the workspace's rule sets and what each engagement follows", async () => {
    const { s } = setup()
    const dto = await s.list(member('bookkeeper'), W)
    expect(dto).toEqual({
      ruleSets: ['federal-cost-principles'],
      canEdit: false,
      engagements: [
        {
          id: 'e-1',
          name: 'Adult IT Training',
          own: true,
          ruleSets: ['federal-cost-principles', 'wioa-admin'],
        },
        { id: 'e-2', name: 'Coding Pathway', own: false, ruleSets: ['federal-cost-principles'] },
        {
          id: 'e-3',
          name: 'Youth Summer Jobs 2026',
          own: false,
          ruleSets: ['federal-cost-principles'],
        },
      ],
    })
    expect((await s.list(member('owner'), W)).canEdit).toBe(true)
  })

  it('previews the engagements a change reaches, with their months, and those that keep their own', async () => {
    const { s } = setup()
    expect(await s.previewOf(member('owner'), W, { ruleSets: ['dol-additions'] })).toEqual({
      engagements: [
        { id: 'e-2', name: 'Coding Pathway', months: 2 },
        { id: 'e-3', name: 'Youth Summer Jobs 2026', months: 0 },
      ],
      own: [{ id: 'e-1', name: 'Adult IT Training' }],
    })
  })

  it('saves with its log line, then checks again only the months of the engagements that follow it', async () => {
    const { s, prisma, log, checks } = setup()
    await s.save(member('owner'), W, { ruleSets: ['dol-additions', 'federal-cost-principles'] })
    // In the catalogue's order, whatever order they were picked in.
    expect(prisma.workspace.update).toHaveBeenCalledWith({
      where: { id: W },
      data: { ruleSets: ['federal-cost-principles', 'dol-additions'] },
    })
    expect(log.entries).toHaveLength(1)
    expect(log.entries[0]).toMatchObject({
      workspaceId: W,
      resource: 'workspace',
      action: 'update',
      description:
        'Changed the rule sets for every engagement on Configuration Data (2 engagements, 2 months checked again)',
    })
    expect(checks.refresh.mock.calls.map((c) => c[0])).toEqual(['r-2', 'r-3'])
  })

  it('writes nothing when nothing changed', async () => {
    const { s, prisma, log, checks } = setup()
    await s.save(member('owner'), W, { ruleSets: ['federal-cost-principles'] })
    expect(prisma.workspace.update).not.toHaveBeenCalled()
    expect(log.entries).toEqual([])
    expect(checks.refresh).not.toHaveBeenCalled()
  })

  it('refuses a rule set not on the list', async () => {
    const { s, log } = setup()
    await expect(s.save(member('owner'), W, { ruleSets: ['made-up'] })).rejects.toThrow(
      BadRequestException
    )
    await expect(
      s.save(member('owner'), W, { ruleSets: 'federal-cost-principles' })
    ).rejects.toThrow(BadRequestException)
    expect(log.entries).toEqual([])
  })

  it('lets only an owner change them; a bookkeeper reads, an auditor is refused, another workspace is a 404', async () => {
    const { s, prisma } = setup()
    await expect(s.save(member('bookkeeper'), W, { ruleSets: [] })).rejects.toThrow(
      ForbiddenException
    )
    await expect(s.previewOf(member('bookkeeper'), W, { ruleSets: [] })).rejects.toThrow(
      ForbiddenException
    )
    await expect(s.list(member('auditor'), W)).rejects.toThrow(ForbiddenException)
    await expect(s.list(stranger(), W)).rejects.toThrow(NotFoundException)
    expect(prisma.workspace.update).not.toHaveBeenCalled()
  })
})
