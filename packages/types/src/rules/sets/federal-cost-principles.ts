import type { RuleSet } from '../types'
import { ECFR_URL } from './shared'

export const federalCostPrinciples: RuleSet = {
  id: 'federal-cost-principles',
  number: 1,
  name: '2 CFR 200: federal cost principles, procurement and subawards',
  awards: 'Federal grants',
  summary:
    'The federal rules on what a grant may pay for: travel, equipment, conferences, program income, procurement, and subawards. This is the text as revised in 2024 (from October 1, 2024): an earlier award may still follow the 2020 text, which is not loaded here, so check which one your award names.',
  loaded: true,
  updateDue: null,
  versions: [
    {
      // Pre-Oct 2024 awards may still follow the 2020 rules unless the agency applied the 2024 revision.
      version: 'eCFR 2024 Uniform Guidance (89 FR 30136), current as of 2026-12-21',
      effectiveFrom: '2024-10-01',
      reviewedOn: '2026-12-21',
      rules: [
        {
          id: '200.317-state-tribal-procurement',
          citation: '2 CFR 200.317',
          covers: 'procurement',
          outcome: 'needs-proof',
          plain:
            'A provider that is not a State or Indian Tribe, including a subrecipient of a State, must follow the procurement standards in 200.318 through 200.327 on purchases under a federal award.',
          url: ECFR_URL('2', '200.317'),
        },
        {
          id: '200.318-procurement-records',
          citation: '2 CFR 200.318(a), (c)(1), (i), (j)',
          covers: 'procurement',
          outcome: 'needs-proof',
          plain:
            'Each purchase needs documented procurement procedures, written conflict-of-interest standards, records of the method, contract type, selection and price basis, and a ceiling price on any time-and-materials contract.',
          url: ECFR_URL('2', '200.318'),
        },
        {
          id: '200.319-open-competition',
          citation: '2 CFR 200.319(a)',
          covers: 'procurement',
          outcome: 'needs-proof',
          plain:
            'Every procurement transaction under the Federal award must be conducted in a way that provides full and open competition, consistent with 200.319 and 200.320.',
          url: ECFR_URL('2', '200.319'),
        },
        {
          id: '200.319-specification-writers',
          citation: '2 CFR 200.319(b)',
          covers: 'procurement',
          outcome: 'not-allowed',
          plain:
            'A contractor that developed or drafted the specifications, requirements, statement of work or invitation for bids for a procurement must be excluded from competing on that procurement.',
          url: ECFR_URL('2', '200.319'),
        },
        {
          id: '200.320-procurement-methods',
          citation: '2 CFR 200.320(a)-(c)',
          covers: 'procurement',
          outcome: 'needs-proof',
          plain:
            'A micro-purchase needs a documented reason the price is reasonable, and a micro-purchase threshold above the Federal one may be self-certified up to $50,000 each year only with a written justification and documentation of low-risk auditee status, an annual institutional risk assessment, or (for public institutions) State law that allows it; a simplified acquisition needs quotes from an adequate number of sources, a larger purchase needs sealed bids or proposals with public notice, and a noncompetitive award is allowed only in the five cases the rule lists.',
          url: ECFR_URL('2', '200.320'),
          limit: { amount: 50000, unit: 'USD highest self-certified micro-purchase threshold' },
        },
        {
          id: '200.324-price-analysis',
          citation: '2 CFR 200.324(a)',
          covers: 'procurement',
          outcome: 'needs-proof',
          plain:
            'Every purchase and contract modification above the simplified acquisition threshold needs a cost or price analysis, starting with an independent estimate made before bids or proposals arrive.',
          url: ECFR_URL('2', '200.324'),
        },
        {
          id: '200.324-cost-plus-percentage',
          citation: '2 CFR 200.324(c)',
          covers: 'procurement',
          outcome: 'not-allowed',
          plain:
            'Contracts paid as a percentage of cost, including cost plus a percentage of cost and a percentage of construction costs, are not allowed.',
          url: ECFR_URL('2', '200.324'),
        },
        {
          id: '200.331-subrecipient-contractor',
          citation: '2 CFR 200.331',
          covers: 'subawards',
          outcome: 'needs-proof',
          plain:
            'Pass-through entities must document whether each agreement is a subaward or a procurement contract based on the substance of the relationship.',
          url: ECFR_URL('2', '200.331'),
        },
        {
          id: '200.332-subrecipient-monitoring',
          citation: '2 CFR 200.332(a)-(c), (e)(1)',
          covers: 'subawards',
          outcome: 'needs-proof',
          plain:
            'A provider that passes federal money to a subrecipient must verify its SAM exclusion status, put the required award details in every subaward, assess its risk, and review its financial and performance reports.',
          url: ECFR_URL('2', '200.332'),
        },
        {
          id: '200.475-travel-policy',
          citation: '2 CFR 200.475(a)',
          covers: 'travel',
          outcome: 'needs-proof',
          plain:
            'Travel must follow the provider’s written travel policy applied to the whole trip, and travel by officials under 200.444 needs prior written approval.',
          url: ECFR_URL('2', '200.475'),
        },
        {
          id: '200.475-lodging',
          citation: '2 CFR 200.475(b)',
          covers: 'travel',
          outcome: 'needs-proof',
          plain:
            'Lodging, other subsistence and incidentals are allowed only up to what the provider normally allows under its written policy, and a direct charge needs documentation that the traveler’s participation was necessary and the cost was reasonable.',
          url: ECFR_URL('2', '200.475'),
        },
        {
          id: '200.475-dependent-care',
          citation: '2 CFR 200.475(c)(1)',
          covers: 'travel',
          outcome: 'allowed',
          plain:
            'Temporary dependent care above regular care is allowed when it results directly from travel to a conference for the award, follows the provider’s written policy for all travel, and lasts only during the trip.',
          url: ECFR_URL('2', '200.475'),
        },
        {
          id: '200.475-dependents',
          citation: '2 CFR 200.475(c)(2)',
          covers: 'travel',
          outcome: 'not-allowed',
          plain:
            'Travel costs for dependents are not allowed except for travel of six months or more with the funder’s prior approval.',
          url: ECFR_URL('2', '200.475'),
        },
        {
          id: '200.475-no-policy-rates',
          citation: '2 CFR 200.475(d)',
          covers: 'travel',
          outcome: 'needs-proof',
          plain:
            'With no written travel policy, the rates and amounts the federal government sets for its own travel apply to travel under the award, as of the trip’s date.',
          url: ECFR_URL('2', '200.475'),
        },
        {
          id: '200.475-airfare',
          citation: '2 CFR 200.475(e)(1)',
          covers: 'travel',
          outcome: 'not-allowed',
          plain:
            'Airfare above the basic least expensive unrestricted class is not allowed unless that class would need circuitous routing, travel at unreasonable hours, excessively prolonged travel, extra costs that offset the savings, or fail the traveler’s medical needs, each justified and documented case by case.',
          url: ECFR_URL('2', '200.475'),
        },
        {
          id: '200.439-equipment-approval',
          citation: '2 CFR 200.439(b)(1)-(3)',
          covers: 'equipment',
          outcome: 'needs-approval',
          plain:
            'Buildings, land, general-purpose equipment and improvements that materially add to value or useful life need the funder’s prior written approval, and so does special-purpose equipment costing $10,000 or more per item.',
          url: ECFR_URL('2', '200.439'),
          limit: { amount: 10000, unit: 'USD per unit' },
        },
        {
          id: '200.439-equipment-indirect',
          citation: '2 CFR 200.439(b)(7)',
          covers: 'equipment',
          outcome: 'not-allowed',
          plain: 'Equipment and other capital expenditures cannot be charged as indirect costs.',
          url: ECFR_URL('2', '200.439'),
        },
        {
          id: '200.432-conferences',
          citation: '2 CFR 200.432',
          covers: 'conferences',
          outcome: 'needs-proof',
          plain:
            'An event counts as a conference only when its main purpose is sharing technical information beyond the provider and it is necessary and reasonable for the award, and its costs must be kept to a minimum and within any award restriction.',
          url: ECFR_URL('2', '200.432'),
        },
        {
          id: '200.307-program-income',
          citation: '2 CFR 200.307(a)-(b)',
          covers: 'program-income',
          outcome: 'needs-proof',
          plain:
            'Program income must be spent on the award’s purpose before more federal funds are drawn, and when the award names no method it is deducted from allowable costs, and adding it or using it as cost sharing needs prior approval, except that institutions of higher education and nonprofit research institutions add it (WIOA grants always add it).',
          url: ECFR_URL('2', '200.307'),
        },
      ],
    },
  ],
}
