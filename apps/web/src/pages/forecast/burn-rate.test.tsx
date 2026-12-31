import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { AwardFunds, ForecastData } from '@ad/types'
import { AwardForecast } from './AwardForecast'
import { WorkspaceBurnRate } from './WorkspaceBurnRate'
import { AllMonthsTracking } from '@/pages/WorkspacePayrollSummary'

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
      closed: false,
    },
  ]
  return renderToString(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/engagements/:id/budget" element={<AwardForecast id="e1" month={null} />} />
        <Route
          path="/budgets"
          element={<WorkspaceBurnRate funds={{ data: loaded.funds!, error: null }} />}
        />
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

describe('a closed engagement', () => {
  it('is in the tracking over all months, and has no burn rate', () => {
    const funds = {
      data: [
        {
          engagementId: 'e2',
          name: 'Winter Coding Camp',
          number: null,
          closed: true,
          periodStart: engagement.periodStart,
          periodEnd: engagement.periodEnd,
          budget: 1000,
          counted: ['2026-07'],
          spent: [250],
          lines: [{ id: 'l1', name: 'Supplies', budget: 1000, spent: 250 }],
        },
      ],
      error: null,
    }
    const of = (page: ReactNode) => renderToString(<MemoryRouter>{page}</MemoryRouter>)
    expect(of(<WorkspaceBurnRate funds={funds} />)).not.toContain('Winter Coding Camp')
    const tracking = of(<AllMonthsTracking funds={funds} pick={null} colors={new Map()} />)
    expect(tracking).toContain('Winter Coding Camp')
    expect(tracking).toContain('$750.00')
  })
})
