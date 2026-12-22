/**
 * The rule sets a charge is checked against (#14). We own them: users read them and cannot edit them. A change is a
 * reviewed change to this file, and a charge is checked against the version in force on its date.
 *
 * Rule set 7 (the award's own terms) is not here: it belongs to one engagement and a person records it from the award
 * document. Where the award's terms and a rule disagree, the award's terms win (#116).
 */

export const RULE_OUTCOMES = ['allowed', 'not-allowed', 'needs-approval', 'needs-proof'] as const
export type RuleOutcome = (typeof RULE_OUTCOMES)[number]
export const RULE_OUTCOME_LABELS: Record<RuleOutcome, string> = {
  allowed: 'Allowed',
  'not-allowed': 'Not allowed',
  'needs-approval': 'Needs approval',
  'needs-proof': 'Needs more proof',
}
export const RULE_OUTCOME_DESCRIPTIONS: Record<RuleOutcome, string> = {
  allowed:
    'Permitted on the award when the rule’s stated conditions are met, unless the award’s own terms are stricter.',
  'not-allowed':
    'Cannot be charged to the award—or, when a limit is shown, the amount over that limit cannot be charged—unless a listed exception or the award’s own terms permit it.',
  'needs-approval':
    'Requires the funder’s prior written approval before the cost is charged (or for the amount over a stated limit), unless waived in the award’s own terms.',
  'needs-proof':
    'May be charged only with supporting records beyond a basic receipt showing the rule’s conditions, policy, or justification were met.',
}

export interface RuleEntry {
  /** Stable key, used by a warning to say which rule it relied on. */
  id: string
  /** The citation as the regulation or statute writes it, e.g. "2 CFR 200.475(d)". */
  citation: string
  /** What kind of spending the rule covers (used to match an expense; see #116). */
  covers: string
  outcome: RuleOutcome
  /** One plain sentence a bookkeeper can read. */
  plain: string
  /** Link to the official text, or null when none was read. */
  url: string | null
  /** The dollar amount the rule sets, when it sets one (a mileage rate, a per-unit cap). Absent when it sets none. */
  limit?: { amount: number; unit: string }
}

export interface RuleSetVersion {
  /** Human version label, e.g. "eCFR 2024 Uniform Guidance (89 FR 30136)". */
  version: string
  /** First day this version applies (yyyy-mm-dd). */
  effectiveFrom: string
  /** The day the text was last read from its source (yyyy-mm-dd). */
  reviewedOn: string | null
  rules: RuleEntry[]
}

export interface RuleSet {
  id: string
  /** Its number in #14's list. */
  number: number
  name: string
  /** What the set covers, in plain words, shown to users. */
  summary: string
  /** Which awards the set's rules apply to (grant, contract, or a named program such as WIOA), in plain words. */
  awards: string
  /** False while the set is named but its rules are not yet loaded. */
  loaded: boolean
  /** When the set must be re-read (a rate that changes on a schedule). Null when it does not change on a schedule. */
  updateDue: string | null
  versions: RuleSetVersion[]
}

/** The official eCFR page for one section, e.g. ECFR_URL('2', '200.475'). */
const ECFR_URL = (title: string, section: string) =>
  `https://www.ecfr.gov/current/title-${title}/section-${section}`

const FLY_AMERICA_URL = 'https://uscode.house.gov/us/usc/119-142/t49/s40118/'
const DE_CH69_SC1_URL = 'https://delcode.delaware.gov/title29/c069/sc01/index.html'
const DE_CH69_SC3_URL = 'https://delcode.delaware.gov/title29/c069/sc03/index.html'
const DE_CH69_SC4_URL = 'https://delcode.delaware.gov/title29/c069/sc04/index.html'
const DE_CH69_SC6_URL = 'https://delcode.delaware.gov/title29/c069/sc06/index.html'
const DE_CH100_URL = 'https://delcode.delaware.gov/title29/c100/index.html'
const DE_AUTO_URL = 'https://delcode.delaware.gov/title21/c021/sc01/index.html'
const DE_EO49_URL = 'https://archivesfiles.delaware.gov/Executive-Orders/Carney/Carney_EO049.pdf'
const DE_EO22_URL = 'https://governor.delaware.gov/executive-orders/executive-order-22/'

const FTR_FLY_AMERICA_URL = ECFR_URL('41', '301-10.134')
const GSA_MILEAGE_URL = 'https://www.gsa.gov/mileage'

function flyAmericaRule(id: string): RuleEntry {
  return {
    id,
    citation: '49 U.S.C. 40118(a), (b), (c), (d)',
    covers: 'travel',
    outcome: 'needs-proof',
    plain:
      'Federally funded air travel must use a U.S.-certificated air carrier unless a qualifying international agreement applies, satisfactory proof shows the necessity, or a Department of Defense traveler with up to three domestic cats or dogs has no U.S.-certificated carrier willing and able to provide the trip.',
    url: FLY_AMERICA_URL,
  }
}

/** 41 CFR 301-10.132 to .136: the exceptions to flying a U.S.-flag carrier, which only the agency head may approve. */
function flyAmericaExceptionsRule(id: string): RuleEntry {
  return {
    id,
    citation: '41 CFR 301-10.132-301-10.136',
    covers: 'travel',
    outcome: 'needs-approval',
    plain:
      'A foreign-carrier fare is paid only under a listed exception (such as necessity, an air agreement, no U.S.-flag carrier on a leg, a forced reroute, short trips, or full reimbursement by a third party), and exceptions can be approved only by the agency head or designated official.',
    url: FTR_FLY_AMERICA_URL,
  }
}

