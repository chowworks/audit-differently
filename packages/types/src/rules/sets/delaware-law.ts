import type { RuleSet } from '../types'
import { DE_CH69_SC1_URL } from './shared'

const DE_CH69_SC3_URL = 'https://delcode.delaware.gov/title29/c069/sc03/index.html'

const DE_CH69_SC6_URL = 'https://delcode.delaware.gov/title29/c069/sc06/index.html'

const DE_CH100_URL = 'https://delcode.delaware.gov/title29/c100/index.html'

export const delawareLaw: RuleSet = {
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
}
