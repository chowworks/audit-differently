import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common'
import type { FinalReport } from '@ad/types'
import { codeHash, newToken, sha256 } from './secrets'
import { SharedRecords } from './shared-records.service'
import { SharedViewService } from './shared-view.service'

/** The access gates of a shared link's page, on a small in-memory stand-in for the database (fictional data only). */
const MIN = 60_000
const link = {
  id: 'link-1',
  workspaceId: 'ws-1',
  engagementId: 'e-1',
  recipientName: 'Pat Rivera',
  recipientEmail: 'pat@example.org',
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * MIN),
  turnedOffAt: null as Date | null,
  items: [{ key: 'expense:X1' }],
  dateFrom: new Date('2026-07-01'),
  dateTo: new Date('2026-07-31'),
  engagement: { workspace: { name: 'Riverbend Youth Services' } },
  kind: 'transactions',
  months: [] as string[],
}

type Access = {
  id: string
  linkId: string
  codeHash: string
  codeExpiresAt: Date
  attempts: number
  sessionHash: string | null
  sessionStartedAt: Date | null
  sessionEndsAt?: Date | null
  lastSeenAt: Date | null
  createdAt: Date
}

function setup(opts: { documents?: string[]; funder?: string[] } = {}) {
  const shared = opts.funder
    ? { ...link, kind: 'funder', months: opts.funder, items: [] as typeof link.items }
    : link
  const rows: Access[] = []
  const matches = (r: Access, w: Record<string, unknown>) =>
    Object.entries(w).every(([k, v]) => {
      const have = (r as unknown as Record<string, unknown>)[k]
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        const o = v as { gt?: Date; lt?: number; gte?: number; not?: string }
        if (o.gt !== undefined) return (have as Date) > o.gt
        if (o.gte !== undefined) return (have as number) >= o.gte
        if (o.lt !== undefined) return (have as number) < o.lt
        if (o.not !== undefined) return have !== o.not
      }
      return have === v
    })
  const access = {
    findFirst: jest.fn(
      async ({ where }: { where: Record<string, unknown> }) =>
        [...rows].sort((a, b) => +b.createdAt - +a.createdAt).find((r) => matches(r, where)) ?? null
    ),
    findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((r) => matches(r, where))
    ),
    findUnique: jest.fn(
      async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null
    ),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: Record<string, unknown>
        data: Record<string, unknown>
      }) => {
        const hit = rows.filter((r) => matches(r, where))
        for (const r of hit)
          for (const [k, v] of Object.entries(data))
            (r as unknown as Record<string, unknown>)[k] =
              v && typeof v === 'object' && 'increment' in v
                ? (r as unknown as Record<string, number>)[k] +
                  (v as { increment: number }).increment
                : v
        return { count: hit.length }
      }
    ),
    update: jest.fn(async () => ({})),
  }
  const prisma = {
    systemSetting: { findFirst: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn(async () => [{ id: link.id, workspaceId: link.workspaceId }]),
    shareLink: { findUnique: jest.fn(async () => shared) },
    shareLinkAccess: access,
  }
  const expense = {
    id: 'X1',
    reportLine: 'program-costs',
    date: '2026-07-10',
    vendor: 'Northwind Supply',
    itemNumber: 'RYS-1',
    allocatedAmount: 12.5,
    documents: (opts.documents ?? ['doc-1']).map((id) => ({ document: { id } })),
  }
  const reports = {
    finalReport: jest.fn(
      async () =>
        ({
          engagement: { name: 'Youth Jobs', workspaceName: 'Riverbend Youth Services' },
          months: ['2026-07', '2026-08'].map((period, n) => ({
            period,
            expenses: [
              n ? { ...expense, id: 'X2', documents: [{ document: { id: 'doc-aug' } }] } : expense,
            ],
            wexPayments: [],
            lines: [],
            form: { period },
            signedCopy: { id: `signed-${period}` },
          })),
        }) as unknown as FinalReport
    ),
  }
  const documents = { file: jest.fn(async () => ({ bytes: new Uint8Array() })) }
  const forecast = { submittedOnly: jest.fn(async () => null) }
  const log = { log: jest.fn(async () => undefined) }
  const service = new SharedViewService(
    prisma as never,
    new SharedRecords(
      prisma as never,
      reports as never,
      documents as never,
      {} as never,
      log as never,
      forecast as never
    ),
    log as never,
    {} as never
  )
  const add = (code: string, at: number, extra: Partial<Access> = {}) => {
    const id = `a-${rows.length + 1}`
    rows.push({
      id,
      linkId: link.id,
      codeHash: codeHash(id, code),
      codeExpiresAt: new Date(Date.now() + 10 * MIN),
      attempts: 0,
      sessionHash: null,
      sessionStartedAt: null,
      lastSeenAt: null,
      createdAt: new Date(at),
      ...extra,
    })
    return id
  }
  return { service, rows, add, documents, log, reports, prisma }
}

const token = newToken()

