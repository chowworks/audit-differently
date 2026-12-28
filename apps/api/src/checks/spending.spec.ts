import {
  KIND_COVERS,
  RULE_SETS,
  SPENDING_KINDS,
  SPENDING_KIND_LABELS,
  costLabel,
  costRulesFor,
  effectiveRulesForEngagement,
  kindFromName,
  labelOutcome,
} from '@ad/types'
import { answeredBy } from './checks.service'

/** #116: the kind of spending, read from a QuickBooks name, and the cost rules an expense of that kind meets. */
describe('kindFromName', () => {
  it.each([
    ['6510 Consultants', 'consultants'],
    ['6200 Professional Services', 'consultants'],
    ['6420 Travel:Airfare', 'travel'],
    ['6430 Mileage', 'mileage'],
    ['6400 Travel:Mileage', 'mileage'],
    ['Conference registration fees', 'conferences'],
    ['1500 Equipment:Lab', 'equipment'],
    ['6100 Office Supplies', 'supplies'],
    ['Participant Support:Stipends', 'participant-support'],
    ['Catering', 'food-entertainment'],
    ['General liability insurance', 'insurance'],
    ['Indirect costs', 'admin'],
  ])('reads %s as %s', (name, kind) => {
    expect(kindFromName(name)).toBe(kind)
  })

  it.each(['6990 Miscellaneous', '7100 Bookkeeping', 'Rent', '', null, undefined])(
    'asks rather than guesses for %p',
    (name) => {
      expect(kindFromName(name)).toBeNull()
    }
  )

  it('asks when a name says two kinds', () => {
    expect(kindFromName('Travel and equipment')).toBeNull()
  })

  it("reads a name's own part before its parents", () => {
    // The parent says supplies; the account itself says equipment.
    expect(kindFromName('Supplies:Equipment')).toBe('equipment')
    // The own part says nothing, so the whole name is read.
    expect(kindFromName('Travel:Other')).toBe('travel')
  })
})

describe('the kinds', () => {
  it('has a label for every kind and a rule list for every kind', () => {
    for (const k of SPENDING_KINDS) {
      expect(SPENDING_KIND_LABELS[k]).toBeTruthy()
      expect(KIND_COVERS[k]).toBeDefined()
    }
  })

  it("maps every rule's covers word it names to a rule that exists", () => {
    const covers = new Set(
      RULE_SETS.flatMap((s) =>
        s.versions.flatMap((v) => v.rules.map((r) => r.covers.toLowerCase()))
      )
    )
    for (const k of SPENDING_KINDS)
      for (const w of KIND_COVERS[k])
        expect([...covers].some((c) => c === w || c.startsWith(`${w} (`))).toBe(true)
  })
})

