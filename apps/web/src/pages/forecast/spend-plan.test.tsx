import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import type { ReactNode } from 'react'
import type { ForecastData, ForecastLineData } from '@ad/types'
import { SpendPlanModal } from './SpendPlanModal'

vi.mock('@/hooks/useApi', () => ({ useApi: () => ({}) }))
// The dialog itself reads the page's focus: here only what it holds.
vi.mock('@/components/ui', async (real) => ({
  ...(await real<typeof import('@/components/ui')>()),
  Modal: ({ title, children }: { title: string; children: ReactNode }) => (
    <div>
      <h2>{title}</h2>
      {children}
    </div>
  ),
}))

// A made-up line: $12,000 over a year from July, July to October closed at $500 a month.
const line: ForecastLineData = {
  id: 'l1',
  name: 'Supplies',
  reportLine: 'program-costs',
  budget: 12000,
  byMonth: [500, 500, 500, 500],
}
const d = {
  engagement: {
    id: 'e1',
    name: 'Summer Youth Employment',
    workspaceId: 'w1',
    workspaceName: 'Harbor Tech',
    periodStart: '2026-07-01T00:00:00.000Z',
    periodEnd: '2027-06-30T00:00:00.000Z',
  },
  counted: ['2026-07', '2026-08', '2026-09', '2026-10'],
  lines: [line],
  transactions: [],
} as unknown as ForecastData
const render = (l: ForecastLineData) =>
  renderToString(<SpendPlanModal d={d} line={l} onClose={() => {}} onSaved={() => {}} />)

describe('the spend plan popup (#233)', () => {
  it('locks the closed months and lets each month to come be typed', () => {
    const html = render(line)
    expect(html).not.toContain('aria-label="Plan for July"')
    expect(html).not.toContain('aria-label="Plan for October"')
    expect(html).toContain('aria-label="Plan for November"')
    expect(html).toContain('aria-label="Plan for June"')
    expect(html).toContain('CLOSED MONTHS · LOCKED')
  })

  it('opens with no plan on today’s forecast: the months to come at the burn rate', () => {
    const html = render(line)
    // $2,000 spent, then 8 months at $500: $6,000 projected, $6,000 left unspent.
    expect(html).toContain('value="500"')
    expect(html).toContain('This plan leaves $6,000.00 unspent at Jun 30, 2027.')
    // The closed months start at an even spread ($1,000 a month): $2,000 under plan.
    expect(html).toContain('$2,000.00 under plan')
  })

  it('says when a saved plan runs over, and offers to remove it', () => {
    const months = Array.from(
      { length: 12 },
      (_, i) => `${i < 6 ? 2026 : 2027}-${String(((i + 6) % 12) + 1).padStart(2, '0')}`
    )
    const html = render({
      ...line,
      plan: {
        months,
        amounts: months.map((_, i) => (i < 4 ? 1000 : 1500)),
        scaled: false,
        savedAt: '2026-11-02T00:00:00.000Z',
        savedBy: 'book@example.org',
      },
    })
    // $2,000 spent plus 8 months at $1,500: $14,000, $2,000 more than approved.
    expect(html).toContain('This plan spends $2,000.00 more than approved by Jun 30, 2027.')
    expect(html).toContain('Remove plan')
  })
})
