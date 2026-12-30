import { ConflictException } from '@nestjs/common'
import { fingerprint } from './source-watch'
import { ALL_SOURCES } from './source-watch-sources'
import { CHECK_EVERY_MS, SourceWatchService } from './source-watch.service'

// Every text here is FIXTURE: made up for tests, never real regulation text.
const OLD = 'FIXTURE: the made-up rule as it read when its copy was saved, long enough to count.'
const NEW = OLD.replace('made-up rule', 'other made-up rule')
const FIRST = ALL_SOURCES[0]
const ADMIN = { userId: 'admin-1', email: 'admin@example.org' } as never

type Row = {
  citation: string
  savedHash: string | null
  savedAt: Date | null
  checkedAt: Date | null
  status: string
  newHash: string | null
  reason: string | null
}

type Where = Partial<Row> & { citation: string }

// The two tables the service writes, in memory.
function setup() {
  const rows = new Map<string, Row>()
  const actions: unknown[] = []
  const sourceWatch = {
    findMany: async () => [...rows.values()].map((r) => ({ ...r })),
    create: async ({ data }: { data: Partial<Row> & { citation: string } }) => {
      const empty = { savedHash: null, savedAt: null, newHash: null, reason: null }
      rows.set(data.citation, { ...empty, ...data } as Row)
    },
    updateMany: async ({ where, data }: { where: Where; data: Partial<Row> }) => {
      const found = rows.get(where.citation)
      if (!found || Object.entries(where).some(([k, v]) => found[k as keyof Row] !== v))
        return { count: 0 }
      rows.set(where.citation, { ...found, ...data })
      return { count: 1 }
    },
  }
  const prisma = {
    sourceWatch,
    adminAction: { create: async ({ data }: { data: unknown }) => void actions.push(data) },
    $transaction: async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma),
  }
  return { service: new SourceWatchService(prisma as never), rows, actions }
}

const reading = (text: string | null, reason = '') => jest.fn(async () => ({ text, reason }))
const day = (n: number) => new Date(Date.UTC(2027, 0, 1) + n * 24 * 60 * 60_000)

describe('SourceWatchService', () => {
  it('saves a copy of every source on the first check and flags nothing', async () => {
    const { service, rows } = setup()
    expect(await service.checkDue(reading(OLD), day(0))).toBe(ALL_SOURCES.length)
    expect(rows.get(FIRST.citation)).toMatchObject({
      savedHash: fingerprint(OLD),
      status: 'unchanged',
    })
    expect((await service.list()).flags).toEqual([])
  })

  it('compares at once with a copy saved before the app ever checked', async () => {
    const { service, rows } = setup()
    rows.set(FIRST.citation, {
      citation: FIRST.citation,
      savedHash: fingerprint(OLD),
      savedAt: day(0),
      checkedAt: null,
      status: 'unchanged',
      newHash: null,
      reason: null,
    })
    expect((await service.list()).checkedAt).toBeNull()
    await service.checkDue(reading(NEW), day(0))
    expect((await service.list()).flags.map((f) => f.citation)).toEqual([FIRST.citation])
  })

  it('checks a source again only after a week', async () => {
    const { service } = setup()
    await service.checkDue(reading(OLD), day(0))
    const read = reading(NEW)
    expect(await service.checkDue(read, day(6))).toBe(0)
    expect(read).not.toHaveBeenCalled()
    expect(await service.checkDue(read, new Date(day(0).getTime() + CHECK_EVERY_MS))).toBe(
      ALL_SOURCES.length
    )
  })

  it('flags a change and keeps the saved copy until a person marks it reviewed', async () => {
    const { service, rows, actions } = setup()
    await service.checkDue(reading(OLD), day(0))
    await service.checkDue(reading(NEW), day(7))
    await service.checkDue(reading(NEW), day(14))
    const [flag] = (await service.list()).flags
    expect(flag).toMatchObject({
      citation: FIRST.citation,
      url: FIRST.url,
      status: 'changed',
      hash: fingerprint(NEW),
    })
    expect(rows.get(FIRST.citation)?.savedHash).toBe(fingerprint(OLD))

    const after = await service.markReviewed(ADMIN, FIRST.citation, flag.hash!)
    expect(after.flags.map((f) => f.citation)).not.toContain(FIRST.citation)
    expect(rows.get(FIRST.citation)?.savedHash).toBe(fingerprint(NEW))
    expect(actions).toEqual([
      expect.objectContaining({ kind: 'source-reviewed', subject: FIRST.citation }),
    ])
  })

  it('flags a source it cannot read without touching its saved copy', async () => {
    const { service, rows } = setup()
    await service.checkDue(reading(OLD), day(0))
    await service.checkDue(reading(null, 'HTTP 403'), day(7))
    expect((await service.list()).flags[0]).toMatchObject({
      status: 'could-not-check',
      reason: 'HTTP 403',
      hash: null,
    })
    expect(rows.get(FIRST.citation)?.savedHash).toBe(fingerprint(OLD))
  })

  it('drops its result when a person marks the change reviewed during the download', async () => {
    const { service, rows } = setup()
    await service.checkDue(reading(OLD), day(0))
    await service.checkDue(reading(NEW), day(7))
    const read = jest.fn(async (url: string) => {
      if (url === FIRST.url) await service.markReviewed(ADMIN, FIRST.citation, fingerprint(NEW))
      return { text: NEW, reason: '' }
    })
    await service.checkDue(read, day(14))
    expect(rows.get(FIRST.citation)).toMatchObject({
      savedHash: fingerprint(NEW),
      status: 'unchanged',
      newHash: null,
    })
    // Still due, so the next pass checks it against the copy just accepted.
    expect(await service.checkDue(reading(NEW), day(14))).toBe(1)
    expect((await service.list()).flags.map((f) => f.citation)).not.toContain(FIRST.citation)
  })

  it('refuses a review of text that is no longer what was found, and records nothing', async () => {
    const { service, actions } = setup()
    await service.checkDue(reading(OLD), day(0))
    await service.checkDue(reading(NEW), day(7))
    await expect(service.markReviewed(ADMIN, FIRST.citation, 'stale')).rejects.toThrow(
      ConflictException
    )
    expect(actions).toEqual([])
  })
})