/** 41 CFR 301-10.141: the certification a foreign-carrier fare needs before it is paid. */
function flyAmericaCertificationRule(id: string): RuleEntry {
  return {
    id,
    citation: '41 CFR 301-10.141',
    covers: 'travel',
    outcome: 'needs-proof',
    plain:
      'The agency will not pay a foreign-carrier fare without the traveler’s certification of name, travel dates, origin and destination, the itinerary with carrier and flight number for each leg, and a statement explaining which exception applies or a copy of the agency’s written approval for the necessity exception.',
    url: ECFR_URL('41', '301-10.141'),
  }
}

interface PovRate {
  /** Which vehicle, in the words of the GSA table. */
  kind: 'automobile' | 'government-automobile-available' | 'motorcycle' | 'airplane'
  rate: number
}

const POV_KIND: Record<PovRate['kind'], { covers: string; citation: string; plain: string }> = {
  automobile: {
    covers: 'mileage (personal car, no government car available)',
    citation: '41 CFR 301-10.301',
    plain:
      'With no written travel policy, mileage in a personal car is reimbursed up to the GSA rate for the trip’s date, and anything above it is not allowed.',
  },
  'government-automobile-available': {
    covers: 'mileage (personal car, government car was available)',
    citation: '41 CFR 301-10.306',
    plain:
      'With no written travel policy, mileage in a personal car when a government car was authorized and available is reimbursed only up to the lower GSA rate for the trip’s date.',
  },
  motorcycle: {
    covers: 'mileage (motorcycle)',
    citation: '41 CFR 301-10.301',
    plain:
      'With no written travel policy, mileage on a personal motorcycle is reimbursed up to the GSA motorcycle rate for the trip’s date, and anything above it is not allowed.',
  },
  airplane: {
    covers: 'mileage (personal airplane)',
    citation: '41 CFR 301-10.301',
    plain:
      'With no written travel policy, mileage in a personal airplane is reimbursed up to the GSA airplane rate for the trip’s date, and anything above it is not allowed.',
  },
}

/** One rule per vehicle kind, from the GSA table in force on the version's date. The automobile rate comes first. */
function povRules(suffix: string, url: string, rates: PovRate[]): RuleEntry[] {
  return rates.map(({ kind, rate }) => ({
    id: `pov-mileage-${kind}-${suffix}`,
    citation: POV_KIND[kind].citation,
    covers: POV_KIND[kind].covers,
    outcome: 'not-allowed' as const,
    plain: POV_KIND[kind].plain,
    url,
    limit: { amount: rate, unit: 'USD per mile' },
  }))
}

function deEo49Rule(id: string): RuleEntry {
  return {
    id,
    citation: 'Delaware Executive Order 49',
    covers: 'supplier-diversity',
    outcome: 'needs-proof',
    plain:
      'Executive Order 49 directs state agencies, not providers, to designate a Supplier Diversity Liaison, file annual supplier diversity plans, and track diverse and small business participation, so a provider has a duty only where its contract passes one on.',
    url: DE_EO49_URL,
  }
}

function deDrugTestingRule(id: string): RuleEntry {
  return {
    id,
    citation: '29 Del. C. 6908(a)(6)',
    covers: 'public-works-drug-testing',
    outcome: 'needs-proof',
    plain:
      'Delaware public works contracts paid in whole or part with public funds must require a mandatory drug-testing program for nonclerical employees and agents on the job site.',
    url: DE_CH69_SC1_URL,
  }
}

function dePrevailingWageRule(id: string): RuleEntry {
  return {
    id,
    citation: '29 Del. C. 6960(a)-(c)',
    covers: 'public-works-wages',
    outcome: 'needs-proof',
    plain:
      'A public works contract to which the State or a subdivision is a party, paid in part with state-appropriated funds and employing mechanics or laborers, must set prevailing wages and require weekly sworn payroll reports when it exceeds $500,000 for new construction or $45,000 for alteration or repair.',
    url: DE_CH69_SC4_URL,
    limit: { amount: 45000, unit: 'USD alteration threshold ($500,000 new construction)' },
  }
}

function deAutoInsuranceRule(id: string): RuleEntry {
  return {
    id,
    citation: '21 Del. C. 2118(a); 21 Del. C. 2902(b)(2)',
    covers: 'insurance',
    outcome: 'needs-proof',
    plain:
      'Motor vehicles operated in Delaware under a contract must carry at least $25,000/$50,000 bodily injury liability, $10,000 property damage liability, and $15,000/$30,000 personal injury protection unless the award sets higher limits.',
    url: DE_AUTO_URL,
  }
}

