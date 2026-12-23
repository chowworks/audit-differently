import { describe, expect, it } from 'vitest'
import { RULE_SETS, logicalRuleId, priorApprovalRules } from '@ad/types'
import {
  awardTermsFieldNames,
  awardTermsSummary,
  overrideOptions,
  ruleSetLabel,
  ruleSetOptions,
  ruleSetShortLabel,
  waiverOptions,
} from './RuleSetsField'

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

  it('names the award terms fields still to fix as the form labels them', () => {
    expect(awardTermsFieldNames({})).toEqual([])
    expect(
      awardTermsFieldNames({
        adminCapPct: 120,
        reportingForms: 'x'.repeat(301),
        waivedApprovals: [{ ruleId: 'a', note: 'x'.repeat(301) }],
        dailyCaps: [
          { label: 'Lodging', amount: 150 },
          { label: 'Meals', amount: '' },
        ],
        customTerms: [{ citation: 'Sec 9', plain: '' }],
      })
    ).toEqual([
      'Administrative cost cap (%)',
      'Reporting forms & cadence',
      'waived approval 1’s Note',
      'dollar cap 2’s Max ($)',
      'award term 1’s Plain-English rule',
    ])
  })

  it('offers a saved rule set that is no longer offered, so it can be unticked', () => {
    const opts = ruleSetOptions(['federal-cost-principles', 'retired-set'])
    expect(opts.filter((o) => o.value === 'federal-cost-principles')).toHaveLength(1)
    expect(opts.at(-1)).toEqual({ value: 'retired-set', label: 'retired-set (no longer offered)' })
  })

  it('matches a waiver or override saved against another version of the same rule, keeping its id', () => {
    const rule = priorApprovalRules()[0]!
    const older = `${logicalRuleId(rule.id)}-2001-01`
    const waivers = waiverOptions([older])
    expect(waivers.find((o) => o.value === older)?.label).toBe(`${rule.citation} — ${rule.plain}`)
    expect(waivers.some((o) => o.value === rule.id)).toBe(false)
    expect(waivers.some((o) => o.label.includes('(not a shared rule)'))).toBe(false)
    expect(waiverOptions(['made-up']).at(-1)).toEqual({
      value: 'made-up',
      label: 'made-up (not a shared rule)',
    })

    const shared = [{ id: rule.id, citation: 'C', covers: 'Travel' }]
    expect(overrideOptions(shared, older)).toEqual([{ id: older, label: 'C — Travel' }])
    expect(overrideOptions(shared)).toEqual([{ id: rule.id, label: 'C — Travel' }])
    expect(overrideOptions([], older)[0]?.label).toMatch(/^Set not ticked: /)
  })
})
