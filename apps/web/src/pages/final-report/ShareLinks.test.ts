import { describe, expect, it } from 'vitest'
import type { SharedLinkDto } from '@ad/types'
import { emailIn, linkWhat } from './ShareLinks'

const funder = (months: string[]) => linkWhat({ kind: 'funder', months } as SharedLinkDto)

describe('a funder link in the Shared links table', () => {
  it('names one month, and a run of months by its ends', () => {
    expect(funder(['2026-07'])).toBe('1 monthly report, Jul 2026')
    expect(funder(['2026-11', '2026-12', '2027-01'])).toBe(
      '3 monthly reports, Nov 2026 to Jan 2027'
    )
  })
  it('names each month when one between is left out', () => {
    expect(funder(['2026-01', '2026-03', '2026-12'])).toBe(
      '3 monthly reports, Jan 2026, Mar 2026, Dec 2026'
    )
  })
})

describe("the award's funder contact", () => {
  it('gives the address without the full stop after it', () => {
    expect(emailIn('Contact Pat at pat.rivera@example.org.')).toBe('pat.rivera@example.org')
    expect(emailIn('Pat Rivera <pat@mail.example.org>')).toBe('pat@mail.example.org')
  })
  it('gives nothing when there is no address', () => {
    expect(emailIn('Pat Rivera, 555-0100')).toBeUndefined()
    expect(emailIn(null)).toBeUndefined()
  })
})