export const RULE_SETS: RuleSet[] = [
  {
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
              'Program income must be spent on the award’s purpose before more federal funds are drawn, and it is deducted from allowable costs unless the award names another method, and adding it or using it as cost sharing needs prior approval when the award is silent (WIOA grants always add it).',
            url: ECFR_URL('2', '200.307'),
          },
        ],
      },
    ],
  },
  {
    id: 'dol-additions',
    number: 2,
    name: '2 CFR 2900: Department of Labor additions',
    awards: 'DOL grants',
    summary:
      'The Department of Labor’s rules on top of the federal cost principles, mainly items that need prior approval.',
    loaded: true,
    updateDue: null,
    versions: [
      {
        version: 'eCFR, last amended 2021-04-27 (86 FR 22108)',
        effectiveFrom: '2021-04-27',
        reviewedOn: '2026-12-21',
        rules: [
          {
            id: '2900.16-grant-officer-only',
            citation: '2 CFR 2900.1, 2900.16',
            covers: 'prior-approval',
            outcome: 'needs-approval',
            plain:
              'An item in the approved budget or statement of work does not count as prior approval, and unless the award says otherwise only the Grant Officer can give it in writing.',
            url: ECFR_URL('2', '2900.16'),
          },
          {
            id: '2900.10-thirty-days',
            citation: '2 CFR 2900.10, 2900.16',
            covers: 'prior-approval',
            outcome: 'needs-approval',
            plain:
              'A request for prior approval must be made at least 30 days before the requested action takes effect.',
            url: ECFR_URL('2', '2900.10'),
          },
        ],
      },
    ],
  },
  {
    id: 'wioa-admin',
    number: 3,
    name: 'WIOA: administrative cost limits and what counts as administration',
    awards: 'WIOA grants',
    summary:
      'The WIOA limit on administrative costs, what counts as administration, Governor approval delegation, and one-stop infrastructure caps.',
    loaded: true,
    updateDue: null,
    versions: [
      {
        version: 'eCFR (81 FR 56410 and 81 FR 56008), current as of 2026-12-21',
        effectiveFrom: '2016-10-18',
        reviewedOn: '2026-12-21',
        rules: [
          {
            id: '683.205-admin-limit',
            citation: '20 CFR 683.205(a)(1)-(2), (b)',
            covers: 'admin',
            outcome: 'not-allowed',
            plain:
              'Local-area administrative spending under WIOA formula grants is limited to 10% of the local allocation (5% of the statewide amount at State level), and limits on discretionary grants are set in the grant agreement.',
            url: ECFR_URL('20', '683.205'),
            limit: { amount: 10, unit: '% of the local allocation (5% of the statewide amount)' },
          },
          {
            id: '683.205-mou-excluded',
            citation: '20 CFR 683.205(a)(5)',
            covers: 'admin',
            outcome: 'allowed',
            plain:
              'Costs of negotiating a one-stop MOU or infrastructure funding agreement do not count against the WIOA administrative cost limit.',
            url: ECFR_URL('20', '683.205'),
          },
          {
            id: '683.215-admin-definition',
            citation: '20 CFR 683.215(b)',
            covers: 'admin',
            outcome: 'needs-proof',
            plain:
              'Administration includes accounting, budgeting, procurement, property and personnel management, payroll, audit, legal services, administrative systems, oversight and monitoring, admin goods and services and admin travel, and those costs count against the admin limit.',
            url: ECFR_URL('20', '683.215'),
          },
          {
            id: '683.215-subrecipient-program-costs',
            citation: '20 CFR 683.215(c)(1), (c)(4)',
            covers: 'admin',
            outcome: 'needs-proof',
            plain:
              'Costs of subrecipients and contractors are program costs, except an award that is solely for administrative functions, which counts as administration.',
            url: ECFR_URL('20', '683.215'),
          },
          {
            id: '683.215-mixed-staff',
            citation: '20 CFR 683.215(c)(2)-(3)',
            covers: 'admin',
            outcome: 'needs-proof',
            plain:
              'Staff who do both administrative and program work must have their costs split between the two, and an overhead cost that can be tied to a program is charged to that program with documentation kept.',
            url: ECFR_URL('20', '683.215'),
          },
          {
            id: '683.200-governor-approval',
            citation: '20 CFR 683.200(b)(2)',
            covers: 'prior-approval',
            outcome: 'needs-approval',
            plain:
              'For WIOA sections 127 and 132 and Wagner-Peyser grants, prior written approval authority is delegated to the Governor unless the grant agreement says otherwise.',
            url: ECFR_URL('20', '683.200'),
          },
          {
            id: '683.200-contractor-far',
            citation: '20 CFR 683.200(a)(2)',
            covers: 'procurement',
            outcome: 'needs-proof',
            plain:
              'Commercial, for-profit and foreign contractors or subcontractors on WIOA Title I awards must follow the FAR, including Part 31, rather than 2 CFR 200.',
            url: ECFR_URL('20', '683.200'),
          },
          {
            id: '683.200-program-income-addition',
            citation: '20 CFR 683.200(c)(6)-(8)',
            covers: 'program-income',
            outcome: 'needs-proof',
            plain:
              'WIOA Title I and Wagner-Peyser grants must use the addition method for all program income, and any excess of revenue over cost on services and any interest earned count as program income.',
            url: ECFR_URL('20', '683.200'),
          },
          {
            id: '683.200-no-profit',
            citation: '20 CFR 683.200(c)(3)',
            covers: 'profit',
            outcome: 'not-allowed',
            plain:
              'Subrecipients may not earn or keep any profit from federal financial assistance unless the award expressly allows it.',
            url: ECFR_URL('20', '683.200'),
          },
          {
            id: '678.738-infrastructure-cap',
            citation: '20 CFR 678.738(c)(1)',
            covers: 'one-stop-infrastructure',
            outcome: 'not-allowed',
            plain:
              'Where a local area has not reached a one-stop funding agreement, the State may not require more than 3% of the State’s program funding from the WIOA youth, adult and dislocated worker programs or Wagner-Peyser.',
            url: ECFR_URL('20', '678.738'),
          },
        ],
      },
    ],
  },
  {
    id: 'far-31',
    number: 4,
    name: 'FAR Part 31: federal contract cost principles',
    awards: 'Federal contracts',
    summary:
      'The cost rules for federal contracts. First use: travel for a provider with no written travel policy.',
    loaded: true,
    updateDue: null,
    versions: [
      {
        version:
          'eCFR (84 FR 19847), JTR (2026-12-01), and DOL RFO 2025-31 (2025-09-17 / RFO Part 31 2026-07-28)',
        effectiveFrom: '2019-05-06',
        reviewedOn: '2026-12-21',
        rules: [
          {
            id: '31.205-46-per-diem',
            citation: '48 CFR 31.205-46(a)(2), (a)(6)',
            covers: 'travel',
            outcome: 'not-allowed',
            plain:
              'Except in special or unusual situations, lodging, meals and incidental expenses are allowable only up to the maximum daily per diem rate in effect at the time of travel, and a day with no lodging cost or a partial travel day normally needs a lower, reasonable charge.',
            url: ECFR_URL('48', '31.205-46'),
            limit: { amount: 100, unit: '% of the daily maximum per diem rate' },
          },
          {
            id: '31.205-46-actual-expense',
            citation: '48 CFR 31.205-46(a)(3)(i)-(ii), (a)(3)(iv)',
            covers: 'travel',
            outcome: 'needs-proof',
            plain:
              'In special or unusual situations, actual costs above the maximum per diem are allowable up to the higher amounts authorized for Federal civilian employees, but only when a condition for actual-expense reimbursement exists, an officer of the organization or a designee approves a written justification that is kept, and a receipt is kept for each expense of $75.00 or more.',
            url: ECFR_URL('48', '31.205-46'),
          },
          {
            id: '31.205-46-actual-expense-repeat',
            citation: '48 CFR 31.205-46(a)(3)(iii)',
            covers: 'travel',
            outcome: 'needs-approval',
            plain:
              'When the higher actual-expense method has to be used repeatedly or on a continuing basis in one area, the contractor must get advance approval from the contracting officer.',
            url: ECFR_URL('48', '31.205-46'),
          },
          {
            id: '31.205-46-documentation',
            citation: '48 CFR 31.205-46(a)(7)',
            covers: 'travel',
            outcome: 'needs-proof',
            plain:
              'Contractor travel costs are allowed only when records show the date, city or town (or similar place designation), trip purpose, and the traveler’s name and title or relationship to the contractor.',
            url: ECFR_URL('48', '31.205-46'),
          },
          {
            id: '31.205-46-airfare',
            citation: '48 CFR 31.205-46(b)',
            covers: 'travel',
            outcome: 'not-allowed',
            plain:
              'Airfare above the lowest priced airfare available during normal business hours is not allowed unless one of six qualifying conditions—circuitous routing, unreasonable hours, excessively prolonged travel, offsetting costs, physical or medical needs, or mission requirements—is documented and justified with supporting evidence.',
            url: ECFR_URL('48', '31.205-46'),
          },
        ],
      },
    ],
  },
  {
    id: 'federal-travel-add-ons',
    number: 5,
    name: 'Federal travel: Fly America Act and GSA mileage rates',
    awards: 'Federal grants and contracts',
    summary:
      'Flights on U.S.-certificated carriers for federal travel under the Fly America Act, and GSA privately owned vehicle mileage rates.',
    loaded: true,
    // GSA has changed the mileage rate on January 1 and July 1 in past years. Check again on January 1, 2027.
    updateDue: '2027-01-01',
    versions: [
      {
        version: '49 U.S.C. 40118 (Pub. L. 119-60 § 377)',
        effectiveFrom: '2025-12-18',
        reviewedOn: '2026-12-21',
        rules: [
          flyAmericaRule('fly-america-2025-12'),
          flyAmericaExceptionsRule('fly-america-ftr-2025-12'),
          flyAmericaCertificationRule('fly-america-cert-2025-12'),
        ],
      },
      {
        version: 'GSA Bulletin FTR 26-02 and Fly America Act',
        effectiveFrom: '2026-01-01',
        reviewedOn: '2026-12-21',
        rules: [
          flyAmericaRule('fly-america-2026-01'),
          flyAmericaExceptionsRule('fly-america-ftr-2026-01'),
          flyAmericaCertificationRule('fly-america-cert-2026-01'),
          ...povRules('2026-01', GSA_MILEAGE_URL, [
            { kind: 'automobile', rate: 0.725 },
            { kind: 'government-automobile-available', rate: 0.205 },
            { kind: 'motorcycle', rate: 0.705 },
            { kind: 'airplane', rate: 1.78 },
          ]),
        ],
      },
      {
        version: 'GSA Bulletin FTR 26-03 and Fly America Act',
        effectiveFrom: '2026-07-01',
        reviewedOn: '2026-12-21',
        rules: [
          flyAmericaRule('fly-america-2026-07'),
          flyAmericaExceptionsRule('fly-america-ftr-2026-07'),
          flyAmericaCertificationRule('fly-america-cert-2026-07'),
          ...povRules('2026-07', GSA_MILEAGE_URL, [
            { kind: 'automobile', rate: 0.76 },
            { kind: 'government-automobile-available', rate: 0.235 },
            { kind: 'motorcycle', rate: 0.74 },
            { kind: 'airplane', rate: 1.935 },
          ]),
        ],
      },
    ],
  },
  {
    id: 'delaware-law',
    number: 6,
    name: 'Delaware law: 29 Del. C. Chapters 69 and 100',
    awards: 'Delaware State contracts',
    summary:
      'Delaware procurement (Chapter 69) and FOIA public-records fees (Chapter 100): mostly state purchasing and records procedures, with only a few rules touching what a provider may charge.',
    loaded: true,
    updateDue: null,
    versions: [
      {
        version: 'Delaware Code Online (84 Del. Laws, c. 489), read 2026-12-21',
        effectiveFrom: '2024-10-09',
        reviewedOn: '2026-12-21',
        rules: [
          {
            id: 'de-6902-4-compensation',
            citation: '29 Del. C. 6902(4)',
            covers: 'professional-services',
            outcome: 'needs-proof',
            plain:
              'For state professional-services contracts, compensation includes reimbursed expenses unless the contract says otherwise.',
            url: DE_CH69_SC1_URL,
          },
          {
            id: 'de-6904-a-federal-precedence',
            citation: '29 Del. C. 6904(a)',
            covers: 'procurement',
            outcome: 'allowed',
            plain:
              'When Delaware procurement law conflicts with a federal funding requirement in a way that could jeopardize federal funds, the state requirement does not apply.',
            url: DE_CH69_SC1_URL,
          },
          {
            id: 'de-6982-truth-in-negotiation',
            citation: '29 Del. C. 6982(a)(2), (b)(3)',
            covers: 'professional-services',
            outcome: 'needs-proof',
            plain:
              'Every state professional-services contract must provide that significant sums added to the price by inaccurate, incomplete or outdated wage rates or unit costs are removed by a price adjustment made within 1 year after the contract ends, and the agency may require a signed truth-in-negotiation certificate that those rates and costs are accurate, complete and current.',
            url: DE_CH69_SC6_URL,
          },
          {
            id: 'de-6989b-audit-records',
            citation: '29 Del. C. 6989B',
            covers: 'records',
            outcome: 'needs-proof',
            plain:
              'A state agency may audit the books and records of a contractor or subcontractor that relate to the contract, which the contractor keeps for 3 years after final payment under the prime contract and the subcontractor for 3 years after final payment under the subcontract.',
            url: DE_CH69_SC6_URL,
          },
          {
            id: 'de-6980-small-professional-services',
            citation: '29 Del. C. 6980(a)',
            covers: 'professional-services',
            outcome: 'allowed',
            plain:
              'A state professional-services contract with probable fees below the Contracting and Purchasing Advisory Council’s threshold is left out of the rest of that subchapter, so the truth-in-negotiation and audit-records rules there do not apply to it.',
            url: DE_CH69_SC6_URL,
          },
          {
            id: 'de-6926-multiple-source-goods',
            citation: '29 Del. C. 6926',
            covers: 'procurement-procedure',
            outcome: 'needs-proof',
            plain:
              'A state agency may award a contract for materiel or a nonprofessional service to 2 or more firms only after the agency head decides it is in the State’s best interest and the advertisement says so and gives the criteria, so this is a check on how the State bought and not a limit on what a provider may charge.',
            url: DE_CH69_SC3_URL,
          },
          {
            id: 'de-6986-multiple-source-professional',
            citation: '29 Del. C. 6986',
            covers: 'procurement-procedure',
            outcome: 'needs-proof',
            plain:
              'A state agency may award a contract for a particular professional service to 2 or more firms only after the agency head decides it is in the State’s best interest and the advertisement says so and gives the criteria, so this is a check on how the State bought and not a limit on what a provider may charge.',
            url: DE_CH69_SC6_URL,
          },
          {
            id: 'de-10003-m-foia-fees',
            citation: '29 Del. C. 10003(m)',
            covers: 'public-records-fees',
            outcome: 'needs-proof',
            plain:
              'Delaware FOIA copying and staff-time fee limits apply to public-records requests to public bodies, not to general grant expenses billed by a provider.',
            url: DE_CH100_URL,
          },
        ],
      },
    ],
  },
  {
    id: 'other-rfp-conditions',
    number: 7,
    name: 'Other conditions the Delaware RFP names',
    awards: 'Delaware State contracts',
    summary:
      'Drug testing on public works (29 Del. C. 6908(a)(6)), prevailing wage (29 Del. C. 6960), Delaware auto insurance minimums (21 Del. C. 2118) and supplier diversity reporting (Executive Orders 49 and 22).',
    loaded: true,
    updateDue: null,
    versions: [
      {
        version:
          'Delaware Code and Executive Order 49 (effective 2021-06-16; Title 29 as read 2026-12-21)',
        effectiveFrom: '2021-06-16',
        reviewedOn: '2026-12-21',
        rules: [
          deDrugTestingRule('de-6908-drug-testing-2021'),
          dePrevailingWageRule('de-6960-prevailing-wage-2021'),
          deAutoInsuranceRule('de-2118-auto-insurance-2021'),
          deEo49Rule('de-eo49-supplier-diversity'),
        ],
      },
      {
        version: 'Delaware Code and Executive Order 22 (effective 2026-05-07)',
        effectiveFrom: '2026-05-07',
        reviewedOn: '2026-12-21',
        rules: [
          deDrugTestingRule('de-6908-drug-testing-2026'),
          dePrevailingWageRule('de-6960-prevailing-wage-2026'),
          deAutoInsuranceRule('de-2118-auto-insurance-2026'),
          // Executive Order 22 keeps Executive Order 49 in force except where the two conflict.
          deEo49Rule('de-eo49-supplier-diversity-2026'),
          {
            id: 'de-eo22-supplier-diversity',
            citation: 'Delaware Executive Order 22',
            covers: 'supplier-diversity',
            outcome: 'needs-proof',
            plain:
              'Executive Order 22 directs state agencies, not providers, to file annual supplier diversity plans and report on diverse and microbusiness spending, so a provider has a duty only where its contract passes one on.',
            url: DE_EO22_URL,
          },
        ],
      },
    ],
  },
]

