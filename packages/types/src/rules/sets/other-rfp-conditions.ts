import type { RuleEntry, RuleSet } from '../types'
import { DE_CH69_SC1_URL } from './shared'

const DE_CH69_SC4_URL = 'https://delcode.delaware.gov/title29/c069/sc04/index.html'

const DE_AUTO_URL = 'https://delcode.delaware.gov/title21/c021/sc01/index.html'

const DE_EO49_URL = 'https://archivesfiles.delaware.gov/Executive-Orders/Carney/Carney_EO049.pdf'

const DE_EO22_URL = 'https://governor.delaware.gov/executive-orders/executive-order-22/'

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
      'A public works contract to which the State or a subdivision is a party, paid in part with state-appropriated funds and employing mechanics or laborers, must set prevailing wages and require weekly sworn payroll reports when it, or all the contracts relating to the same project together, exceed $500,000 for new construction or $45,000 for alteration or repair.',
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

export const otherRfpConditions: RuleSet = {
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
}
