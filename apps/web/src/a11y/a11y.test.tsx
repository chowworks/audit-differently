// @vitest-environment jsdom
/**
 * Accessibility checks that run with the other tests (#118): axe over the public pages and the shared parts every
 * screen is built from, and the dialog's keyboard rules. axe can't measure colour in this test browser; the colour
 * tokens are checked in contrast.test.ts.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import axe from 'axe-core'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Button, Field, Modal, Notice, SkipLink, Stepper, Tile } from '@/components/ui'
import { ChartTable } from '@/components/ChartTable'

vi.mock('@/auth/session', () => ({
  useSession: () => ({
    ready: true,
    signedIn: false,
    displayName: '',
    name: '',
    email: '',
    getToken: async () => null,
  }),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeAll(() => {
  // What the homepage's pictures ask the browser for, which this test browser doesn't have.
  window.matchMedia ??= ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  } as unknown as typeof IntersectionObserver
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

let root: Root | null = null
let host: HTMLElement | null = null
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  document.body.innerHTML = ''
})

function render(ui: React.ReactNode) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(<MemoryRouter>{ui}</MemoryRouter>))
  return host
}

/** axe's WCAG 2.1 A and AA rules (no colour here), with the page-level ones left out for a part shown alone. */
async function violations(context: axe.ElementContext, part = true) {
  const result = await axe.run(context, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    // The footer's status badge is another site's page.
    iframes: false,
    rules: part ? { region: { enabled: false } } : {},
  })
  return result.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`
  )
}

describe('the shared parts every screen is built from', () => {
  it('have names, labels and roles', async () => {
    const el = render(
      <main>
        <SkipLink />
        <Field label="Approved amount" required hint="As the contract states it">
          <input className="ad-input" />
        </Field>
        <Field label="Funder" error="Enter the funder's name">
          <input className="ad-input" />
        </Field>
        <Button kind="navy">Save</Button>
        <Notice tone="ok">Saved.</Notice>
        <Tile label="Spent" value="$1,200.00" progress={40} to="/somewhere" />
        <Stepper steps={['Upload', 'Review', 'Save']} current="Review" />
        <ChartTable caption="Spending" head={['Month', 'Spent']} rows={[['July 2026', '$10.00']]} />
      </main>
    )
    act(() => (el.querySelector('.ad-chart-table button') as HTMLButtonElement).click())
    expect(el.querySelector('table caption')?.textContent).toBe('Spending')
    expect(await violations(el)).toEqual([])
  })
})

describe('a dialog', () => {
  function Opener() {
    const [open, setOpen] = useState(false)
    return (
      <main>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && (
          <Modal title="Add a budget line" onClose={() => setOpen(false)}>
            <Field label="Name">
              <input className="ad-input" />
            </Field>
            <Button kind="navy">Save</Button>
          </Modal>
        )}
      </main>
    )
  }

  it('takes the focus, keeps Tab inside, and gives the focus back when it closes', async () => {
    const el = render(<Opener />)
    const opener = el.querySelector('button')!
    opener.focus()
    act(() => opener.click())
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy()
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Add a budget line'
    )
    expect(document.activeElement).toBe(dialog)
    expect(await violations(el)).toEqual([])

    // jsdom lays nothing out, so every control counts as shown.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {},
    ] as unknown as DOMRectList)
    const save = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Save')!
    save.focus()
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(el.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
    vi.restoreAllMocks()
  })
})

describe('the public pages', () => {
  it('the homepage', async () => {
    const { HomePage } = await import('@/home/HomePage')
    const el = render(<HomePage />)
    expect(await violations(el, false)).toEqual([])
  })

  for (const page of ['docs/terms/index.html', 'docs/release-notes/index.html']) {
    it(page, async () => {
      const html = readFileSync(resolve(__dirname, '../../../../', page), 'utf8')
      document.documentElement.innerHTML = new DOMParser().parseFromString(
        html,
        'text/html'
      ).documentElement.innerHTML
      document.documentElement.lang = /<html[^>]*lang="([^"]+)"/.exec(html)?.[1] ?? ''
      expect(await violations(document, false)).toEqual([])
    })
  }
})
