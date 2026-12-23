import type { RuleSet } from '../types'
import { ECFR_URL } from './shared'

export const wioaAdmin: RuleSet = {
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
            'Local-area administrative spending under WIOA formula grants is limited to 10% of the local area’s adult, dislocated worker and youth allocation (at State level, 5% of the State’s adult, dislocated worker and youth allotments), and limits on discretionary grants are set in the grant agreement.',
          url: ECFR_URL('20', '683.205'),
          limit: {
            amount: 10,
            unit: '% of the local allocation (State level: 5% of the State’s allotments)',
          },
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
          citation: '20 CFR 683.215(a), (c)(1), (c)(4)',
          covers: 'admin',
          outcome: 'needs-proof',
          plain:
            'Costs of subrecipients and contractors are program costs, except an award that is solely for administrative functions, which counts as administration, and except the subrecipients 683.215(a) names (local grant subrecipients and local fiscal agents among them), whose administrative costs count against the admin limit.',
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
}
