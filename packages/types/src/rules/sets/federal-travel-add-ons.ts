import type { RuleEntry, RuleSet } from '../types'
import { ECFR_URL } from './shared'

const FLY_AMERICA_URL = 'https://uscode.house.gov/us/usc/119-142/t49/s40118/'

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

export const federalTravelAddOns: RuleSet = {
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
}
