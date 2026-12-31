import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { MonitorFields, monitorProblems, suggested } from './MonitorEngagements'
import { MonitoredTable } from './MonitorPages'

const choices = [
  { id: 'e1', name: 'Summer Youth Employment', contactEmails: ['grants@example.org'] },
  { id: 'e2', name: 'Winter Coats', contactEmails: [] },
]

describe("inviting a funder's monitor (#237)", () => {
  it('suggests the awards their email is the contact on, until chosen', () => {
    expect(suggested(choices, ' Grants@Example.org ', []).map((c) => c.id)).toEqual(['e1'])
    expect(suggested(choices, 'grants@example.org', ['e1'])).toEqual([])
    expect(suggested(choices, '', [])).toEqual([])
  })

  it('needs an engagement and the owner’s confirmation', () => {
    expect(monitorProblems({ engagementIds: [], confirmed: false })).toEqual({
      engagements: 'Choose at least one engagement',
      confirmed: 'Tick this to go on',
    })
    expect(monitorProblems({ engagementIds: ['e1'], confirmed: true })).toEqual({
      engagements: null,
      confirmed: null,
    })
  })

  it('offers a suggestion without choosing it, and says personal documents are included', () => {
    const html = renderToString(
      <MonitorFields
        choices={choices}
        email="grants@example.org"
        value={{ engagementIds: [], confirmed: false }}
        onChange={() => undefined}
        tried={false}
      />
    )
    expect(html).toContain('Add Summer Youth Employment')
    expect(html).not.toContain('Add Winter Coats')
    expect(html).toContain('Some are personal')
    expect(html).not.toContain('checked=""')
  })
})

describe("a monitor's home", () => {
  const show = (list: Parameters<typeof MonitoredTable>[0]['list']) =>
    renderToString(
      <MemoryRouter>
        <MonitoredTable list={list} />
      </MemoryRouter>
    )
  it('lists each engagement with its workspace and opens its own page', () => {
    const html = show([
      {
        id: 'e1',
        name: 'Summer Youth Employment',
        number: 'SYE-1',
        funder: 'State Workforce Agency',
        workspaceName: 'Harbor Tech',
        submittedMonths: 1,
        lastMonth: '2026-10',
      },
    ])
    expect(html).toContain('href="/monitor/e1"')
    expect(html).toContain('Harbor Tech')
    expect(html).toContain('1 month<')
    expect(html).toContain('Latest: October 2026')
  })
  it('says so when nothing is open to them', () => {
    expect(show([])).toContain('No engagement is open to you')
  })
})
