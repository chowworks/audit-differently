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
  document.head.innerHTML = ''
  document.documentElement.lang = ''
  vi.restoreAllMocks()
})

function render(ui: React.ReactNode) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(<MemoryRouter>{ui}</MemoryRouter>))
  return host
}

/**
 * axe's WCAG 2.1 A and AA rules (no colour here). A whole page also gets its best-practice rules, which hold the
 * landmarks and headings (one main, one banner, everything inside a landmark); a part shown alone doesn't.
 */
async function violations(context: axe.ElementContext, part = true) {
  const result = await axe.run(context, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', ...(part ? [] : ['best-practice'])],
    // The footer's status badge is another site's page.
    iframes: false,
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
          <input className="aud-input" />
        </Field>
        <Field label="Funder" error="Enter the funder's name">
          <input className="aud-input" />
        </Field>
        <Button kind="navy">Save</Button>
        <Notice tone="ok">Saved.</Notice>
        <Tile label="Spent" value="$1,200.00" progress={40} to="/somewhere" />
        <Stepper steps={['Upload', 'Review', 'Save']} current="Review" />
        <ChartTable caption="Spending" head={['Month', 'Spent']} rows={[['July 2026', '$10.00']]} />
      </main>
    )
    expect(el.querySelector('table caption')?.textContent).toBe('Spending')
    expect(await violations(el)).toEqual([])
  })
})

describe('a dialog', () => {
  function Opener({ autoFocus = false }: { autoFocus?: boolean }) {
    const [open, setOpen] = useState(false)
    return (
      <main>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && (
          <Modal title="Add a budget line" onClose={() => setOpen(false)}>
            <Field label="Name">
              <input className="aud-input" autoFocus={autoFocus} />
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
  })

  it('gives the focus back when a field inside took it, and takes it back in when it was lost', () => {
    const el = render(<Opener autoFocus />)
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {},
    ] as unknown as DOMRectList)
    const opener = el.querySelector('button')!
    opener.focus()
    act(() => opener.click())
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!
    expect(document.activeElement?.tagName).toBe('INPUT')

    // The focus dropped to the page (a button that removed its own row): Tab brings it back inside.
    ;(document.activeElement as HTMLElement).blur()
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    expect(dialog.contains(document.activeElement)).toBe(true)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(document.activeElement).toBe(opener)
  })
  it('brings back focus that landed on the page behind (past a page frame)', () => {
    const el = render(<Opener autoFocus />)
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {},
    ] as unknown as DOMRectList)
    const opener = el.querySelector('button')!
    opener.focus()
    act(() => opener.click())
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!
    act(() => opener.focus())
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('skips the fields a disabled fieldset holds', () => {
    const el = render(
      <main>
        <Modal title="Saving" onClose={() => undefined}>
          <Button kind="navy">Save</Button>
          <fieldset disabled>
            <Field label="Amount">
              <input className="aud-input" />
            </Field>
          </fieldset>
        </Modal>
      </main>
    )
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {},
    ] as unknown as DOMRectList)
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!
    const save = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Save')!
    save.focus()
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close')
  })
})

describe('the public pages', () => {
  it('the homepage', async () => {
    const { HomePage } = await import('@/home/HomePage')
    const el = render(<HomePage />)
    expect(el.querySelector('h1')).not.toBeNull()
    expect(await violations(el, false)).toEqual([])
    // The video, once Play is pressed, carries its captions.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    act(() => el.querySelector<HTMLButtonElement>('.adh-cover')!.click())
    expect(el.querySelector('video track[kind="captions"]')).not.toBeNull()
  })

  // Their markup only: a page's own script (the release notes' chips and picture viewer) doesn't run here.
  for (const page of [
    'docs/terms/index.html',
    'docs/privacy/index.html',
    'docs/release-notes/index.html',
  ]) {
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
