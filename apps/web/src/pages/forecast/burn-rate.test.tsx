import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AwardFunds, ForecastData } from '@ad/types'
import { AwardForecast } from './AwardForecast'
import { WorkspaceBurnRate } from './WorkspaceBurnRate'

// What each page loads, by the address it asks for.
const loaded: { one?: ForecastData; funds?: AwardFunds[] } = {}
vi.mock('@/hooks/useApi', () => ({
  useApi: () => ({}),
  useLoad: (path: string | null) => ({
    data: !path ? null : path.startsWith('/workspaces') ? loaded.funds : loaded.one,
    error: null,
    status: 200,
    loading: false,
    reload: () => {},
    setData: () => {},
  }),
}))

const engagement = {
  id: 'e1',
  name: 'Summer Youth Employment',
  workspaceId: 'w1',
  workspaceName: 'Harbor Tech',
  periodStart: '2026-07-01T00:00:00.000Z',
  periodEnd: '2027-06-30T00:00:00.000Z',
}

function render(at: string, counted: string[], byMonth: number[]) {
  loaded.one = {
    engagement,
    counted,
    lines: [{ id: 'l1', name: 'Supplies', budget: 1000, byMonth }],
    transactions: [],
  } as unknown as ForecastData
  loaded.funds = [
    {
      engagementId: 'e1',
      name: engagement.name,
      number: null,
      periodStart: engagement.periodStart,
      periodEnd: engagement.periodEnd,
      budget: 1000,
      counted,
      spent: byMonth,
      lines: [],
    },
  ]
  return renderToString(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/engagements/:id/budget" element={<AwardForecast id="e1" month={null} />} />
        <Route path="/budgets" element={<WorkspaceBurnRate workspaceId="w1" />} />
      </Routes>
    </MemoryRouter>
  )
}

// An award with no spending once showed a blank page (#90).
describe('the burn rate with no spending', () => {
  for (const [at, words] of [
    ['/engagements/e1/budget', 'months closed'],
    ['/budgets', 'Burn rate by engagement'],
  ] as const) {
    it(`${at}: no month counted yet`, () => {
      expect(render(at, [], [])).toContain(words)
    })
    it(`${at}: counted months that spent nothing`, () => {
      expect(render(at, ['2026-07', '2026-08', '2026-09'], [0, 0, 0])).toContain(words)
    })
  }
})