describe('a shared link code', () => {
  it('opens the page with the newest code, once', async () => {
    const { service, add } = setup()
    add('111111', Date.now() - 2 * MIN)
    add('222222', Date.now() - MIN)
    await expect(service.verify(token, '222222')).resolves.toHaveProperty('session')
    await expect(service.verify(token, '222222')).rejects.toBeInstanceOf(BadRequestException)
  })
  it('never lets an earlier code open the page once a newer one was used', async () => {
    const { service, add } = setup()
    add('111111', Date.now() - 2 * MIN)
    add('222222', Date.now() - MIN)
    await service.verify(token, '222222')
    await expect(service.verify(token, '111111')).rejects.toBeInstanceOf(BadRequestException)
  })
  it('names an earlier email’s code and opens nothing', async () => {
    const { service, add } = setup()
    add('111111', Date.now() - 2 * MIN)
    add('222222', Date.now() - MIN)
    await expect(service.verify(token, '111111')).rejects.toThrow('earlier email')
  })
  it('stops comparing after five tries', async () => {
    const { service, add } = setup()
    add('222222', Date.now() - MIN, { attempts: 5 })
    await expect(service.verify(token, '222222')).rejects.toThrow('expired')
  })
  it('spends a code on its last try, so raising the tries later never revives it', async () => {
    const { service, add, prisma } = setup()
    add('222222', Date.now() - MIN, { attempts: 4 })
    await expect(service.verify(token, '111111')).rejects.toThrow('no longer works')
    prisma.systemSetting.findFirst.mockResolvedValue({ value: 10 })
    await expect(service.verify(token, '222222')).rejects.toThrow('expired')
  })
  it('spends a code refused as out of tries after the setting was lowered, for good', async () => {
    const { service, add, prisma } = setup()
    add('222222', Date.now() - MIN, { attempts: 4 })
    prisma.systemSetting.findFirst.mockResolvedValue({ value: 3 })
    await expect(service.verify(token, '222222')).rejects.toThrow('expired')
    prisma.systemSetting.findFirst.mockResolvedValue({ value: 10 })
    await expect(service.verify(token, '222222')).rejects.toThrow('expired')
  })
})

describe('a shared link session', () => {
  it('opens only the documents of the chosen transactions', async () => {
    const { service, add, documents } = setup({ documents: ['doc-1'] })
    const session = newToken()
    add('0', Date.now() - 5 * MIN, { sessionHash: sha256(session), sessionStartedAt: new Date() })
    await expect(service.file(token, session, 'doc-1')).resolves.toBeDefined()
    expect(documents.file).toHaveBeenCalledTimes(1)
    await expect(service.file(token, session, 'doc-elsewhere')).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(documents.file).toHaveBeenCalledTimes(1)
  })
  it('builds the report once for several document opens', async () => {
    const { service, add, reports } = setup({ documents: ['doc-1'] })
    const session = newToken()
    add('0', Date.now() - 5 * MIN, { sessionHash: sha256(session), sessionStartedAt: new Date() })
    await service.file(token, session, 'doc-1')
    await service.file(token, session, 'doc-1')
    await expect(service.file(token, session, 'doc-2')).rejects.toBeInstanceOf(NotFoundException)
    expect(reports.finalReport).toHaveBeenCalledTimes(1)
  })
  it('closes after the hour', async () => {
    const { service, add } = setup()
    const session = newToken()
    add('0', Date.now() - 90 * MIN, {
      sessionHash: sha256(session),
      sessionStartedAt: new Date(Date.now() - 61 * MIN),
    })
    await expect(service.file(token, session, 'doc-1')).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })
  it('keeps the end a session was opened with when the setting is raised later', async () => {
    const { service, add, rows, prisma } = setup()
    add('222222', Date.now() - MIN)
    const { session, minutes } = await service.verify(token, '222222')
    expect(minutes).toBe(60)
    expect(rows[0].sessionEndsAt?.getTime()).toBe(rows[0].sessionStartedAt!.getTime() + 60 * MIN)
    // Closed 30 minutes ago; an admin then raises the session length to 2 hours.
    rows[0].sessionStartedAt = new Date(Date.now() - 90 * MIN)
    rows[0].sessionEndsAt = new Date(Date.now() - 30 * MIN)
    prisma.systemSetting.findFirst.mockResolvedValue({ value: 120 })
    await expect(service.file(token, session, 'doc-1')).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })
  it('refuses a session the link never opened', async () => {
    const { service } = setup()
    await expect(service.file(token, newToken(), 'doc-1')).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })
})

describe('a funder link', () => {
  const opened = (funder: string[]) => {
    const s = setup({ funder })
    const session = newToken()
    s.add('0', Date.now() - 5 * MIN, { sessionHash: sha256(session), sessionStartedAt: new Date() })
    return { ...s, session }
  }
  it("shows its months' forms and every transaction on them, and no other month's", async () => {
    const { service, session } = opened(['2026-07'])
    const r = await service.report(token, session)
    expect(r.funder?.months.map((m) => m.period)).toEqual(['2026-07'])
    expect(r.items.map((i) => i.key)).toEqual(['expense:X1'])
  })
  it('opens the signed copy and documents of its months alone', async () => {
    const { service, session, documents } = opened(['2026-07'])
    await service.file(token, session, 'signed-2026-07')
    await service.file(token, session, 'doc-1')
    for (const other of ['signed-2026-08', 'doc-aug'])
      await expect(service.file(token, session, other)).rejects.toBeInstanceOf(NotFoundException)
    expect(documents.file).toHaveBeenCalledTimes(2)
  })
  it('drops a month that is not submitted today', async () => {
    const { service, session } = opened(['2026-06'])
    const r = await service.report(token, session)
    expect(r.funder?.months).toEqual([])
    expect(r.items).toEqual([])
  })
  it('gives a link of transactions no form, burn down or signed copy', async () => {
    const { service, add } = setup()
    const session = newToken()
    add('0', Date.now() - 5 * MIN, { sessionHash: sha256(session), sessionStartedAt: new Date() })
    expect((await service.report(token, session)).funder).toBeNull()
    await expect(service.file(token, session, 'signed-2026-07')).rejects.toBeInstanceOf(
      NotFoundException
    )
  })
})