describe('costRulesFor', () => {
  const day = '2026-09-15'
  const rules = (terms: Parameters<typeof effectiveRulesForEngagement>[1] = null) =>
    effectiveRulesForEngagement(
      ['federal-cost-principles', 'federal-travel-add-ons', 'wioa-admin'],
      terms,
      day
    )

  it('gives a travel expense one list of every travel rule, strictest first', () => {
    const r = costRulesFor('travel', rules())
    expect(r.rules.length).toBeGreaterThan(1)
    expect(r.raises).toBe(true)
    // Listed strictest first, a shared "not allowed" case included, but that case never labels the check.
    expect(r.rules[0].outcome).toBe('not-allowed')
    expect(r.strictest).not.toBe('not-allowed')
  })

  it('labels a check by what its rules count as: a shared "not allowed" is a case to confirm', () => {
    const shared = { outcome: 'not-allowed' as const, from: '2 CFR 200' }
    const award = { outcome: 'not-allowed' as const, from: 'award' }
    expect(labelOutcome(shared)).toBe('needs-proof')
    expect(labelOutcome(award)).toBe('not-allowed')
    expect(costLabel([shared])).toBe('needs-proof')
    expect(costLabel([shared, { outcome: 'needs-approval', from: '2 CFR 200' }])).toBe(
      'needs-approval'
    )
    // The award's own term stated it for this kind: that one stays the verdict.
    expect(costLabel([shared, award])).toBe('not-allowed')
    expect(costLabel([{ outcome: 'allowed', from: '2 CFR 200' }])).toBeNull()
  })

  it("counts the award's limits and its ban on travel abroad as cases to confirm", () => {
    // Only the amount over a cap is not allowed, and the app can't see which trip went abroad.
    const cap = {
      id: 'award-admin-cap',
      outcome: 'not-allowed' as const,
      from: 'award',
      limit: { amount: 8, unit: '% of award' },
    }
    const abroad = { id: 'award-no-foreign-travel', outcome: 'not-allowed' as const, from: 'award' }
    expect(labelOutcome(cap)).toBe('needs-proof')
    expect(labelOutcome(abroad)).toBe('needs-proof')
    expect(costLabel([cap, abroad])).toBe('needs-proof')
    // A custom term that bans the kind outright stays the verdict.
    const banned = { id: 'award-term-t1', outcome: 'not-allowed' as const, from: 'award' }
    expect(costLabel([cap, banned])).toBe('not-allowed')
  })

  it('labels an award with an admin cap and no travel abroad: admin and travel need more proof', () => {
    const rules = effectiveRulesForEngagement(
      [],
      { adminCapPct: 8, foreignTravelAllowed: false },
      '2026-09-15'
    )
    expect(costRulesFor('admin', rules).strictest).toBe('needs-proof')
    expect(costRulesFor('travel', rules).strictest).toBe('needs-proof')
  })

  it('raises nothing for a kind no rule covers', () => {
    for (const k of ['supplies', 'other'] as const) {
      const r = costRulesFor(k, rules())
      expect(r.rules).toEqual([])
      expect(r.raises).toBe(false)
      expect(r.strictest).toBeNull()
    }
  })

  it('never matches procurement rules, which cover every purchase', () => {
    for (const k of SPENDING_KINDS)
      for (const r of costRulesFor(k, rules()).rules)
        expect(r.id).not.toMatch(/^200\.3(1[7-9]|2\d)/)
  })

  it("puts the award's admin cap in place of the regulation's", () => {
    const r = costRulesFor('admin', rules({ adminCapPct: 10 }))
    expect(r.rules.map((x) => x.id)).toContain('award-admin-cap')
    expect(r.rules.map((x) => x.id)).not.toContain('683.205-admin-limit')
    expect(r.rules.find((x) => x.id === 'award-admin-cap')?.from).toBe('award')
  })

  it("matches an award's daily cap by reading its label", () => {
    const r = costRulesFor(
      'consultants',
      rules({
        dailyCaps: [
          {
            id: 'c1',
            label: 'Consultant fees',
            amount: 815,
            unit: 'per day',
            outcome: 'needs-approval',
            citation: 'Special condition 2',
          },
        ],
      })
    )
    const cap = r.rules.find((x) => x.id === 'award-cap-c1')
    expect(cap?.limit).toEqual({ amount: 815, unit: 'per day' })
    expect(r.raises).toBe(true)
  })

  it('shows a waived equipment approval as the award allowing it, and not as a check of its own', () => {
    const r = costRulesFor(
      'equipment',
      rules({
        waivedApprovals: [{ ruleId: '200.439-equipment-approval', citation: 'Section 4' }],
      })
    )
    expect(r.rules.map((x) => x.id)).not.toContain('200.439-equipment-approval')
    expect(r.waived.map((x) => x.citation)).toEqual(['Section 4'])
  })
})

