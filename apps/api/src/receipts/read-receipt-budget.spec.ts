import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const mockCreate = jest.fn()
jest.mock('@anthropic-ai/sdk', () => {
  const actual = jest.requireActual('@anthropic-ai/sdk')
  class Mocked extends actual.default {
    constructor(options: object) {
      super(options)
      ;(this as unknown as { messages: unknown }).messages = { create: mockCreate }
    }
  }
  return { ...actual, __esModule: true, default: Mocked }
})

import { aiReadPayrollFile } from '../payroll/ai-read-payroll'
import { aiGuessColumns } from '../imports/ai-guess'
import { readReceipt } from './read-receipt'

const KEY = { ANTHROPIC_API_KEY: 'k', PAYROLL_AI_ZDR: 'on' } as NodeJS.ProcessEnv
const usedUp = async () => false
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe("once the day's AI budget is used up (#254)", () => {
  it('a receipt, an import and a payroll file go on without AI, and nothing is sent', async () => {
    expect(
      await readReceipt(
        { buffer: PNG, contentType: 'image/png', sensitivity: 'financial' },
        usedUp,
        KEY
      )
    ).toEqual({ amount: null, date: null, vendor: null, readBy: null })
    expect(await aiGuessColumns(['Date', 'Name'], usedUp, KEY)).toBeNull()
    expect(
      await aiReadPayrollFile(
        { kind: 'paystub', bytes: PNG, contentType: 'application/pdf', lines: [] },
        [],
        usedUp,
        KEY
      )
    ).toBeNull()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('every place that makes an AI client asks the budget first', () => {
    const src = join(__dirname, '..')
    const callers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .map((f) => ({ f, code: readFileSync(join(src, f), 'utf8') }))
      .filter(({ code }) => code.includes('new Anthropic('))
    expect(callers.length).toBeGreaterThan(0)
    for (const { f, code } of callers) {
      const asks = code.indexOf('await gate()')
      expect([f, code.split('new Anthropic(').length - 1]).toEqual([f, 1])
      expect([f, asks > -1 && asks < code.indexOf('new Anthropic(')]).toEqual([f, true])
    }
  })
})
