import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { member, scoped, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { BudgetModificationService } from './budget-modification.service'

/**
 * Budget modifications (#93): who may change them, that a draft needs the funder's document to save, that a saved
 * one is append-only, and that saving re-checks the months and reopens the closed or submitted ones.
 */
const engagement = () => ({ id: 'e-1', workspaceId: W, name: 'Coding Pathway' })

/** A modification row as Prisma reads it, rich enough for both the draft load and the DTO load. */
const modRow = (over: Record<string, unknown> = {}) => ({
  id: 'm-1',
  workspaceId: W,
  engagementId: 'e-1',
  status: 'draft',
  effectiveDate: new Date('2027-01-15'),
  description: 'Supplies increase',
  documentId: null as string | null,
  savedAt: null as Date | null,
  createdByEmail: 'owner@ws-1.example.org',
  document: null as { id: string; fileName: string } | null,
  lines: [{ budgetLineId: 'b-1', delta: 500, budgetLine: { name: 'Supplies' } }],
  ...over,
})

const input = () => ({
  effectiveDate: '2027-01-15',
  description: 'Supplies increase',
  lines: [{ budgetLineId: 'b-1', delta: 500 }],
  newLines: [{ name: 'Printing', reportLine: 'program-costs' as const, delta: 200 }],
})

function service(mod = modRow()) {
  const prisma = {
    engagement: scoped(engagement()),
    budgetModification: {
      ...scoped(mod),
      create: jest.fn().mockResolvedValue({ id: 'm-1', workspaceId: W }),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    budgetModificationLine: {
      create: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    budgetLine: {
      findMany: jest.fn().mockResolvedValue([{ id: 'b-1', sortOrder: 0 }]),
      create: jest.fn().mockResolvedValue({ id: 'b-new' }),
    },
    monthlyReport: { findMany: jest.fn().mockResolvedValue([]) },
    document: {
      findFirst: jest.fn().mockResolvedValue({ kind: 'budget-approval' }),
    },
  }
  const engagements = { detail: jest.fn().mockResolvedValue({ id: 'e-1' }) }
  const budget = { recheck: jest.fn().mockResolvedValue(undefined) }
  const log = fakeLog(prisma)
  const svc = new BudgetModificationService(
    prisma as never,
    engagements as never,
    budget as never,
    log as never
  )
  return { svc, prisma, engagements, budget, log }
}

describe('BudgetModificationService', () => {
  it('starts a draft with the deltas and any new line (created at $0), and logs it', async () => {
    const { svc, prisma, log } = service()
    await svc.create(member('owner'), 'e-1', input())
    expect(prisma.budgetModification.create).toHaveBeenCalled()
    // The new line becomes a budget line at approved $0.
    expect(prisma.budgetLine.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ amount: '0', name: 'Printing' }) })
    )
    // One modification line for the existing delta and one for the new line.
    expect(prisma.budgetModificationLine.create).toHaveBeenCalledTimes(2)
    expect(log.entries.map((e) => e.action)).toEqual(['create'])
  })

  it('refuses a draft naming a document that is not this engagement’s funder budget approval', async () => {
    const { svc, prisma } = service()
    prisma.document.findFirst.mockResolvedValueOnce(null)
    await expect(
      svc.create(member('owner'), 'e-1', { ...input(), documentId: 'd-other' })
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(prisma.budgetModification.create).not.toHaveBeenCalled()
    prisma.document.findFirst.mockResolvedValueOnce({ kind: 'invoice' })
    await expect(
      svc.update(member('owner'), 'm-1', { ...input(), documentId: 'd-inv' })
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(prisma.budgetModification.update).not.toHaveBeenCalled()
  })

  it('refuses to save a draft without the funder’s approval document', async () => {
    const { svc } = service(modRow({ documentId: null }))
    await expect(svc.save(member('owner'), 'm-1')).rejects.toBeInstanceOf(BadRequestException)
  })

  it('saves a draft with a document, re-checks the months, and reopens none when all are drafts', async () => {
    const { svc, prisma, budget } = service(modRow({ documentId: 'doc-1' }))
    const out = await svc.save(member('owner'), 'm-1')
    expect(prisma.budgetModification.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'saved' }) })
    )
    expect(budget.recheck).toHaveBeenCalledWith('e-1')
    expect(out.backToDraft).toEqual([])
  })

  it('refuses to change or discard a saved modification (append-only)', async () => {
    const saved = modRow({ status: 'saved', documentId: 'doc-1', savedAt: new Date() })
    await expect(service(saved).svc.update(member('owner'), 'm-1', input())).rejects.toBeInstanceOf(
      BadRequestException
    )
    await expect(service(saved).svc.save(member('owner'), 'm-1')).rejects.toBeInstanceOf(
      BadRequestException
    )
    await expect(service(saved).svc.remove(member('owner'), 'm-1')).rejects.toBeInstanceOf(
      BadRequestException
    )
  })

  it('lets an owner and a bookkeeper change it, and refuses an auditor and another workspace', async () => {
    await expect(service().svc.create(member('bookkeeper'), 'e-1', input())).resolves.toBeDefined()
    await expect(service().svc.create(member('auditor'), 'e-1', input())).rejects.toBeInstanceOf(
      ForbiddenException
    )
    await expect(service().svc.create(stranger(), 'e-1', input())).rejects.toBeInstanceOf(
      NotFoundException
    )
  })
})
