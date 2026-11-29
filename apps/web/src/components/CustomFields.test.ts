import { describe, expect, it } from 'vitest'
import type { CustomField } from '@ad/types'
import { customValueProblem, missingFieldNames } from './CustomFields'

const base = { kinds: ['grant' as const], required: false, options: [] }
const note: CustomField = { ...base, key: 't', label: 'Note', type: 'text' }
const seats: CustomField = { ...base, key: 'n', label: 'Seats', type: 'number', required: true }

describe('customValueProblem', () => {
  it('says what the server would refuse, before Next or Save', () => {
    expect(customValueProblem(note, 'x'.repeat(501))).toMatch(/under 500 characters/)
    expect(customValueProblem(seats, '1e12')).toMatch(/must be a number/)
    expect(customValueProblem(seats, 'twelve')).toMatch(/must be a number/)
    expect(customValueProblem(seats, '1.05')).toBeNull()
    expect(customValueProblem(seats, undefined)).toBeNull()
  })

  it('names a refused value among the fields still to fix', () => {
    expect(missingFieldNames([note, seats], 'grant', { t: 'x'.repeat(501), n: '3' })).toEqual([
      'Note',
    ])
    expect(missingFieldNames([note, seats], 'grant', {})).toEqual(['Seats'])
  })
})
