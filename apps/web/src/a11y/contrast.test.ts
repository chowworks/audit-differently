/**
 * The colour tokens' text contrast (#118, WCAG 2.1 1.4.3: 4.5 to 1 for text). Each pair is a text colour the app
 * writes on a background it writes it on; a change to a token that drops a pair below the line fails here.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8')
const root = /:root\s*{([^}]*)}/.exec(css)![1]
const token = (name: string) => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(root)
  if (!m) throw new Error(`--${name} is not a #rrggbb token in :root`)
  return m[1]
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** [text, background]: the pairs the screens use. */
const PAIRS: [string, string][] = [
  ['ink', 'paper'],
  ['ink', 'surface'],
  ['ink', 'surface-alt'],
  ['muted', 'paper'],
  ['muted', 'surface'],
  ['muted', 'surface-alt'],
  ['muted', 'tint'],
  ['accent', 'surface'],
  ['accent', 'paper'],
  ['brand-text', 'surface'],
  ['on-dark', 'primary'],
  ['on-dark', 'primary-hover'],
  ['header-ink', 'header-bg'],
  ['brand', 'header-bg'],
  ['ok', 'ok-tint'],
  ['warn', 'warn-tint'],
  ['yellow-ink', 'yellow'],
  ['yellow-ink', 'yellow-tint'],
  ['alert', 'surface'],
  ['danger', 'danger-tint'],
  ['danger', 'surface'],
  ['modified', 'surface'],
]

describe('text contrast of the colour tokens', () => {
  it.each(PAIRS)('%s on %s is at least 4.5 to 1', (text, bg) => {
    expect(contrast(token(text), token(bg))).toBeGreaterThanOrEqual(4.5)
  })
})
