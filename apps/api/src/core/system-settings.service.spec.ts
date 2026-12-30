import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { INITIAL_SYSTEM_VALUES, SYSTEM_SETTINGS } from '@ad/types'
import { maxFunders, systemValue, SystemSettingsService } from './system-settings.service'
import { member } from './testing/callers'

type Row = { key: string; value: number; changedByEmail: string; changedAt: Date }

/** The table as rows, newest first, as Prisma would answer the service's queries. */
function settings(start: Omit<Row, 'changedByEmail' | 'changedAt'>[] = []) {
  const rows: Row[] = start.map((r, i) => ({
    ...r,
    changedByEmail: 'admin@example.org',
    changedAt: new Date(Date.UTC(2026, 11, 29 - i)),
  }))
  const newest = () => [...rows].sort((a, b) => +b.changedAt - +a.changedAt)
  const systemSetting = {
    findFirst: jest.fn(
      async ({ where }: { where: { key: string; changedAt?: { lt: Date } } }) =>
        newest().find(
          (r) => r.key === where.key && (!where.changedAt || r.changedAt < where.changedAt.lt)
        ) ?? null
    ),
    findMany: jest.fn(async (q: { distinct?: string[] }) => {
      if (!q.distinct) return newest()
      const seen = new Set<string>()
      return newest().filter((r) => !seen.has(r.key) && seen.add(r.key))
    }),
    create: jest.fn(async ({ data }: { data: Row }) => {
      rows.push({ ...data, changedAt: new Date(Date.UTC(2026, 11, 30, rows.length)) })
    }),
  }
  const prisma = {
    systemSetting,
    // The lock every save takes first, so two saves never check against the same old values.
    locks: [] as string[],
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        systemSetting,
        $queryRaw: jest.fn(async (sql: TemplateStringsArray) => {
          prisma.locks.push(sql.join('?'))
          return []
        }),
      })
    ),
  }
  return { prisma, service: new SystemSettingsService(prisma as never) }
}

describe('the system settings', () => {
  const admin = { ...member('owner'), admin: true }

  it('starts as the app ships it, and the newest save is in force', async () => {
    expect(await maxFunders(settings().prisma as never)).toBe(INITIAL_SYSTEM_VALUES['max-funders'])
    const { prisma, service } = settings([
      { key: 'max-funders', value: 4 },
      { key: 'max-funders', value: 12 },
      { key: 'shared-link-days', value: 14 },
    ])
    expect(await systemValue(prisma as never, 'max-funders')).toBe(4)
    expect(await service.values()).toEqual({
      ...INITIAL_SYSTEM_VALUES,
      'max-funders': 4,
      'shared-link-days': 14,
    })
  })

  it('saves only what changed, all at once, with who made it', async () => {
    const { service, prisma } = settings()
    const saved = await service.save(admin, {
      'max-funders': 15,
      'shared-link-days': INITIAL_SYSTEM_VALUES['shared-link-days'],
      'shared-session-minutes': 90,
    })
    expect(prisma.systemSetting.create).toHaveBeenCalledTimes(2)
    expect(prisma.systemSetting.create).toHaveBeenCalledWith({
      data: {
        key: 'max-funders',
        value: 15,
        changedAt: expect.any(Date),
        changedById: admin.userId,
        changedByEmail: admin.email,
      },
    })
    expect(saved.values['max-funders']).toBe(15)
    expect(saved.values['shared-session-minutes']).toBe(90)
    expect(saved.lastChange['max-funders']?.changedByEmail).toBe(admin.email)
    expect(saved.lastChange['shared-link-days']).toBeUndefined()
    expect(prisma.locks).toEqual([expect.stringMatching(/pg_advisory_xact_lock/)])
  })

  it.each([1, 51, 2.5, NaN])('refuses %s funders and keeps nothing', async (value) => {
    const { service, prisma } = settings()
    await expect(
      service.save(admin, { 'max-funders': value, 'shared-link-days': 3 })
    ).rejects.toThrow('Funders on one award: Enter a whole number of funders, 2 to 50')
    expect(prisma.systemSetting.create).not.toHaveBeenCalled()
  })

  it('keeps a new link within the longest a link can last', async () => {
    const { service } = settings()
    await expect(service.save(admin, { 'shared-link-days': 40 })).rejects.toThrow(
      'At most the longest a link can last (30 days)'
    )
    await expect(
      service.save(admin, { 'shared-link-days': 40, 'shared-link-max-days': 60 })
    ).resolves.toBeTruthy()
  })

  it('refuses a key that is not a setting', async () => {
    await expect(settings().service.save(admin, { 'max-anything': 3 })).rejects.toThrow(
      'Not a setting: max-anything'
    )
  })

  it('lists each save with its value before', async () => {
    const { service } = settings([
      { key: 'max-funders', value: 15 },
      { key: 'unfiled-email-days', value: 60 },
      { key: 'max-funders', value: 12 },
    ])
    expect((await service.history()).map((e) => [e.area, e.subject, e.changes[0]])).toEqual([
      ['settings', 'Funders on one award', '12 → 15 funders'],
      ['email', 'Unfiled emails are kept for', '30 → 60 days'],
      ['settings', 'Funders on one award', '10 → 12 funders'],
    ])
  })
})

describe("the database's ranges", () => {
  it('are the same keys and ranges as SYSTEM_SETTINGS', () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../../prisma/migrations/20261231000200_admin_history_settings/migration.sql'
      ),
      'utf8'
    )
    const inDb = Object.fromEntries(
      [...sql.matchAll(/WHEN '([a-z-]+)' THEN "value" BETWEEN (\d+) AND (\d+)/g)].map((m) => [
        m[1],
        [Number(m[2]), Number(m[3])],
      ])
    )
    const inApp = Object.fromEntries(
      Object.entries(SYSTEM_SETTINGS).map(([k, s]) => [k, [s.min, s.max]])
    )
    expect(inDb).toEqual(inApp)
  })
})