export const RULE_SET_IDS: readonly string[] = RULE_SETS.map((s) => s.id)

export function ruleSetById(id: string): RuleSet | undefined {
  return RULE_SETS.find((s) => s.id === id)
}

/**
 * A rule's identity without its version: `fly-america-ftr-2026-07`, `fly-america-ftr-2025-12` are the same rule in
 * two versions, as are `de-6960-prevailing-wage-2021` and `-2026`, so an award's waiver or override saved against one
 * still applies on the other's dates (#14). A version suffix is a year, or a year and month, at the end of the id.
 */
export function logicalRuleId(id: string): string {
  return id.replace(/-\d{4}(?:-\d{2})?$/, '')
}

/** A citation's section and paragraph levels, each level a [from, to] range: "2 CFR § 200.439(b)(1)-(3)" ->
 * { section: '200.439', paras: [['b','b'], ['1','3']] }. Null when the text cites no section. */
function citationParts(text: string): { section: string; paras: [string, string][] } | null {
  const t = text.toLowerCase().replace(/§/g, '').replace(/\s+/g, '')
  const m = /(\d+(?:-\d+)?\.\d+(?:-\d+(?:\.\d+)?)*)((?:\([a-z0-9]+\)(?:-\([a-z0-9]+\))?)*)/.exec(t)
  if (!m) return null
  const paras = [...m[2].matchAll(/\(([a-z0-9]+)\)(?:-\(([a-z0-9]+)\))?/g)].map(
    (p) => [p[1], p[2] ?? p[1]] as [string, string]
  )
  return { section: m[1], paras }
}

