import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import type { ExpenseDto, ReportDetail } from '@ad/types'
import { CostCheckOpen } from './CostCheck'
import { CrossCheckChips, crossChecksOf } from './CrossCheck'

const e = { id: 'x1', itemNumber: '2121' } as ExpenseDto
const records = { expenses: [], documents: [], how: 'file' }
const openCheck = { id: 'k1', code: 'duplicate-item', expenseId: 'x1', records }
const decision = {
  checkId: 'k0',
  expenseId: 'x1',
  code: 'duplicate-item',
  decision: 'keep',
  comment: 'Two invoices, two printings.',
  by: 'dana@riverbend.example.org',
  at: '2026-12-28T15:00:00Z',
  records,
}
const month = (checks: object[], decisions: object[]) =>
  ({ checks, decisions, expenses: [e] }) as unknown as ReportDetail

const chips = (r: ReportDetail, open: ((id: string) => void) | null = () => {}) =>
  renderToString(
    <CostCheckOpen.Provider value={open}>
      <CrossCheckChips r={r} e={e} />
    </CostCheckOpen.Provider>
  )

describe('the cross-check chips on an expense (#204)', () => {
  it('is yellow while a check is open, even beside an earlier decision', () => {
    const html = chips(month([openCheck], [decision]))
    expect(html).toContain('Charged Twice')
    expect(html).toContain('aud-chip-caution')
    expect(html).not.toContain('Explained')
  })

  it('is green once kept, and shows neither the explanation nor who decided', () => {
    const html = chips(month([], [decision]))
    expect(html).toContain('Charged Twice Explained')
    expect(html).toContain('aud-chip-ok')
    expect(html).not.toContain('Two invoices')
  })

  it('stays green once Fix the data cleared it', () => {
    const html = chips(month([], [{ ...decision, decision: 'cleared', by: null, comment: '' }]))
    expect(html).toContain('Charged Twice Explained')
  })

  it('is grey once excluded, unless the cost rule chip already says so', () => {
    const excluded = { ...decision, decision: 'exclude' }
    expect(chips(month([], [excluded]))).toContain('Excluded from the grant')
    const cost = { ...excluded, checkId: 'c0', code: 'cost-rule', records: undefined }
    expect(chips(month([], [excluded, cost]))).toBe('')
  })

  it('shows one chip a kind, each by its own name', () => {
    const amount = { ...openCheck, id: 'k2', code: 'receipt-amount' }
    const html = chips(month([openCheck, amount], []))
    expect(html).toContain('Charged Twice')
    expect(html).toContain('Receipt Amount')
  })

  it('shows nothing with no cross-check, or where the page opens no dialog', () => {
    expect(chips(month([], []))).toBe('')
    expect(chips(month([openCheck], []), null)).toBe('')
  })

  it('leaves one already explained when it came in to its message (Import anyway)', () => {
    expect(chips(month([{ ...openCheck, severity: 'info' }], []))).toBe('')
  })

  it('opens the newest decision of a check, never an older one kept on file', () => {
    const newer = { ...decision, checkId: 'k5', at: '2026-12-30T10:00:00Z' }
    expect(crossChecksOf(month([], [decision, newer])).map((k) => k.id)).toEqual(['k5'])
  })

  it('lets the dialog step through open and decided checks alike', () => {
    const amount = { ...decision, checkId: 'k0', code: 'receipt-amount' }
    expect(crossChecksOf(month([openCheck], [amount])).map((k) => k.id)).toEqual(['k1', 'k0'])
    // The same check open again: its older decision is on file, not one to step through.
    expect(crossChecksOf(month([openCheck], [decision])).map((k) => k.id)).toEqual(['k1'])
  })
})
