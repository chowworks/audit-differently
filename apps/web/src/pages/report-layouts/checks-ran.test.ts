import { describe, expect, it } from 'vitest'
import { ranWords } from './CostCheck'

/** The Cost Rule Check dialog's "Checked again …" line (#116): when the month's checks last ran, in words. */
describe('when the month was checked again', () => {
  // Local times, as the person's browser shows them.
  const now = new Date(2026, 11, 30, 16, 0)
  it('says today or yesterday with the time', () => {
    expect(ranWords(new Date(2026, 11, 30, 14, 17).toISOString(), now)).toBe('today at 2:17 PM')
    expect(ranWords(new Date(2026, 11, 29, 9, 5).toISOString(), now)).toBe('yesterday at 9:05 AM')
  })
  it('names the day before that, and the year only when it is another', () => {
    expect(ranWords(new Date(2026, 11, 3, 16, 40).toISOString(), now)).toBe('Dec 3 at 4:40 PM')
    expect(ranWords(new Date(2025, 11, 3, 16, 40).toISOString(), now)).toBe(
      'Dec 3, 2025 at 4:40 PM'
    )
  })
})
