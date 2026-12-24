import type { RuleSet } from '../types'
import { ECFR_URL } from './shared'

export const dolAdditions: RuleSet = {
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
}
