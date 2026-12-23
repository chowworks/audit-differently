import {
  RULE_OUTCOMES,
  RULE_OUTCOME_DESCRIPTIONS,
  RULE_OUTCOME_LABELS,
  RULE_SETS,
  AWARD_TERM_LIMITS,
  awardTermsProblems,
  awardTermsSummary,
  cleanAwardTerms,
  effectiveRulesForEngagement,
  isRuleSetDue,
  logicalRuleId,
  priorApprovalRules,
  resolvePriorApprovalId,
  ruleSetVersionOn,
  type RuleOutcome,
  type RuleSet,
  type RuleSetVersion,
} from '@ad/types'

describe('RULE_SETS', () => {
  it('names the seven shared rule sets of #14, numbered 1 to 7', () => {
    expect(RULE_SETS.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(new Set(RULE_SETS.map((s) => s.id)).size).toBe(RULE_SETS.length)
  })

  it('keeps every rule id unique across all sets', () => {
    const ids = RULE_SETS.flatMap((s) => s.versions.flatMap((v) => v.rules.map((r) => r.id)))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('says which awards each set applies to', () => {
    for (const set of RULE_SETS) expect(set.awards.length).toBeGreaterThan(0)
  })

  it('has rules in every loaded set', () => {
    for (const set of RULE_SETS) {
      expect(set.loaded).toBe(true)
      expect(set.versions.length).toBeGreaterThan(0)
      for (const v of set.versions) expect(v.rules.length).toBeGreaterThan(0)
    }
  })

  it('gives every outcome tag a label and a plain-English meaning', () => {
    for (const outcome of RULE_OUTCOMES) {
      expect(RULE_OUTCOME_LABELS[outcome].trim().length).toBeGreaterThan(0)
      expect(RULE_OUTCOME_DESCRIPTIONS[outcome].trim().length).toBeGreaterThan(0)
    }
  })

  it('gives every rule a citation, a valid outcome, one plain sentence, and a link to its official text', () => {
    for (const set of RULE_SETS) {
      for (const v of set.versions) {
        for (const r of v.rules) {
          expect(r.citation).toMatch(
            /^((2|20|41|48) CFR |49 U\.S\.C\. |(21|29) Del\. C\. |Delaware Executive Order )/
          )
          expect(RULE_OUTCOMES).toContain(r.outcome)
          expect(r.plain).toMatch(/\.$/)
          expect(r.plain.split(/[.!?] /).filter(Boolean).length).toBe(1)
          expect(r.url).toMatch(
            /^https:\/\/(www\.ecfr\.gov\/current\/title-\d+\/section-|www\.gsa\.gov\/|uscode\.house\.gov\/|delcode\.delaware\.gov\/|governor\.delaware\.gov\/|(archives|archivesfiles)\.delaware\.gov\/)/
          )
        }
      }
    }
  })

  it('dates every loaded version: effective day and the day it was read', () => {
    for (const set of RULE_SETS) {
      for (const v of set.versions) {
        expect(v.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(v.reviewedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      }
    }
  })
})

describe('ruleSetVersionOn', () => {
  const v = (effectiveFrom: string, version: string): RuleSetVersion => ({
    version,
    effectiveFrom,
    reviewedOn: null,
    rules: [],
  })
  const set = (versions: RuleSetVersion[]): RuleSet => ({
    id: 'test',
    number: 0,
    name: 'test',
    summary: '',
    awards: '',
    loaded: true,
    updateDue: null,
    versions,
  })

  it('is null before the first version takes effect', () => {
    expect(ruleSetVersionOn(set([v('2026-01-01', 'a')]), '2025-12-31')).toBeNull()
  })

  it('uses the version in force on the charge’s date, not the latest one', () => {
    const s = set([v('2026-01-01', 'old'), v('2027-01-01', 'new')])
    expect(ruleSetVersionOn(s, '2026-06-15')?.version).toBe('old')
    expect(ruleSetVersionOn(s, '2027-01-01')?.version).toBe('new')
    expect(ruleSetVersionOn(s, '2026-12-31')?.version).toBe('old')
  })

  it('checks a mileage charge against the GSA rate in force on its date while keeping Fly America', () => {
    const travelAddOns = RULE_SETS.find((s) => s.id === 'federal-travel-add-ons')!
    const june = ruleSetVersionOn(travelAddOns, '2026-06-15')!
    const july = ruleSetVersionOn(travelAddOns, '2026-07-15')!
    expect(june.rules.find((r) => r.covers.startsWith('mileage'))?.limit?.amount).toBe(0.725)
    expect(july.rules.find((r) => r.covers.startsWith('mileage'))?.limit?.amount).toBe(0.76)
    expect(june.rules.some((r) => r.citation.startsWith('49 U.S.C. 40118'))).toBe(true)
    expect(july.rules.some((r) => r.citation.startsWith('49 U.S.C. 40118'))).toBe(true)
  })

  it('finds all seven loaded regulatory sets for 2025 and 2026 dates using their true effective dates', () => {
    for (const id of [
      'federal-cost-principles',
      'dol-additions',
      'wioa-admin',
      'far-31',
      'delaware-law',
      'other-rfp-conditions',
    ]) {
      const s = RULE_SETS.find((x) => x.id === id)!
      expect(ruleSetVersionOn(s, '2025-06-15')?.rules.length).toBeGreaterThan(0)
      expect(ruleSetVersionOn(s, '2026-06-15')?.rules.length).toBeGreaterThan(0)
    }
  })

  it('includes 2 CFR 200.317–200.332 procurement and subaward rules in set 1', () => {
    const s = RULE_SETS.find((x) => x.id === 'federal-cost-principles')!
    const v = ruleSetVersionOn(s, '2025-06-15')!
    for (const prefix of [
      '2 CFR 200.317',
      '2 CFR 200.318',
      '2 CFR 200.320',
      '2 CFR 200.331',
      '2 CFR 200.332',
    ])
      expect(v.rules.some((r) => r.citation.startsWith(prefix))).toBe(true)
  })

  it('adds Executive Order 22 to set 8 on 2026-05-07 while Executive Order 49 stays in effect', () => {
    const s = RULE_SETS.find((x) => x.id === 'other-rfp-conditions')!
    const earlier = ruleSetVersionOn(s, '2026-05-06')!
    const later = ruleSetVersionOn(s, '2026-05-07')!
    expect(earlier.rules.some((r) => r.citation === 'Delaware Executive Order 49')).toBe(true)
    expect(earlier.rules.some((r) => r.citation === 'Delaware Executive Order 22')).toBe(false)
    expect(later.rules.some((r) => r.citation === 'Delaware Executive Order 49')).toBe(true)
    expect(later.rules.some((r) => r.citation === 'Delaware Executive Order 22')).toBe(true)
    expect(later.rules.some((r) => r.citation === '29 Del. C. 6908(a)(6)')).toBe(true)
    expect(later.rules.some((r) => r.citation === '29 Del. C. 6960(a)-(c)')).toBe(true)
    expect(later.rules.some((r) => r.citation.startsWith('21 Del. C. 2118'))).toBe(true)
  })
})

describe('corrections read against the official text on 2026-12-21', () => {
  const rule = (setId: string, day: string, id: string) =>
    ruleSetVersionOn(
      RULE_SETS.find((s) => s.id === setId)!,
      day
    )?.rules.find((r) => r.id === id)

  it('treats airfare above the least expensive unrestricted class as not allowed, with the five 200.475(e)(1) exceptions', () => {
    const r = rule('federal-cost-principles', '2026-06-15', '200.475-airfare')!
    expect(r.outcome).toBe('not-allowed')
    for (const word of ['circuitous', 'unreasonable', 'prolonged', 'offset', 'medical'])
      expect(r.plain).toContain(word)
  })

  it('splits 200.324 into the analysis requirement and the percentage-of-cost ban', () => {
    expect(rule('federal-cost-principles', '2026-06-15', '200.324-price-analysis')?.outcome).toBe(
      'needs-proof'
    )
    expect(
      rule('federal-cost-principles', '2026-06-15', '200.324-cost-plus-percentage')?.outcome
    ).toBe('not-allowed')
  })

  it('keeps capital expenditures out of indirect costs (200.439(b)(7))', () => {
    expect(
      rule('federal-cost-principles', '2026-06-15', '200.439-equipment-indirect')?.outcome
    ).toBe('not-allowed')
  })

  it('cites 2 CFR 2900.1 with 2900.16 for budget-is-not-approval, and holds the 30-day request', () => {
    const r = rule('dol-additions', '2026-06-15', '2900.16-grant-officer-only')!
    expect(r.citation).toContain('2900.1,')
    expect(rule('dol-additions', '2026-06-15', '2900.10-thirty-days')?.plain).toContain('30 days')
  })

  it('has the WIOA addition-method override and treats subrecipient and contractor costs as program costs', () => {
    expect(rule('wioa-admin', '2026-06-15', '683.200-program-income-addition')?.plain).toContain(
      'addition method'
    )
    const subrecipients = rule('wioa-admin', '2026-06-15', '683.215-subrecipient-program-costs')!
    expect(subrecipients.citation).toBe('20 CFR 683.215(a), (c)(1), (c)(4)')
    // 683.215(c)(4) leaves out the subrecipients paragraph (a) names (#14 review).
    expect(subrecipients.plain).toContain('local grant subrecipients and local fiscal agents')
    expect(rule('wioa-admin', '2026-06-15', '678.738-infrastructure-cap')?.plain).toContain(
      'not reached'
    )
  })

  it('cites 41 CFR 301-10.301 for mileage and carries every GSA vehicle rate for the trip’s date', () => {
    const travel = RULE_SETS.find((s) => s.id === 'federal-travel-add-ons')!
    const rates = (day: string) =>
      Object.fromEntries(
        ruleSetVersionOn(travel, day)!
          .rules.filter((r) => r.covers.startsWith('mileage'))
          .map((r) => [r.covers, r.limit?.amount])
      )
    expect(rates('2026-03-01')).toEqual({
      'mileage (personal car, no government car available)': 0.725,
      'mileage (personal car, government car was available)': 0.205,
      'mileage (motorcycle)': 0.705,
      'mileage (personal airplane)': 1.78,
    })
    expect(rates('2026-08-01')).toEqual({
      'mileage (personal car, no government car available)': 0.76,
      'mileage (personal car, government car was available)': 0.235,
      'mileage (motorcycle)': 0.74,
      'mileage (personal airplane)': 1.935,
    })
    const all = ruleSetVersionOn(travel, '2026-03-01')!.rules
    expect(all.some((r) => r.citation === '41 CFR 301-10.303')).toBe(false)
    expect(all.some((r) => r.citation.startsWith('41 CFR 301-10.132'))).toBe(true)
  })

  it('writes the Delaware professional-services rules with their scope and the procurement-procedure rules as checks on the State', () => {
    const six = (id: string) => rule('delaware-law', '2026-06-15', id)!
    expect(six('de-6982-truth-in-negotiation').plain).toContain('must provide')
    expect(six('de-6982-truth-in-negotiation').plain).toContain('may require')
    expect(six('de-6982-truth-in-negotiation').outcome).toBe('needs-proof')
    expect(six('de-6989b-audit-records').plain).toContain('final payment under the subcontract')
    expect(six('de-6980-small-professional-services').outcome).toBe('allowed')
    for (const id of ['de-6926-multiple-source-goods', 'de-6986-multiple-source-professional'])
      expect(six(id).plain).toContain('not a limit on what a provider may charge')
  })

  it('states every 6960(a) condition, not only the dollar amounts', () => {
    const r = rule('other-rfp-conditions', '2026-06-15', 'de-6960-prevailing-wage-2026')!
    for (const part of ['state-appropriated', 'mechanics or laborers', '$500,000', '$45,000'])
      expect(r.plain).toContain(part)
    // "Every contract or aggregate of contracts relating to a public works project" (#14 review).
    expect(r.plain).toContain('all the contracts relating to the same project together')
  })

  it('says institutions of higher education add program income when the award is silent (2 CFR 200.307(b))', () => {
    const r = rule('federal-cost-principles', '2026-06-15', '200.307-program-income')!
    expect(r.plain).toContain(
      'institutions of higher education and nonprofit research institutions add it'
    )
  })
})

describe('ruleSetVersionOn', () => {
  it('takes a whole day only, so a month never picks the version before', () => {
    const travel = RULE_SETS.find((s) => s.id === 'federal-travel-add-ons')!
    expect(ruleSetVersionOn(travel, '2026-07')).toBeNull()
    expect(ruleSetVersionOn(travel, '2026-07-01T12:00:00Z')).toBe(
      ruleSetVersionOn(travel, '2026-07-01')
    )
  })
})

describe('isRuleSetDue', () => {
  it('marks a rule set due on or after its updateDue date, and never when updateDue is null', () => {
    const travelAddOns = RULE_SETS.find((s) => s.id === 'federal-travel-add-ons')!
    const costPrinciples = RULE_SETS.find((s) => s.id === 'federal-cost-principles')!
    expect(isRuleSetDue(costPrinciples, '2030-01-01')).toBe(false)
    expect(isRuleSetDue(travelAddOns, '2026-12-31')).toBe(false)
    expect(isRuleSetDue(travelAddOns, '2027-01-01')).toBe(true)
    expect(isRuleSetDue(travelAddOns, '2027-02-01')).toBe(true)
  })
})

describe('rule set 7 (award terms) winning over regulations', () => {
  it('lists prior-approval candidates from the shared sets and applies Set 7 overrides over them', () => {
    expect(priorApprovalRules().some((r) => r.id === '200.439-equipment-approval')).toBe(true)
    const clean = cleanAwardTerms({
      adminCapPct: 12,
      foreignTravelAllowed: false,
      waivedApprovals: [
        {
          ruleId: '200.439-equipment-approval',
          citation: 'Section D(3)',
          note: 'Prior approval for equipment is waived up to the approved budget.',
        },
      ],
      dailyCaps: [
        {
          id: 'consultant',
          label: 'Consultant fees',
          amount: 500,
          unit: 'USD per day',
          citation: 'Section D(2)',
          outcome: 'needs-approval',
        },
      ],
    })
    const out = effectiveRulesForEngagement(
      ['federal-cost-principles', 'wioa-admin'],
      clean,
      '2026-07-15'
    )
    const equipment = out.setRules.find((r) => r.rule.id === '200.439-equipment-approval')
    expect(equipment?.overriddenBy).toBe('Waived in Section D(3)')
    const admin = out.setRules.find((r) => r.rule.id === '683.205-admin-limit')
    expect(admin?.overriddenBy).toBe('Award administrative cost limit (12%)')
    expect(out.awardRules.map((r) => r.id)).toEqual([
      'award-admin-cap',
      'award-waiver-200.439-equipment-approval',
      'award-no-foreign-travel',
      'award-cap-consultant',
    ])
  })
})

describe('rules split so each carries one outcome (checked against the official text, 2026-12-21)', () => {
  const rules = (setId: string, day: string) =>
    ruleSetVersionOn(
      RULE_SETS.find((s) => s.id === setId)!,
      day
    )!.rules

  it('keeps open competition apart from the bar on specification writers (2 CFR 200.319(a) and (b))', () => {
    const r = rules('federal-cost-principles', '2026-07-15')
    expect(r.find((x) => x.id === '200.319-open-competition')!.outcome).toBe('needs-proof')
    expect(r.find((x) => x.id === '200.319-specification-writers')!.outcome).toBe('not-allowed')
  })

  it('keeps the Fly America exceptions (agency head approves) apart from the certification (41 CFR 301-10.141)', () => {
    for (const day of ['2025-12-20', '2026-03-01', '2026-08-01']) {
      const r = rules('federal-travel-add-ons', day)
      const exceptions = r.find((x) => x.id.startsWith('fly-america-ftr-'))!
      const cert = r.find((x) => x.id.startsWith('fly-america-cert-'))!
      expect(exceptions.outcome).toBe('needs-approval')
      expect(exceptions.plain).toContain('agency head')
      expect(cert.outcome).toBe('needs-proof')
      expect(cert.citation).toBe('41 CFR 301-10.141')
    }
  })
})

describe('Set 7 waiver picker and cap wording (checked 2026-12-21)', () => {
  it('offers cost approvals to waive, not the approval-process rules (2 CFR 2900.10, 2900.16; 20 CFR 683.200(b)(2))', () => {
    const ids = priorApprovalRules().map((r) => r.id)
    expect(ids).toContain('200.439-equipment-approval')
    expect(ids).not.toContain('2900.16-grant-officer-only')
    expect(ids).not.toContain('2900.10-thirty-days')
    expect(ids).not.toContain('683.200-governor-approval')
  })

  it('words each daily cap for its outcome and keeps half-cent amounts', () => {
    const cap = (outcome: RuleOutcome) =>
      effectiveRulesForEngagement(
        [],
        {
          dailyCaps: [
            {
              id: 'mileage',
              label: 'Mileage',
              amount: 0.7255,
              unit: 'USD per mile',
              outcome,
            },
          ],
        },
        '2026-07-15'
      ).awardRules[0]!
    expect(cap('not-allowed').plain).toContain('are not allowed')
    expect(cap('needs-approval').plain).toContain('require prior written approval')
    expect(cap('needs-proof').plain).toContain('require supporting records')
    expect(cap('needs-proof').plain).not.toContain('prior written approval')
    expect(cap('allowed').plain).toContain('are allowed up to')
    expect(cap('allowed').limit?.amount).toBe(0.7255)
  })

  it('shows the WIOA admin limit as a percentage, not as a blank', () => {
    const r = ruleSetVersionOn(
      RULE_SETS.find((s) => s.id === 'wioa-admin')!,
      '2026-07-15'
    )!.rules
    expect(r.find((x) => x.id === '683.205-admin-limit')!.limit).toEqual({
      amount: 10,
      // 20 CFR 683.205(a)(1): the State's 5% is of its allotments, not of the statewide reserve (#14 review).
      unit: '% of the local allocation (State level: 5% of the State’s allotments)',
    })
  })

  it('cites 49 U.S.C. 40118(c), the Defense Department domestic pet exception', () => {
    const r = ruleSetVersionOn(
      RULE_SETS.find((s) => s.id === 'federal-travel-add-ons')!,
      '2026-03-01'
    )!.rules
    const fly = r.find((x) => x.id === 'fly-america-2026-01')!
    expect(fly.citation).toBe('49 U.S.C. 40118(a), (b), (c), (d)')
    expect(fly.plain).toContain('cats or dogs')
  })
})

describe('Set 4 (48 CFR 31.205-46) travel rules', () => {
  it('holds the per diem limit and the lowest-airfare rule', () => {
    const v = ruleSetVersionOn(
      RULE_SETS.find((s) => s.id === 'far-31')!,
      '2026-07-15'
    )!
    const perDiem = v.rules.find((r) => r.id === '31.205-46-per-diem')!
    const airfare = v.rules.find((r) => r.id === '31.205-46-airfare')!
    expect(perDiem.citation).toBe('48 CFR 31.205-46(a)(2), (a)(6)')
    expect(perDiem.outcome).toBe('not-allowed')
    expect(perDiem.limit).toEqual({ amount: 100, unit: '% of the daily maximum per diem rate' })
    // The conditions for going above it are their own rules, each with its own outcome.
    expect(v.rules.find((r) => r.id === '31.205-46-actual-expense')!.outcome).toBe('needs-proof')
    expect(v.rules.find((r) => r.id === '31.205-46-actual-expense-repeat')!.outcome).toBe(
      'needs-approval'
    )
    expect(airfare.citation).toBe('48 CFR 31.205-46(b)')
    expect(airfare.outcome).toBe('not-allowed')
  })
})

describe('stable rule identity and zero caps (#14 review)', () => {
  it('keeps a $0 cap as an explicit restriction, and drops only a negative one', () => {
    const clean = cleanAwardTerms({
      dailyCaps: [
        {
          id: 'lodging',
          label: 'Lodging',
          amount: 0,
          unit: 'USD per night',
          outcome: 'not-allowed',
        },
        { id: 'meals', label: 'Meals', amount: -5, unit: 'USD per day', outcome: 'allowed' },
      ],
    })
    expect(clean.dailyCaps?.map((c) => c.id)).toEqual(['lodging'])
    expect(clean.dailyCaps?.[0]?.amount).toBe(0)
  })

  it('strips a version date from a rule id only', () => {
    expect(logicalRuleId('fly-america-ftr-2026-07')).toBe('fly-america-ftr')
    expect(logicalRuleId('pov-mileage-automobile-2026-01')).toBe('pov-mileage-automobile')
    expect(logicalRuleId('200.439-equipment-approval')).toBe('200.439-equipment-approval')
  })

  it('applies an award override saved against the latest version to the earlier version on its dates', () => {
    const r = effectiveRulesForEngagement(
      ['federal-travel-add-ons'],
      { waivedApprovals: [{ ruleId: 'fly-america-ftr-2026-07', citation: 'Clause 4' }] },
      '2026-03-15'
    )
    const exceptions = r.setRules.find((x) => x.rule.id === 'fly-america-ftr-2026-01')
    expect(exceptions?.overriddenBy).toBe('Waived in Clause 4')
  })

  it('strips a year-only version too, so the Delaware conditions keep one identity', () => {
    expect(logicalRuleId('de-6960-prevailing-wage-2021')).toBe('de-6960-prevailing-wage')
    expect(logicalRuleId('de-eo49-supplier-diversity-2026')).toBe('de-eo49-supplier-diversity')
    const r = effectiveRulesForEngagement(
      ['other-rfp-conditions'],
      {
        customTerms: [
          {
            id: 'wage',
            citation: 'Clause 8',
            covers: 'prevailing-wage',
            outcome: 'allowed',
            plain: 'The funder waives the prevailing wage clause.',
            overridesRuleId: 'de-6960-prevailing-wage-2026',
          },
        ],
      },
      '2026-03-15'
    )
    expect(
      r.setRules.find((x) => x.rule.id === 'de-6960-prevailing-wage-2021')?.overriddenBy
    ).toBeTruthy()
  })

  it('gives every rule within one version its own identity, so no override reaches the wrong rule', () => {
    for (const set of RULE_SETS)
      for (const v of set.versions) {
        const ids = v.rules.map((r) => logicalRuleId(r.id))
        expect(new Set(ids).size).toBe(ids.length)
      }
  })
})

describe('award terms a person entered (#14 review)', () => {
  it('names every problem cleanAwardTerms would drop, and none for a row with nothing typed', () => {
    const p = awardTermsProblems({
      adminCapPct: 150,
      dailyCaps: [
        { label: 'Lodging', amount: NaN, unit: 'per night' },
        { label: '', amount: 40 },
        { label: '', amount: null, unit: 'per day', outcome: 'needs-approval' },
        { label: 'Meals', amount: 0 },
      ],
      customTerms: [
        { citation: 'Sec. 9', covers: 'Match', plain: '' },
        { citation: '', covers: '', plain: '' },
      ],
    })
    expect(p).toEqual({
      adminCapPct: 'Enter a percentage from 0 to 100',
      waivers: [],
      caps: [
        { amount: 'Enter the most it may be ($0 or more)' },
        { label: 'Say what it caps' },
        {},
        {},
      ],
      custom: [{ plain: 'Write the rule in one plain sentence' }, {}],
      count: 4,
    })
    expect(awardTermsProblems({}).count).toBe(0)
  })

  it('refuses text longer than its field keeps instead of cutting it short on save', () => {
    const long = 'x'.repeat(AWARD_TERM_LIMITS.termPlain + 12)
    const p = awardTermsProblems({
      reportingForms: 'r'.repeat(AWARD_TERM_LIMITS.reportingForms + 1),
      waivedApprovals: [{ ruleId: 'a', note: 'n'.repeat(AWARD_TERM_LIMITS.waiverNote + 1) }],
      dailyCaps: [{ label: 'Lodging', amount: 150, citation: 'c'.repeat(121) }],
      customTerms: [{ plain: long, citation: 'Sec. 9' }],
    })
    expect(p.reportingForms).toBe('Keep it to 300 characters (this is 301)')
    expect(p.waivers).toEqual([{ note: 'Keep it to 300 characters (this is 301)' }])
    expect(p.caps).toEqual([{ citation: 'Keep it to 120 characters (this is 121)' }])
    expect(p.custom).toEqual([{ plain: 'Keep it to 400 characters (this is 412)' }])
    expect(p.count).toBe(4)
    // At the limit is fine.
    expect(awardTermsProblems({ customTerms: [{ plain: 'x'.repeat(400) }] }).count).toBe(0)
  })

  it('keeps an AI read’s long text whole for the person to see flagged, and a blank cap is no cap', () => {
    const long = 'x'.repeat(AWARD_TERM_LIMITS.termPlain + 5)
    expect(cleanAwardTerms({ customTerms: [{ plain: long }] }).customTerms?.[0].plain).toBe(long)
    expect(cleanAwardTerms({ adminCapPct: '  ' }).adminCapPct).toBeUndefined()
    expect(
      awardTermsProblems({ waivedApprovals: [{ ruleId: 'r'.repeat(121) }] }).waivers[0].ruleId
    ).toBe('Too long to keep as a waiver: untick it and add it as an award term')
  })

  it('never turns a blank cap amount into $0', () => {
    expect(
      cleanAwardTerms({ dailyCaps: [{ label: 'Lodging', amount: '' }] }).dailyCaps
    ).toBeUndefined()
    expect(
      cleanAwardTerms({ dailyCaps: [{ label: 'Lodging', amount: null }] }).dailyCaps
    ).toBeUndefined()
  })

  it('shows a mileage cap to the fourth decimal and money to the cent', () => {
    expect(
      awardTermsSummary({
        dailyCaps: [
          { id: 'm', label: 'Mileage', amount: 0.6725, unit: 'per mile', outcome: 'not-allowed' },
          { id: 'l', label: 'Lodging', amount: 150, unit: 'per night', outcome: 'needs-approval' },
        ],
      })
    ).toEqual(['Mileage: $0.6725 per mile', 'Lodging: $150.00 per night'])
  })
})

describe('matching a cited waiver', () => {
  it('finds the rule a citation covers whole, and reads a long run of digits without crawling', () => {
    expect(resolvePriorApprovalId('', '2 CFR § 200.439')).toBe('200.439-equipment-approval')
    expect(resolvePriorApprovalId('', '2 CFR 200.439(b)')).toBe('200.439-equipment-approval')
    expect(resolvePriorApprovalId('', '2 CFR 200.439(b)(1)-(3)')).toBe('200.439-equipment-approval')
    const started = Date.now()
    expect(resolvePriorApprovalId('0'.repeat(100_000), '0'.repeat(100_000))).toBeNull()
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('never widens a waiver of part of a rule to the whole rule (#14 review)', () => {
    // Special-purpose equipment alone: the rule also covers land, buildings and improvements.
    expect(resolvePriorApprovalId('', '2 CFR § 200.439(b)(2)')).toBeNull()
    expect(resolvePriorApprovalId('', '2 CFR 200.439(b)(1)-(2)')).toBeNull()
    // One section of a rule that cites a range of sections.
    expect(resolvePriorApprovalId('', '41 CFR 301-10.135')).toBeNull()
  })

  it('reads the CFR citation before the award’s own numbering, and compares the title', () => {
    expect(resolvePriorApprovalId('', 'Section 2.3; 2 CFR 200.439')).toBe(
      '200.439-equipment-approval'
    )
    expect(resolvePriorApprovalId('', '20 CFR 200.439')).toBeNull()
  })

  it('never reads a not-allowed rule’s id as a waiver of the approval rule beside it', () => {
    expect(resolvePriorApprovalId('200.439-equipment-indirect')).toBeNull()
  })
})
