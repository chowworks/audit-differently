// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MonitorEngagementsModal,
  MonitorFields,
  monitorProblems,
  suggested,
} from './MonitorEngagements'
import { MonitoredList } from './MonitorPages'
import { People } from './WorkspacePage'

const apiMock = { post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() }
vi.mock('@/hooks/useApi', () => ({
  useApi: () => apiMock,
  useLoad: (path: string | null) =>
    path?.endsWith('/monitor-choices')
      ? { data: choices, error: null }
      : { data: null, error: null },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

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

  it("warns as a shared link does, in a monitor's own steps", () => {
    const html = renderToString(
      <MonitorFields
        choices={choices}
        email="grants@example.org"
        value={{ engagementIds: ['e1'], confirmed: false }}
        onChange={() => undefined}
        tried={false}
      />
    )
    expect(html).toContain('Before you share')
    expect(html).toContain('may be sensitive and personally identifiable')
    expect(html).toContain('Change engagements')
    expect(html).not.toContain('secure link')
    expect(html).not.toContain('one-time code')
  })

  it('sends confirmPersonal: true when inviting a monitor or saving their engagements', async () => {
    apiMock.post.mockReset().mockResolvedValue({})
    apiMock.put.mockReset().mockResolvedValue({})
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)

    // 1) Change engagements modal
    act(() =>
      root!.render(
        <MonitorEngagementsModal
          workspaceId="w1"
          member={{
            userId: 'u-mon',
            displayName: 'Gale',
            email: 'grants@example.org',
            role: 'monitor',
            pending: false,
            engagements: [{ id: 'e1', name: 'Summer Youth Employment' }],
          }}
          onClose={() => undefined}
          onSaved={async () => undefined}
        />
      )
    )
    const confirmTick = () =>
      [...host.querySelectorAll('label')]
        .find((l) => l.textContent?.includes('I confirm'))!
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!
    act(() => confirmTick().click())
    const form = host.querySelector('form')!
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(apiMock.put).toHaveBeenCalledWith('/workspaces/w1/members/u-mon/engagements', {
      engagementIds: ['e1'],
      confirmPersonal: true,
    })

    // 2) Invite modal for a monitor
    act(() =>
      root!.render(
        <People
          w={{ id: 'w1', name: 'Harbor Tech', canManage: true, members: [], tagTypes: [] }}
          onChange={async () => undefined}
        />
      )
    )
    const inviteBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Invite someone')
    )!
    act(() => inviteBtn.click())
    const emailInput = host.querySelector<HTMLInputElement>('input[type="email"]')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(emailInput, 'grants@example.org')
      emailInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const monitorRadio = host.querySelector<HTMLInputElement>(
      'input[type="radio"][value="monitor"]'
    )!
    act(() => monitorRadio.click())
    const addSuggested = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add Summer Youth Employment')
    )!
    act(() => addSuggested.click())
    act(() => confirmTick().click())
    const inviteForm = host.querySelector('form')!
    await act(async () => {
      inviteForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(apiMock.post).toHaveBeenCalledWith('/workspaces/w1/members', {
      email: 'grants@example.org',
      displayName: '',
      role: 'monitor',
      engagementIds: ['e1'],
      confirmPersonal: true,
    })
  })
})

describe("a monitor's home", () => {
  const show = (list: Parameters<typeof MonitoredList>[0]['list']) =>
    renderToString(
      <MemoryRouter>
        <MonitoredList list={list} />
      </MemoryRouter>
    )
  it("is the auditor's final reports list, with the columns a monitor has", () => {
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
    expect(html).toContain('aria-label="Search or filter the rows"')
    expect(html).toContain('>Reported by</th>')
    expect(html).toContain('>Last submitted</th>')
    expect(html).not.toContain('>Award</th>')
    expect(html).toContain('Harbor Tech')
    expect(html).toContain('State Workforce Agency')
    expect(html).toContain('October 2026')
    expect(html).toContain('1 month<')
    expect(html).toContain('What you see here')
  })
  it('says so when nothing is open to them', () => {
    expect(show([])).toContain('No engagement is open to you')
  })
  it('finds rows by the team that reports them', () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    act(() =>
      root!.render(
        <MemoryRouter>
          <MonitoredList
            list={[
              {
                id: 'e1',
                name: 'Summer Youth Employment',
                number: 'SYE-1',
                funder: 'State Workforce Agency',
                workspaceName: 'Harbor Tech',
                submittedMonths: 1,
                lastMonth: '2026-10',
              },
              {
                id: 'e2',
                name: 'Adult Skills',
                number: null,
                funder: 'State Workforce Agency',
                workspaceName: 'Riverside Training',
                submittedMonths: 0,
                lastMonth: null,
              },
            ]}
          />
        </MemoryRouter>
      )
    )
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Search or filter the rows"]'
    )!
    expect(input.placeholder).toContain('team')
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(input, 'Harbor Tech')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const rows = [...document.querySelectorAll('tbody tr')].map((r) => r.textContent)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('Summer Youth Employment')
  })
})
