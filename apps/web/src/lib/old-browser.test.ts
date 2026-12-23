import { describe, expect, it } from 'vitest'
// The check the page runs before the app (public/old-browser.js), read as text and run here with the
// browser's globals swapped for stand-ins, so both a current and a too-old browser can be tried.
import script from '../../public/old-browser.js?raw'

type Root = { innerHTML: string; attrs: Record<string, string> }

function run(missing: Array<'at' | 'findLast' | 'hasOwn' | 'structuredClone'>): Root {
  const root: Root & { setAttribute: (k: string, v: string) => void } = {
    innerHTML: '',
    attrs: {},
    setAttribute(k, v) {
      root.attrs[k] = v
    },
  }
  const document = { getElementById: (id: string) => (id === 'root' ? root : null) }
  const proto = {
    at: missing.includes('at') ? undefined : () => undefined,
    findLast: missing.includes('findLast') ? undefined : () => undefined,
  }
  const FakeArray = { prototype: proto }
  const FakeObject = { hasOwn: missing.includes('hasOwn') ? undefined : () => false }
  const clone = missing.includes('structuredClone') ? undefined : (v: unknown) => v
  new Function('document', 'Array', 'Object', 'structuredClone', script)(
    document,
    FakeArray,
    FakeObject,
    clone
  )
  return root
}

describe('the too-old browser message', () => {
  it('leaves the page alone on a current browser', () => {
    const root = run([])
    expect(root.innerHTML).toBe('')
    expect(root.attrs).not.toHaveProperty('data-too-old')
  })

  it.each(['at', 'findLast', 'hasOwn', 'structuredClone'] as const)(
    'asks to update when %s is missing',
    (feature) => {
      const root = run([feature])
      // The mark main.tsx reads so it doesn't start the app over the message.
      expect(root.attrs).toHaveProperty('data-too-old')
      const html = root.innerHTML
      expect(html).toContain('Please update your browser')
      expect(html).toContain('Safari, Chrome, Edge or Firefox')
    }
  )

  it('is written in old JavaScript so an old browser can run it', () => {
    const code = script.replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/\b(const|let|class|async|await)\b|=>|`/)
  })
})
