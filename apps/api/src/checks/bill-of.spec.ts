import { billOf } from './checks.service'

/** The bill a shared cost is a share of (#204): what the shares check adds up. */
describe('billOf', () => {
  const books = (how: 'split' | 'entry', account: string, total = 1000) => ({
    allocationType: 'books',
    vendor: 'Harbor Property',
    totalCost: total,
    allocatedAmount: 600,
    date: new Date('2026-09-01T00:00:00Z'),
    booksSplit: { how, transactionId: 'T9', account, total, rows: [], less: [], billed: 600 },
  })

  it("keeps a journal entry's pools apart by account, even of the same total", () => {
    expect(billOf(books('entry', '6100 Rent'))!.key).not.toBe(
      billOf(books('entry', '6200 Insurance'))!.key
    )
  })

  it('keeps a transaction split by class one bill across its accounts', () => {
    expect(billOf(books('split', '6100 Rent'))!.key).toBe(
      billOf(books('split', '6200 Insurance'))!.key
    )
  })

  it('has no bill for a direct cost', () => {
    expect(billOf({ ...books('split', '6100 Rent'), allocationType: 'direct' })).toBeUndefined()
  })
})