/** Whether a cited section and paragraphs fall within a rule's citation; a citation of the whole section does. */
function withinCitation(
  rule: { section: string; paras: [string, string][] },
  cited: { section: string; paras: [string, string][] }
): boolean {
  if (rule.section !== cited.section) {
    // A range of sections, as "301-10.132-301-10.136".
    const range = /^(.+)\.(\d+)-\1\.(\d+)$/.exec(rule.section)
    const one = /^(.+)\.(\d+)$/.exec(cited.section)
    if (!range || !one || one[1] !== range[1]) return false
    const n = Number(one[2])
    return n >= Number(range[2]) && n <= Number(range[3])
  }
  for (let i = 0; i < Math.min(rule.paras.length, cited.paras.length); i++) {
    const [from, to] = rule.paras[i]
    const want = cited.paras[i][0]
    if (from === to) {
      if (want !== from) return false
      continue
    }
    const numeric = [from, to, want].every((v) => /^\d+$/.test(v))
    if (
      numeric
        ? Number(want) < Number(from) || Number(want) > Number(to)
        : want !== from && want !== to
    )
      return false
  }
  return true
}

/**
 * The canonical prior-approval rule id for a waiver the award names: its own id when it is one, else the rule whose
 * citation the waiver's id or citation falls within, by section and paragraph ("2 CFR § 200.439(b)(2)" ->
 * "200.439-equipment-approval"; "200.439(b)(7)" is no such rule). Null when it names none.
 */
