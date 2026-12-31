import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import type { ExpenseDto, ReportDetail } from '@ad/types'
import { CostCheckOpen, CostRuleChip, costChecksOf } from './CostCheck'
import { LineSections } from './budget-groups'
import { requiredPurposes } from './proof-rows'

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
    expect(html).toContain('aud-chip-caution')
  })

  it('is green once its checks are decided, and shows neither the comment nor the decider', () => {
    const html = chip(month([], [decision]))
    expect(html).toContain('Cost Rule Explained')
    expect(html).not.toContain('Rate sheet attached.')
  })

  it('stays green once Fix the data cleared it: no cost rules apply any more', () => {
    const html = chip(month([], [{ ...decision, decision: 'cleared', by: null, comment: '' }]))
    expect(html).toContain('Cost Rule Explained')
    expect(html).toContain('aud-chip-ok')
  })

  it('is grey once the expense is excluded from the grant', () => {
    const html = chip(month([], [{ ...decision, decision: 'exclude' }]))
    expect(html).toContain('Excluded from the grant')
    expect(html).toContain('aud-chip-muted')
    expect(html).not.toContain('Cost Rule Explained')
  })

  it('shows nothing with no cost check, or where the page opens no dialog', () => {
    expect(chip(month([], []))).toBe('')
    expect(chip(month([openCheck], []), null)).toBe('')
  })

  it('lets the dialog step through open and decided checks alike', () => {
    expect(costChecksOf(month([openCheck], [decision])).map((k) => k.id)).toEqual(['k1', 'k0'])
  })
})

describe('an expense excluded from the grant on the month (#116)', () => {
  const row = (over: Partial<ExpenseDto>) =>
    ({
      id: 'x',
      allocationType: 'direct',
      documents: [],
      allocatedAmount: 100,
      ...over,
    }) as ExpenseDto

  it('asks for no proof', () => {
    expect(requiredPurposes(row({}))).toEqual(['invoice', 'payment'])
    expect(requiredPurposes(row({ excludedFromGrant: true }))).toEqual([])
  })

  it("leaves the budget line heading's count, total and proved, and says how many are excluded", () => {
    const rows = [
      row({ id: 'a', allocatedAmount: 100 }),
      row({ id: 'b', allocatedAmount: 412.6, excludedFromGrant: true }),
    ]
    const html = renderToString(
      <table>
        <tbody>
          <LineSections
            groups={[{ key: 'bl', label: 'Program Costs', rows, all: rows }]}
            columns={7}
            noun={['expense', 'expenses']}
            amountOf={(e) => e.allocatedAmount}
            provedOf={() => false}
            excludedOf={(e) => !!e.excludedFromGrant}
            render={() => null}
            rowKey={(e) => e.id}
          />
        </tbody>
      </table>
    )
    expect(html).toContain('1 expense · $100.00 · 0 of 1 proved · 1 excluded')
  })
})