describe('the cost rule checks on a month (#116)', () => {
  const { runRules } = jest.requireActual<typeof import('./rules')>('./rules')
  const { costOf } = jest.requireActual<typeof import('./checks.service')>('./checks.service')
  const base = {
    id: 'e1',
    itemNumber: '2118',
    date: '2026-09-15',
    vendor: 'Brightpath Consulting',
    totalCost: 1900,
    allocatedAmount: 1900,
    allocationType: 'direct' as const,
    reportLine: 'program-costs' as const,
    budgetLineId: 'bl-1',
    documents: ['invoice', 'payment'] as ('invoice' | 'payment')[],
  }
  const month = (expenses: Parameters<typeof runRules>[0]['expenses']) =>
    runRules({
      period: '2026-09',
      contractStart: '2026-07-01',
      contractEnd: '2027-06-30',
      dueDay: 12,
      budget: { 'program-costs': 100000 },
      previouslyBilled: {},
      budgetLines: [{ id: 'bl-1', name: 'Contractual', amount: 100000, previouslyBilled: 0 }],
      expenses,
    }).filter((f) => f.code === 'cost-rule' || f.code === 'spending-kind-unknown')

  it('raises one check for the expense, at its strictest rule, as a warning', () => {
    const f = month([
      { ...base, cost: { kind: 'consultants', strictest: 'needs-approval', rules: 3 } },
    ])
    expect(f).toEqual([
      {
        code: 'cost-rule',
        severity: 'attention',
        expenseId: 'e1',
        subject: 'consultants',
        message:
          '2118 (Brightpath Consulting, $1900.00): Needs approval. 3 cost rules for consultants and professional services apply.',
      },
    ])
  })

  it('raises nothing when no rule but Allowed applies, or on a payroll line', () => {
    expect(month([{ ...base, cost: { kind: 'supplies', strictest: null, rules: 0 } }])).toEqual([])
    expect(
      month([
        {
          ...base,
          fromPayroll: true,
          cost: { kind: 'travel', strictest: 'needs-proof', rules: 7 },
        },
      ])
    ).toEqual([])
    // A books row on a pay line is pay too: its account is never asked about.
    expect(
      month([
        {
          ...base,
          reportLine: 'staff-salaries',
          fromBooks: true,
          cost: { kind: null, account: '63102 Payroll Expenses:Salaries - Employees' },
        },
      ])
    ).toEqual([])
  })

  it("asks for the kind of a QuickBooks name that doesn't say one", () => {
    const [f] = month([{ ...base, cost: { kind: null, account: '6990 Miscellaneous' } }])
    expect(f.code).toBe('spending-kind-unknown')
    expect(f.severity).toBe('attention')
    expect(f.message).toContain('6990 Miscellaneous')
    expect(f.message).toContain('Map Financial Categories')
  })

  describe('costOf', () => {
    const rules = {
      ruleSets: ['federal-cost-principles', 'federal-travel-add-ons'],
      awardTerms: {},
    }
    const at = new Date('2026-09-15T00:00:00Z')

    it('checks nothing on an engagement with no rules', () => {
      expect(
        costOf({ account: '6420 Travel', date: at }, { ruleSets: [], awardTerms: {} }, null, [])
      ).toBe(undefined)
    })

    it('reads the kind from the account, and a person’s choice before the name', () => {
      expect(costOf({ account: '6420 Travel', date: at }, rules, null, [])).toMatchObject({
        kind: 'travel',
      })
      expect(
        costOf({ account: '6420 Travel', date: at }, rules, null, [
          { name: '6420 travel', spendingKind: 'conferences' },
        ])
      ).toMatchObject({ kind: 'conferences' })
      // A chosen kind for the account's own part counts for the account written with its parents.
      expect(
        costOf({ account: '6000 Ops:6990 Miscellaneous', date: at }, rules, null, [
          { name: '6990 Miscellaneous', spendingKind: 'travel' },
        ])
      ).toMatchObject({ kind: 'travel' })
    })

    it('asks about an account that says no kind, and leaves a typed expense alone when its line says none', () => {
      expect(costOf({ account: '6990 Miscellaneous', date: at }, rules, null, [])).toEqual({
        kind: null,
        account: '6990 Miscellaneous',
      })
      expect(costOf({ account: null, date: at }, rules, 'Program Costs', [])).toBe(undefined)
      expect(costOf({ account: null, date: at }, rules, 'Staff Travel', [])).toMatchObject({
        kind: 'travel',
      })
    })

    it('counts only the rules that raise a check', () => {
      const c = costOf({ account: '6420 Travel', date: at }, rules, null, [])
      expect(c && 'rules' in c && c.rules).toBeGreaterThan(0)
      expect(c && 'strictest' in c && c.strictest).not.toBe('not-allowed')
    })
  })
})

describe('a decision on a cost rule check (#116)', () => {
  const finding = (subject: string) => ({
    code: 'cost-rule' as const,
    severity: 'attention' as const,
    expenseId: 'x-1',
    subject,
    message: '2118 (Brightpath Consulting, $1,900.00): Needs more proof.',
  })

  it('answers the same expense while it is still the same kind of spending', () => {
    const decided = [{ expenseId: 'x-1', code: 'cost-rule', subject: 'consultants' }]
    expect(answeredBy(decided, finding('consultants'))).toBe(true)
  })

  it('is asked again once the expense is re-chosen as another kind', () => {
    const decided = [{ expenseId: 'x-1', code: 'cost-rule', subject: 'consultants' }]
    expect(answeredBy(decided, finding('equipment'))).toBe(false)
  })

  it('keeps one decided before kinds were kept, whatever the kind now', () => {
    const decided = [{ expenseId: 'x-1', code: 'cost-rule', subject: null }]
    expect(answeredBy(decided, finding('equipment'))).toBe(true)
  })

  it("never answers another expense's check", () => {
    const decided = [{ expenseId: 'x-2', code: 'cost-rule', subject: 'consultants' }]
    expect(answeredBy(decided, finding('consultants'))).toBe(false)
  })
})

describe('an award term that replaces a regulation (#116)', () => {
  const rules = effectiveRulesForEngagement(
    ['federal-cost-principles'],
    {
      customTerms: [
        {
          id: 't1',
          citation: 'Part D(3)',
          covers: 'Capital purchases',
          outcome: 'needs-proof',
          plain: 'Capital purchases need a quote on file; no prior approval.',
          overridesRuleId: '200.439-equipment-approval',
        },
      ],
    },
    '2026-09-15'
  )

  it("counts as the replaced rule's kind, whatever its own words say", () => {
    const r = costRulesFor('equipment', rules)
    expect(r.rules.map((x) => x.id)).toContain('award-term-t1')
    expect(r.rules.map((x) => x.id)).not.toContain('200.439-equipment-approval')
  })

  it('shows the regulation it replaces beside it, never counted', () => {
    const r = costRulesFor('equipment', rules)
    expect(r.overridden.map((x) => x.id)).toEqual(['200.439-equipment-approval'])
    expect(r.overridden[0].overriddenBy).toBeTruthy()
    expect(r.strictest).not.toBe('needs-approval')
  })
})