export function resolvePriorApprovalId(ruleId: string, citation?: string): string | null {
  const rules = priorApprovalRules()
  const byId = rules.find((r) => r.id === ruleId || logicalRuleId(r.id) === logicalRuleId(ruleId))
  if (byId) return byId.id
  for (const text of [ruleId, citation]) {
    const cited = text ? citationParts(text) : null
    if (!cited) continue
    const hit = rules.find((r) => {
      const own = citationParts(r.citation)
      return own !== null && withinCitation(own, cited)
    })
    if (hit) return hit.id
  }
  return null
}

/** The version of a rule set in force on a day (yyyy-mm-dd): the latest one that has taken effect by then, or null. */
export function ruleSetVersionOn(set: RuleSet, day: string): RuleSetVersion | null {
  let found: RuleSetVersion | null = null
  for (const v of set.versions) {
    if (v.effectiveFrom <= day && (!found || v.effectiveFrom > found.effectiveFrom)) found = v
  }
  return found
}

/** True once a rule set has reached or passed its scheduled update date (`updateDue`). */
export function isRuleSetDue(set: RuleSet, day: string): boolean {
  return set.updateDue !== null && day >= set.updateDue
}

/** Every regulatory rule across the shared sets that requires prior written approval (candidates for Set 7 waivers). */
/**
 * Rules tagged needs-approval that define who approves or how far ahead to ask (not a cost an award can waive).
 * Checked against 2 CFR 2900.10 and 2900.16, 20 CFR 683.200(b)(2) on 2026-12-21.
 */
const APPROVAL_PROCESS_RULE_IDS = new Set([
  '2900.16-grant-officer-only',
  '2900.10-thirty-days',
  '683.200-governor-approval',
])

export function priorApprovalRules(): {
  id: string
  citation: string
  setId: string
  setName: string
  plain: string
}[] {
  const seen = new Set<string>()
  const out: { id: string; citation: string; setId: string; setName: string; plain: string }[] = []
  for (const set of RULE_SETS) {
    const latest = set.versions[set.versions.length - 1]
    if (!latest) continue
    for (const r of latest.rules) {
      if (r.outcome !== 'needs-approval' || seen.has(r.id) || APPROVAL_PROCESS_RULE_IDS.has(r.id))
        continue
      seen.add(r.id)
      out.push({ id: r.id, citation: r.citation, setId: set.id, setName: set.name, plain: r.plain })
    }
  }
  return out
}

// ── Rule set 7: the award's own terms (per engagement) ──────────────────────

export interface AwardTermWaiver {
  /** Rule id from RULE_SETS (e.g. "200.439-equipment-approval") or a short custom key. */
  ruleId: string
  /** Where the award grants the waiver, e.g. "Section D(3)". */
  citation?: string
  /** Plain words from the award, e.g. "Prior written approval for equipment is waived." */
  note?: string
}

export interface AwardTermCap {
  id: string
  label: string
  amount: number
  unit: string
  citation?: string
  outcome: RuleOutcome
}

export interface AwardTermCustomRule {
  id: string
  citation?: string
  covers: string
  outcome: RuleOutcome
  plain: string
  /** Optional rule id in RULE_SETS that this award clause overrides. */
  overridesRuleId?: string
}

/**
 * Rule set 7: the engagement's own award and contract terms (administrative cost cap, waived prior approvals,
 * daily caps, foreign travel restrictions, reporting forms, and other clauses). Where these differ from the shared
 * regulations, the award's terms win (#14, #116).
 */
export interface AwardTerms {
  adminCapPct?: number | null
  waivedApprovals?: AwardTermWaiver[]
  dailyCaps?: AwardTermCap[]
  foreignTravelAllowed?: boolean | null
  reportingForms?: string | null
  customTerms?: AwardTermCustomRule[]
}

const isBlank = (v: unknown): boolean =>
  v == null ||
  (typeof v === 'number' && Number.isNaN(v)) ||
  (typeof v === 'string' && v.trim() === '')

const cleanStr = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const t = v.trim().slice(0, max)
  return t || undefined
}

