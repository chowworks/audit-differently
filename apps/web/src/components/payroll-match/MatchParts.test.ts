import { describe, expect, it } from 'vitest'
import { SHEET_TOO_LARGE, SHEET_UNREADABLE } from '@ad/types'
import { failedWords } from './MatchParts'

describe('failedWords', () => {
  it('says why the reader refused a spreadsheet, and "no text found" for anything else', () => {
    expect(failedWords({ error: SHEET_TOO_LARGE })).toBe('too large to read')
    expect(failedWords({ error: SHEET_UNREADABLE })).toBe('could not be read')
    expect(failedWords({ error: 'This PDF could not be opened' })).toBe('no text found')
    expect(failedWords({ error: null })).toBe('no text found')
  })
})
