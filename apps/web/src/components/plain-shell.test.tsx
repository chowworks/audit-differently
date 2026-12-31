// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MonitoredList } from '@/pages/MonitorPages'
import { PlainShell } from './Shell'

vi.mock('@/nav/Header', () => ({ Header: () => null, AccountButton: () => null }))
vi.mock('@/pages/SettingsSheet', () => ({ SettingsSheet: () => null }))
vi.mock('@/components/SiteFooter', () => ({ SiteFooter: () => null }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  document.body.innerHTML = ''
})

function At() {
  return <p id="at">{useLocation().pathname}</p>
}
function show(at: string, more?: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[at]}>
        <PlainShell home="/monitor" name="Engagements you monitor">
          <At />
          {more}
        </PlainShell>
      </MemoryRouter>
    )
  )
}
const at = () => document.getElementById('at')!.textContent
const button = () => document.querySelector<HTMLButtonElement>('[aria-label="Zoom out one level"]')
const esc = () =>
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })

describe('zooming out for a person who is only a monitor (#237)', () => {
  it('goes from an engagement back to their list, by Esc or the button, and no further', () => {
    show('/monitor/e1')
    esc()
    expect(at()).toBe('/monitor')
    expect(button()).toBeNull()
    esc()
    expect(at()).toBe('/monitor')
    act(() => root?.unmount())
    document.body.innerHTML = ''
    show('/monitor/e1')
    act(() => button()!.click())
    expect(at()).toBe('/monitor')
  })

  it('leaves Esc to a document open over the page', () => {
    show('/monitor/e1', <div role="dialog" />)
    esc()
    expect(at()).toBe('/monitor/e1')
  })

  it('opens an engagement by a click anywhere on its row', () => {
    const row = { id: 'e1', name: 'Summer Youth', number: null, funder: null }
    show(
      '/monitor',
      <MonitoredList
        list={[{ ...row, workspaceName: 'Harbor Tech', submittedMonths: 0, lastMonth: null }]}
      />
    )
    act(() => document.querySelector<HTMLTableCellElement>('tbody td:last-child')!.click())
    expect(at()).toBe('/monitor/e1')
  })

  it('has no Zoom out on Admin tools, which has no level above it here', () => {
    show('/admin/matching')
    expect(button()).toBeNull()
  })
})