/** Normalizes `AwardTerms` into a canonical object with empty defaults omitted so comparisons are deterministic. */
export function cleanAwardTerms(raw: unknown): AwardTerms {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const o = raw as Record<string, unknown>
  const out: AwardTerms = {}
  if (o.adminCapPct != null && o.adminCapPct !== '') {
    const n = Number(o.adminCapPct)
    if (Number.isFinite(n) && n >= 0 && n <= 100) out.adminCapPct = Math.round(n * 100) / 100
  }
  if (Array.isArray(o.waivedApprovals)) {
    const waivers: AwardTermWaiver[] = []
    for (const item of o.waivedApprovals.slice(0, 50)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const w = item as Record<string, unknown>
      const ruleId = cleanStr(w.ruleId, 120)
      if (!ruleId) continue
      const citation = cleanStr(w.citation, 120)
      const note = cleanStr(w.note, 300)
      waivers.push({
        ruleId,
        ...(citation ? { citation } : {}),
        ...(note ? { note } : {}),
      })
    }
    if (waivers.length) out.waivedApprovals = waivers
  }
  if (Array.isArray(o.dailyCaps)) {
    const caps: AwardTermCap[] = []
    for (const [idx, item] of o.dailyCaps.slice(0, 50).entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const c = item as Record<string, unknown>
      const label = cleanStr(c.label, 120)
      // Number(null) and Number('') are 0: a cap with no amount is no cap, never a $0 one.
      const amount = isBlank(c.amount) ? NaN : Number(c.amount)
      const unit = cleanStr(c.unit, 60) ?? 'USD per day'
      if (!label || !Number.isFinite(amount) || amount < 0 || amount >= 1e10) continue
      const id = cleanStr(c.id, 80) ?? `cap-${idx + 1}`
      const citation = cleanStr(c.citation, 120)
      const outcome =
        typeof c.outcome === 'string' && (RULE_OUTCOMES as readonly string[]).includes(c.outcome)
          ? (c.outcome as RuleOutcome)
          : 'needs-approval'
      caps.push({
        id,
        label,
        amount: Math.round(amount * 10000) / 10000,
        unit,
        ...(citation ? { citation } : {}),
        outcome,
      })
    }
    if (caps.length) out.dailyCaps = caps
  }
  if (o.foreignTravelAllowed === false) out.foreignTravelAllowed = false
  const forms = cleanStr(o.reportingForms, 300)
  if (forms) out.reportingForms = forms
  if (Array.isArray(o.customTerms)) {
    const terms: AwardTermCustomRule[] = []
    for (const [idx, item] of o.customTerms.slice(0, 50).entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const t = item as Record<string, unknown>
      const plain = cleanStr(t.plain, 400)
      if (!plain) continue
      const id = cleanStr(t.id, 80) ?? `term-${idx + 1}`
      const citation = cleanStr(t.citation, 120)
      const covers = cleanStr(t.covers, 80) ?? 'general'
      const outcome =
        typeof t.outcome === 'string' && (RULE_OUTCOMES as readonly string[]).includes(t.outcome)
          ? (t.outcome as RuleOutcome)
          : 'needs-proof'
      const overridesRuleId = cleanStr(t.overridesRuleId, 120)
      terms.push({
        id,
        ...(citation ? { citation } : {}),
        covers,
        outcome,
        plain,
        ...(overridesRuleId ? { overridesRuleId } : {}),
      })
    }
    if (terms.length) out.customTerms = terms
  }
  return out
}

/** What is wrong with award terms a person entered, by field and row, in the screen's words. */
export interface AwardTermsProblems {
  adminCapPct?: string
  caps: { label?: string; amount?: string }[]
  custom: { plain?: string }[]
  count: number
}

/**
 * The award terms cleanAwardTerms would drop without a word: a cap with no label or amount, a term with no rule, an
 * administrative cap outside 0 to 100. A form says each beside its field and the API refuses them, so nothing a
 * person typed is lost on save. A row with nothing typed in it is no problem: it is left out.
 */
export function awardTermsProblems(raw: unknown): AwardTermsProblems {
  const out: AwardTermsProblems = { caps: [], custom: [], count: 0 }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const o = raw as Record<string, unknown>
  if (!isBlank(o.adminCapPct)) {
    const n = Number(o.adminCapPct)
    if (!Number.isFinite(n) || n < 0 || n > 100)
      out.adminCapPct = 'Enter a percentage from 0 to 100'
  }
  const rows = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v)
      ? v.map((x) =>
          x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
        )
      : []
  for (const c of rows(o.dailyCaps)) {
    const row: AwardTermsProblems['caps'][number] = {}
    if (!isBlank(c.label) || !isBlank(c.amount) || !isBlank(c.citation)) {
      if (isBlank(c.label)) row.label = 'Say what it caps'
      const n = Number(c.amount)
      if (isBlank(c.amount)) row.amount = 'Enter the most it may be ($0 or more)'
      else if (!Number.isFinite(n) || n < 0 || n >= 1e10)
        row.amount = 'Enter an amount of $0 or more'
    }
    out.caps.push(row)
  }
  for (const t of rows(o.customTerms)) {
    const row: AwardTermsProblems['custom'][number] = {}
    if (
      isBlank(t.plain) &&
      (!isBlank(t.citation) || !isBlank(t.covers) || !isBlank(t.overridesRuleId))
    )
      row.plain = 'Write the rule in one plain sentence'
    out.custom.push(row)
  }
  out.count =
    (out.adminCapPct ? 1 : 0) +
    out.caps.reduce((n, r) => n + (r.label ? 1 : 0) + (r.amount ? 1 : 0), 0) +
    out.custom.reduce((n, r) => n + (r.plain ? 1 : 0), 0)
  return out
}

