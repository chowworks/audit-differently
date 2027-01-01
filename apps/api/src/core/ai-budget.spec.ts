import { Logger } from '@nestjs/common'
import type { PrismaService } from '../prisma/prisma.service'
import { aiBudget } from './ai-budget'

const prisma = (row: object | Error, values: { key: string; value: number }[] = []) => {
  const $queryRaw = jest.fn<Promise<object[]>, unknown[]>(async () => {
    if (row instanceof Error) throw row
    return [row]
  })
  return {
    $queryRaw,
    db: {
      systemSetting: { findMany: async () => values },
      $queryRaw,
    } as unknown as PrismaService,
  }
}
const LIMITS = [
  { key: 'ai-reads-workspace-day', value: 5 },
  { key: 'ai-reads-app-day', value: 50 },
]
const LOG = { workspace: 'log', app: 'log' } as const

describe('aiBudget (#254)', () => {
  let warn: jest.SpyInstance
  let error: jest.SpyInstance
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  it('in log mode lets a read past the budget through, and logs the limit, workspace id and count', async () => {
    const p = prisma({ taken: true, workspaceReads: 6, appReads: 6 }, LIMITS)
    expect(await aiBudget(p.db, 'W1', LOG)()).toBe(true)
    // No limit is handed to the database, so it only counts.
    expect(p.$queryRaw.mock.calls[0]!.slice(1)).toEqual(['W1', null, null])
    expect(warn.mock.calls).toEqual([
      ['Daily AI budget (workspace, log) passed: workspace W1, 6 of 5 reads'],
    ])
  })

  it('logs nothing within the budget', async () => {
    const p = prisma({ taken: true, workspaceReads: 5, appReads: 50 }, LIMITS)
    expect(await aiBudget(p.db, 'W1', LOG)()).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it('enforces one budget at a time', async () => {
    const p = prisma({ taken: false, workspaceReads: 5, appReads: 9 }, LIMITS)
    expect(await aiBudget(p.db, 'W1', { workspace: 'enforce', app: 'log' })()).toBe(false)
    expect(p.$queryRaw.mock.calls[0]!.slice(1)).toEqual(['W1', 5, null])
    expect(String(warn.mock.calls[0]![0])).toContain('used up')
  })

  it('a count that fails stops nothing in log mode, and sends nothing once enforced', async () => {
    const p = prisma(new Error('down'), LIMITS)
    expect(await aiBudget(p.db, 'W1', LOG)()).toBe(true)
    expect(await aiBudget(p.db, 'W1', { workspace: 'log', app: 'enforce' })()).toBe(false)
    expect(error).toHaveBeenCalledTimes(2)
  })
})
