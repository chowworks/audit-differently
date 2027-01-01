import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { member, scoped, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { BudgetModificationService } from './budget-modification.service'
import { aiReadModification } from './read-award'

// The AI reader itself is tested in read-award.spec.ts; here only whether it is asked, and with what.
jest.mock('./read-award', () => ({
  ...jest.requireActual('./read-award'),
  aiReadModification: jest.fn(),
}))
const mockRead = aiReadModification as jest.Mock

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
  lines: [
    {
      budgetLineId: 'b-1',
      newName: null,
      newReportLine: null,
      delta: 500,
      budgetLine: { name: 'Supplies' },
    },
  ],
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
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      // A draft's new lines, which saving turns into budget lines.
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
      // The saved modifications' net per line, for the current amounts the reader is told.
      groupBy: jest.fn().mockResolvedValue([]),
    },
    budgetLine: {
      findMany: jest.fn().mockResolvedValue([{ id: 'b-1', name: 'Supplies', sortOrder: 0 }]),
      create: jest.fn().mockResolvedValue({ id: 'b-new' }),
    },
    monthlyReport: { findMany: jest.fn().mockResolvedValue([]) },
    document: {
      findFirst: jest.fn().mockResolvedValue({ kind: 'budget-approval' }),
    },
  }
  const engagements = { detail: jest.fn().mockResolvedValue({ id: 'e-1' }) }
  const budget = {
    recheck: jest.fn().mockResolvedValue(undefined),
    contentTypeOf: (name: string) =>
      name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
  }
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
  it('starts a draft with the deltas and any new line by name, creating no budget line, and logs it', async () => {
    const { svc, prisma, log } = service()
    await svc.create(member('owner'), 'e-1', input())
    expect(prisma.budgetModification.create).toHaveBeenCalled()
    // A draft counts nowhere: its new line waits on the modification line, with no budget line yet.
    expect(prisma.budgetLine.create).not.toHaveBeenCalled()
    expect(prisma.budgetModificationLine.createMany).toHaveBeenCalledWith({
      data: [
        { modificationId: 'm-1', budgetLineId: 'b-1', delta: '500.00' },
        {
          modificationId: 'm-1',
          newName: 'Printing',
          newReportLine: 'program-costs',
          delta: '200.00',
        },
      ],
    })
    expect(log.entries.map((e) => e.action)).toEqual(['create'])
  })

  it('refuses, all at once, a new line named like one on the budget, a line changed twice, and a $0 change', async () => {
    const { svc, prisma } = service()
    const bad = {
      ...input(),
      lines: [
        { budgetLineId: 'b-1', delta: 0 },
        { budgetLineId: 'b-1', delta: 10 },
      ],
      newLines: [{ name: ' supplies ', reportLine: 'program-costs' as const, delta: 5 }],
    }
    await expect(svc.create(member('owner'), 'e-1', bad)).rejects.toThrow(
      'Check the lines: a change of $0 changes nothing; a line is changed twice; the budget already has a line named “supplies”.'
    )
    expect(prisma.budgetModificationLine.createMany).not.toHaveBeenCalled()
  })

  it('keeps a contract modification as the proof, as it does a funder budget approval', async () => {
    const { svc, prisma } = service()
    prisma.document.findFirst.mockResolvedValueOnce({ kind: 'contract-modification' })
    await svc.create(member('owner'), 'e-1', { ...input(), documentId: 'd-mod' })
    expect(prisma.budgetModification.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ documentId: 'd-mod' }) })
    )
  })

  it('refuses a draft naming a document that is not this engagement’s proof of the change', async () => {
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

  it('creates a draft’s new lines when it is saved, at approved $0 after the others, and points the change at them', async () => {
    const { svc, prisma } = service(modRow({ documentId: 'doc-1' }))
    prisma.budgetModificationLine.findMany.mockResolvedValueOnce([
      { id: 'ml-2', newName: 'Printing', newReportLine: 'program-costs', delta: 200 },
    ])
    await svc.save(member('owner'), 'm-1')
    expect(prisma.budgetLine.create).toHaveBeenCalledWith({
      data: {
        engagementId: 'e-1',
        name: 'Printing',
        reportLine: 'program-costs',
        amount: '0',
        sortOrder: 1,
      },
    })
    expect(prisma.budgetModificationLine.update).toHaveBeenCalledWith({
      where: { id: 'ml-2' },
      data: { budgetLineId: 'b-new', newName: null, newReportLine: null },
    })
    // A line of the same name added to the budget since the draft was written: refused, nothing saved.
    const late = service(modRow({ documentId: 'doc-1' }))
    late.prisma.budgetModificationLine.findMany.mockResolvedValueOnce([
      { id: 'ml-2', newName: 'Supplies', newReportLine: 'program-costs', delta: 200 },
    ])
    await expect(late.svc.save(member('owner'), 'm-1')).rejects.toThrow(
      'The budget already has a line named “Supplies”: change that line instead.'
    )
    expect(late.prisma.budgetModification.update).not.toHaveBeenCalled()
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
  describe('reading a contract modification with AI', () => {
    const PDF = { buffer: Buffer.from('%PDF-1.7 fictional'), originalname: 'Modification 2.pdf' }
    beforeEach(() => mockRead.mockReset())

    it('sends nothing without the person’s yes, or for a file that is not what it says', async () => {
      const { svc, log } = service()
      const empty = await svc.readFromDocument(member('owner'), 'e-1', PDF, false)
      expect(empty).toMatchObject({ changes: [], newLines: [], unplaceable: [], otherChanges: [] })
      const fake = { buffer: Buffer.from('not a pdf'), originalname: 'Modification 2.pdf' }
      await svc.readFromDocument(member('owner'), 'e-1', fake, true)
      expect(mockRead).not.toHaveBeenCalled()
      expect(log.entries).toEqual([])
    })

    it('sends the file with the lines’ names, report lines and current amounts, and logs the read', async () => {
      mockRead.mockResolvedValue(null)
      const { svc, prisma, log } = service()
      prisma.budgetLine.findMany.mockResolvedValue([
        { id: 'b-1', name: 'Supplies', reportLine: 'program-costs', amount: 1200 },
      ])
      const read = await svc.readFromDocument(member('bookkeeper'), 'e-1', PDF, true)
      expect(mockRead).toHaveBeenCalledWith(
        PDF.buffer,
        'application/pdf',
        [{ id: 'b-1', name: 'Supplies', reportLine: 'program-costs', current: 1200 }],
        expect.any(Function)
      )
      // Nothing read is an empty form, so the person enters the changes by hand.
      expect(read.changes).toEqual([])
      expect(log.entries).toEqual([
        expect.objectContaining({
          action: 'read',
          subjectId: 'e-1',
          description:
            'Read a contract modification with AI to fill in a budget modification of Coding Pathway',
        }),
      ])
    })

    it('refuses an auditor and another workspace before anything is sent', async () => {
      await expect(
        service().svc.readFromDocument(member('auditor'), 'e-1', PDF, true)
      ).rejects.toBeInstanceOf(ForbiddenException)
      await expect(
        service().svc.readFromDocument(stranger(), 'e-1', PDF, true)
      ).rejects.toBeInstanceOf(NotFoundException)
      expect(mockRead).not.toHaveBeenCalled()
    })
  })
})
