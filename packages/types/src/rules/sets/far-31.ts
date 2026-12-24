import type { RuleSet } from '../types'
import { ECFR_URL } from './shared'

export const far31: RuleSet = {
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
}
