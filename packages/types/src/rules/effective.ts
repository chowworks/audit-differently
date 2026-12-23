import { cleanAwardTerms } from './award-terms'
import { RULE_SETS, logicalRuleId, ruleSetVersionOn } from './catalog'
import type { AwardTermCap, AwardTerms, EffectiveAwardRule, EffectiveSharedRule } from './types'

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
