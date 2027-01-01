import { NotFoundException } from '@nestjs/common'
import type { FinalReport } from '@ad/types'
import type { Caller } from '../core/caller'
import { tenantContext } from '../core/tenant-context'
import { MonitorService } from './monitor.service'
import { SharedRecords } from './shared-records.service'

/** A funder's monitor (#237) on a small stand-in for the database (fictional data only). */
const confirmed = {
  id: 'e-1',
  workspaceId: 'ws-1',
  name: 'Youth Jobs',
  number: null,
  funder: 'City Fund',
  workspaceName: 'Riverbend Youth Services',
  submittedMonths: 2,
  lastMonth: '2026-08',
}

function setup() {
  let grants = [confirmed]
  const prisma = {
    $queryRaw: jest.fn(async () => grants),
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn({})),
    user: {
      findUnique: jest.fn(async () => ({ displayName: 'Gale', email: 'grants@example.org' })),
    },
  }
  const month = (period: string, n: number) => ({
    period,
    expenses: [
      {
        id: `X${n}`,
        reportLine: 'program-costs',
        date: `${period}-10`,
        vendor: 'Northwind Supply',
        itemNumber: `RYS-${n}`,
        allocatedAmount: 12.5,
        documents: [{ document: { id: `doc-${n}`, kind: 'invoice', fileName: `${n}.pdf` } }],
      },
    ],
    wexPayments: [],
    lines: [],
    form: { period },
    signedCopy: { id: `signed-${n}` },
  })
  const contexts: unknown[] = []
  const reports = {
    finalReport: jest.fn(async () => {
      contexts.push(tenantContext())
      return {
        engagement: { name: 'Youth Jobs', workspaceName: 'Riverbend Youth Services' },
        months: [month('2026-07', 1), month('2026-08', 2)],
      } as unknown as FinalReport
    }),
  }
  const documents = {
    file: jest.fn(async () => {
      contexts.push(tenantContext())
      return { bytes: new Uint8Array([1]) }
    }),
  }
  const lines: { who: Caller; description: string }[] = []
  const log = {
    log: jest.fn(async (who: Caller, e: { description: string }) => {
      lines.push({ who, description: e.description })
    }),
    also: jest.fn(async (_tx: unknown, who: Caller, e: { description: string }) => {
      lines.push({ who, description: e.description })
    }),
    alsoMany: jest.fn(),
  }
  const service = new MonitorService(
    prisma as never,
    new SharedRecords(
      prisma as never,
      reports as never,
      documents as never,
      {} as never,
      log as never,
      { submittedOnly: jest.fn(async () => null) } as never
    )
  )
  return { service, documents, lines, contexts, revoke: () => (grants = []) }
}

describe("a funder's monitor", () => {
  it('lists their engagements without the workspace ids', async () => {
    const [e] = await setup().service.list('mon')
    expect(e).toEqual(expect.objectContaining({ id: 'e-1', submittedMonths: 2 }))
    expect(e).not.toHaveProperty('workspaceId')
  })

  it('opens every submitted month, as the monitor of that engagement alone, logged by their email', async () => {
    const { service, lines, contexts } = setup()
    const r = await service.report('mon', 'e-1')
    expect(r.funder?.months.map((m) => m.period)).toEqual(['2026-08', '2026-07'])
    expect(r.expiresAt).toBeNull()
    expect(contexts).toEqual([{ monitor: { userId: 'mon', engagementId: 'e-1' } }])
    expect(lines).toEqual([
      {
        who: expect.objectContaining({ userId: 'mon', email: 'grants@example.org' }),
        description:
          "Viewed 2 monthly reports of Youth Jobs, 2 transactions as the funder's monitor",
      },
    ])
  })

  it('opens the documents its page shows and no other', async () => {
    const { service, documents } = setup()
    await service.file('mon', 'e-1', 'doc-1')
    await service.file('mon', 'e-1', 'signed-2')
    await expect(service.file('mon', 'e-1', 'doc-draft')).rejects.toBeInstanceOf(NotFoundException)
    await expect(service.proof('mon', 'e-1', 'expense', 'X1', 'doc-2')).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(documents.file).toHaveBeenCalledTimes(2)
  })

  it('answers 404 for an engagement not confirmed, and from the moment one is taken away', async () => {
    const { service, documents, revoke } = setup()
    await expect(service.report('mon', 'e-2')).rejects.toBeInstanceOf(NotFoundException)
    await service.report('mon', 'e-1')
    revoke()
    await expect(service.report('mon', 'e-1')).rejects.toBeInstanceOf(NotFoundException)
    await expect(service.file('mon', 'e-1', 'doc-1')).rejects.toBeInstanceOf(NotFoundException)
    expect(documents.file).not.toHaveBeenCalled()
  })

  it('stops a zip part way once the engagement is taken away', async () => {
    const { service, documents, lines, contexts, revoke } = setup()
    const { fileName, chunks } = await service.export('mon', 'e-1')
    expect(fileName).toBe('Youth Jobs - transactions.zip')
    expect(lines[0]!.description).toBe(
      "Downloaded 2 transactions of Youth Jobs with 2 documents as the funder's monitor"
    )
    const drain = async () => {
      for await (const chunk of chunks) {
        void chunk
        if (documents.file.mock.calls.length === 1) revoke()
      }
    }
    await expect(drain()).rejects.toBeInstanceOf(NotFoundException)
    expect(documents.file).toHaveBeenCalledTimes(1)
    expect(contexts.at(-1)).toEqual({ monitor: { userId: 'mon', engagementId: 'e-1' } })
  })
})
