import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { SharedFunderReport, SharedReport } from '@ad/types'
import { FunderReport } from './FunderReport'

// Three even months of $50 on $1,000 over a year: behind an even pace, and set to leave $400.
const burn = {
  engagement: {
    id: 'e1',
    name: 'Summer Youth Employment',
    periodStart: '2026-07-01T00:00:00.000Z',
    periodEnd: '2027-06-30T00:00:00.000Z',
  },
  counted: ['2026-07', '2026-08', '2026-09'],
  lines: [{ id: 'l1', name: 'Supplies', budget: 1000, byMonth: [50, 50, 50] }],
  transactions: [],
} as unknown as SharedFunderReport['burn']

const report = {
  workspaceName: 'Harbor Tech',
  engagement: { name: 'Summer Youth Employment', funder: null, number: null },
  expiresAt: '2027-01-05T00:00:00.000Z',
  items: [],
  lineLabels: [],
} as unknown as SharedReport

describe("the burn down on a funder link's page", () => {
  const page = renderToString(
    <MemoryRouter>
      <FunderReport
        base="/shared/t"
        download={async () => undefined}
        r={report}
        funder={{ months: [], burn }}
        failed={null}
        onError={() => undefined}
        onRetry={() => undefined}
      />
    </MemoryRouter>
  )

  it('shows spent against budget and the forecast', () => {
    expect(page).toContain('Spending against the budget')
    expect(page).toContain('$150.00')
    expect(page).toContain('Projected to')
    expect(page).toContain('left at end')
  })

  it('gives the bars as a table, and each bar a name', () => {
    expect(page).toContain('Show as a table')
    const table = page.slice(page.indexOf('<table'), page.indexOf('</table>'))
    const text = table.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    const figures = '$1,000.00 $150.00 $850.00 $50.00 a month $600.00 $400.00 —'
    expect(text).toContain(`Supplies ${figures}`)
    expect(text).toContain(`Total ${figures}`)
    expect(page).toContain('aria-label="Supplies: $150.00 spent of $1,000.00 (15%)"')
  })

  // The team may plan uneven spending; until a line has a spend plan (#233), an even pace could mislead a funder.
  it('holds no line against an even pace', () => {
    expect(page).not.toMatch(/\bpace\b/i)
    expect(page).not.toMatch(/underspend/i)
  })
})

describe("how a funder's page says who may read it", () => {
  const page = (r: SharedReport) =>
    renderToString(
      <MemoryRouter>
        <FunderReport
          base="/monitor/engagements/e1"
          download={async () => undefined}
          r={r}
          funder={{ months: [], burn: null }}
          failed={null}
          onError={() => undefined}
          onRetry={() => undefined}
        />
      </MemoryRouter>
    )
  it('names the link and its end on a link, and neither on a monitor’s page', () => {
    expect(page(report)).toContain('The link works until')
    expect(page(report)).toMatch(/on this link/)
    const monitors = page({ ...report, expiresAt: null })
    expect(monitors).not.toMatch(/\blink\b/i)
    expect(monitors).toContain('is logged for')
  })
})