/** A cap's amount as the award writes it: cents always, and a mileage rate's fourth decimal when it has one. */
const capMoney = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`

/** Short plain-English list of an engagement's own award terms, for summary rows and notices. */
export function awardTermsSummary(raw: AwardTerms | null | undefined): string[] {
  const t = cleanAwardTerms(raw)
  const parts: string[] = []
  if (t.adminCapPct != null) parts.push(`Admin cap ${t.adminCapPct}%`)
  if (t.foreignTravelAllowed === false) parts.push('Foreign travel not allowed')
  if (t.reportingForms) parts.push(`Reports: ${t.reportingForms}`)
  if (t.waivedApprovals?.length) {
    const n = t.waivedApprovals.length
    parts.push(`${n} waived prior ${n === 1 ? 'approval' : 'approvals'}`)
  }
  for (const c of t.dailyCaps ?? [])
    parts.push(`${c.label}: ${capMoney(c.amount)}${c.unit ? ` ${c.unit}` : ''}`)
  if (t.customTerms?.length) {
    const n = t.customTerms.length
    parts.push(`${n} custom ${n === 1 ? 'term' : 'terms'}`)
  }
  return parts
}

export interface EffectiveSharedRule {
  setId: string
  setName: string
  version: string
  rule: RuleEntry
  /** Plain label of the Set 7 award term overriding this rule, when the award differs and wins. */
  overriddenBy?: string
}

export interface EffectiveAwardRule {
  id: string
  citation: string
  covers: string
  outcome: RuleOutcome
  plain: string
  limit?: { amount: number; unit: string }
  overridesRuleId?: string
}

/** The award's daily-cap sentence, worded for its outcome (not every cap needs prior approval). */
function capPlain(c: AwardTermCap): string {
  const amount = `$${c.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })} (${c.unit})`
  switch (c.outcome) {
    case 'not-allowed':
      return `${c.label} above ${amount} are not allowed.`
    case 'needs-approval':
      return `${c.label} above ${amount} require prior written approval.`
    case 'needs-proof':
      return `${c.label} above ${amount} require supporting records beyond a basic receipt.`
    case 'allowed':
      return `${c.label} are allowed up to ${amount}.`
  }
}

/**
 * Resolves the active rules for an engagement on `day` (yyyy-mm-dd): each selected shared set's version in force
 * on `day`, plus the engagement's Set 7 award terms. Where Set 7 and a shared rule disagree, Set 7 wins and the
 * shared rule is marked with `overriddenBy`.
 */
export function effectiveRulesForEngagement(
  ruleSetIds: readonly string[],
  awardTerms: AwardTerms | null | undefined,
  day: string
): {
  setRules: EffectiveSharedRule[]
  awardRules: EffectiveAwardRule[]
  missingOnDate: { setId: string; setName: string }[]
} {
  const terms = cleanAwardTerms(awardTerms)
  const awardRules: EffectiveAwardRule[] = []
  const overrides = new Map<string, string>()

  if (terms.adminCapPct != null) {
    const label = `Award administrative cost limit (${terms.adminCapPct}%)`
    awardRules.push({
      id: 'award-admin-cap',
      citation: 'Award terms',
      covers: 'admin',
      outcome: 'not-allowed',
      plain: `Administrative costs above ${terms.adminCapPct}% are not allowed under this award.`,
      limit: { amount: terms.adminCapPct, unit: '% of award' },
      overridesRuleId: '683.205-admin-limit',
    })
    overrides.set('683.205-admin-limit', label)
  }

  for (const w of terms.waivedApprovals ?? []) {
    const label = w.citation ? `Waived in ${w.citation}` : 'Waived in the award terms'
    awardRules.push({
      id: `award-waiver-${w.ruleId}`,
      citation: w.citation ?? 'Award terms',
      covers: 'prior-approval',
      outcome: 'allowed',
      plain: w.note ?? `Prior approval required by ${w.ruleId} is waived under this award.`,
      overridesRuleId: w.ruleId,
    })
    overrides.set(logicalRuleId(w.ruleId), label)
  }

  if (terms.foreignTravelAllowed === false) {
    awardRules.push({
      id: 'award-no-foreign-travel',
      citation: 'Award terms',
      covers: 'travel',
      outcome: 'not-allowed',
      plain: 'Foreign travel is not allowed under this award.',
    })
  }

  for (const c of terms.dailyCaps ?? []) {
    awardRules.push({
      id: `award-cap-${c.id}`,
      citation: c.citation ?? 'Award terms',
      covers: c.label.toLowerCase(),
      outcome: c.outcome,
      plain: capPlain(c),
      limit: { amount: c.amount, unit: c.unit },
    })
  }

  for (const t of terms.customTerms ?? []) {
    const label = t.citation ? `Award terms (${t.citation})` : 'Award terms'
    awardRules.push({
      id: `award-term-${t.id}`,
      citation: t.citation ?? 'Award terms',
      covers: t.covers,
      outcome: t.outcome,
      plain: t.plain,
      ...(t.overridesRuleId ? { overridesRuleId: t.overridesRuleId } : {}),
    })
    if (t.overridesRuleId) overrides.set(logicalRuleId(t.overridesRuleId), label)
  }

  const setRules: EffectiveSharedRule[] = []
  const missingOnDate: { setId: string; setName: string }[] = []

  for (const set of RULE_SETS) {
    if (!ruleSetIds.includes(set.id)) continue
    const ver = ruleSetVersionOn(set, day)
    if (!ver) {
      missingOnDate.push({ setId: set.id, setName: set.name })
      continue
    }
    for (const rule of ver.rules) {
      const overriddenBy = overrides.get(logicalRuleId(rule.id))
      setRules.push({
        setId: set.id,
        setName: set.name,
        version: ver.version,
        rule,
        ...(overriddenBy ? { overriddenBy } : {}),
      })
    }
  }

  return { setRules, awardRules, missingOnDate }
}
