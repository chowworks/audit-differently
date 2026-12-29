import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import type { ExpenseDto, ReportDetail } from '@ad/types'
import { CostCheckOpen, CostRuleChip, costChecksOf } from './CostCheck'

const e = { id: 'x1', itemNumber: '2121' } as ExpenseDto
const cost = { kind: 'travel', rules: [], waived: [] } as unknown as NonNullable<
  ReportDetail['checks'][number]['cost']
>
const openCheck = { id: 'k1', code: 'cost-rule', expenseId: 'x1', cost }
const decision = {
  checkId: 'k0',
  expenseId: 'x1',
  code: 'cost-rule',
  decision: 'keep',
  comment: 'Rate sheet attached.',
  by: 'dana@riverbend.example.org',
  at: '2026-12-28T15:00:00Z',
  cost,
}
const month = (checks: object[], decisions: object[]) =>
  ({ checks, decisions, expenses: [e] }) as unknown as ReportDetail

const chip = (r: ReportDetail, open: ((id: string) => void) | null = () => {}) =>
  renderToString(
    <CostCheckOpen.Provider value={open}>
      <CostRuleChip r={r} e={e} />
    </CostCheckOpen.Provider>
  )

describe('the cost rule chip on an expense (#116)', () => {
  it('is yellow while a check is open, even beside an earlier decision', () => {
    const html = chip(month([openCheck], [decision]))
    expect(html).toContain('Cost Rule Warning')
    expect(html).toContain('ad-chip-caution')
  })

  it('is green once its checks are decided, and shows neither the comment nor the decider', () => {
    const html = chip(month([], [decision]))
    expect(html).toContain('Cost Rule Explained')
    expect(html).not.toContain('Rate sheet attached.')
  })

  it('shows nothing with no cost check, or where the page opens no dialog', () => {
    expect(chip(month([], []))).toBe('')
    expect(chip(month([openCheck], []), null)).toBe('')
  })

  it('lets the dialog step through open and decided checks alike', () => {
    expect(costChecksOf(month([openCheck], [decision])).map((k) => k.id)).toEqual(['k1', 'k0'])
  })
})
