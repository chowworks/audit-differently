import { AdminHistoryService } from './admin-history.service'

describe('the Admin change history', () => {
  it("lists every tool's changes in one list, newest first", async () => {
    const at = (d: number) => new Date(Date.UTC(2026, 11, d))
    const prisma = {
      receiptsAddress: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { address: 'harbor', releasedAt: at(5), releasedByEmail: 'kim@example.org' },
          ]),
      },
      adminAction: {
        findMany: jest.fn().mockResolvedValue([
          {
            at: at(4),
            actorEmail: 'kim@example.org',
            subject: 'riverbend@docs.example.org',
            detail: 'Ran again (was failed)',
          },
        ]),
      },
    }
    const users = {
      changes: jest.fn().mockResolvedValue([
        {
          at: at(1).toISOString(),
          actorEmail: 'kim@example.org',
          targetEmail: 'pat@example.org',
          oldRole: null,
          newRole: 'admin',
          outcome: 'failed',
        },
      ]),
    }
    const reading = {
      history: jest.fn().mockResolvedValue([
        {
          changedAt: at(3).toISOString(),
          changedByEmail: 'kim@example.org',
          part: 'highlights',
          changes: ['Pay stub: highlights net pay'],
        },
      ]),
    }
    const matching = {
      history: jest.fn().mockResolvedValue([
        {
          changedAt: at(2).toISOString(),
          changedByEmail: null,
          part: 'expenses',
          changes: ['Receipt days: 3 → 5'],
        },
      ]),
    }
    const settings = {
      history: jest.fn().mockResolvedValue([
        {
          at: at(6).toISOString(),
          byEmail: 'kim@example.org',
          area: 'settings',
          subject: 'Funders on one award',
          changes: ['10 → 15 funders'],
        },
      ]),
    }
    const list = await new AdminHistoryService(
      prisma as never,
      users as never,
      reading as never,
      matching as never,
      settings as never
    ).list()
    expect(list.map((e) => [e.area, e.subject, e.changes[0], e.failed ?? false])).toEqual([
      ['settings', 'Funders on one award', '10 → 15 funders', false],
      ['email', expect.stringContaining('harbor'), 'Released: it can be chosen again', false],
      ['email', 'riverbend@docs.example.org', 'Ran again (was failed)', false],
      ['matching', 'Proof highlighting', 'Pay stub: highlights net pay', false],
      ['matching', 'Expense matching', 'Receipt days: 3 → 5', false],
      ['admins', 'pat@example.org', 'not an admin → admin', true],
    ])
  })
})
