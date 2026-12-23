import { describe, expect, it } from 'vitest'
import { RULE_SETS } from '@ad/types'
import { awardTermsSummary, ruleSetLabel, ruleSetShortLabel } from './RuleSetsField'

describe('RuleSetsField helpers', () => {
  it('formats shared rule set labels with their number', () => {
    expect(ruleSetLabel('federal-cost-principles')).toBe(
      '1. 2 CFR 200: federal cost principles, procurement and subawards'
    )
    expect(ruleSetLabel('unknown-id')).toBe('unknown-id')
  })

  it('gives every shared rule set a short label, and an unknown one its id', () => {
    expect(Object.fromEntries(RULE_SETS.map((s) => [s.id, ruleSetShortLabel(s.id)]))).toEqual({
      'federal-cost-principles': '2 CFR 200',
      'dol-additions': '2 CFR 2900',
      'wioa-admin': 'WIOA',
      'far-31': 'FAR Part 31',
      'federal-travel-add-ons': 'Federal travel',
      'delaware-law': 'Delaware law',
      'other-rfp-conditions': 'Delaware RFP',
    })
    expect(ruleSetShortLabel('unknown-id')).toBe('unknown-id')
  })

  it('summarizes Rule set 7 award terms cleanly in plain English', () => {
    expect(awardTermsSummary({})).toEqual([])
    expect(
      awardTermsSummary({
        adminCapPct: 10,
        foreignTravelAllowed: false,
        reportingForms: 'ETA-9130 quarterly',
        waivedApprovals: [{ ruleId: '2cfr-200-313', citation: 'Sec 14' }],
        dailyCaps: [
          {
            id: 'cap-1',
            label: 'Lodging',
            amount: 150,
            unit: 'per night',
            outcome: 'needs-approval',
          },
        ],
        customTerms: [
          {
            id: 'c1',
            citation: 'Sec 9',
            covers: 'Match',
            outcome: 'needs-proof',
            plain: 'Document 20% match.',
          },
        ],
      })
    ).toEqual([
      'Admin cap 10%',
      'Foreign travel not allowed',
      'Reports: ETA-9130 quarterly',
      '1 waived prior approval',
      'Lodging: $150.00 per night',
      '1 custom term',
    ])
  })
})
