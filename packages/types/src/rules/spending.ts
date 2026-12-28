import { logicalRuleId } from './catalog'
import type { EffectiveAwardRule, EffectiveSharedRule, RuleOutcome } from './types'

/**
 * What kind of spending an expense is (#116): read from its QuickBooks name, or chosen by a person on the QuickBooks
 * names list. The cost rules are matched to an expense through it. The same for every engagement of a workspace.
 */
export const SPENDING_KINDS = [
  'consultants',
  'travel',
  'mileage',
  'conferences',
  'equipment',
  'supplies',
  'participant-support',
  'food-entertainment',
  'insurance',
  'admin',
  'other',
] as const
export type SpendingKind = (typeof SPENDING_KINDS)[number]

export const SPENDING_KIND_LABELS: Record<SpendingKind, string> = {
  consultants: 'Consultants and professional services',
  travel: 'Travel',
  mileage: 'Travel: mileage',
  conferences: 'Conferences',
  equipment: 'Equipment',
  supplies: 'Supplies',
  'participant-support': 'Participant support',
  'food-entertainment': 'Food and entertainment',
  insurance: 'Insurance',
  admin: 'Administration',
  other: 'Other: no cost rule',
}

/**
 * Which rules each kind is checked against, by the rules' own `covers` words (the rule sets stay as written; owner's
 * decision, 2026-12-24). A word matches a rule's `covers` exactly, or its start before a bracket ("mileage (motorcycle)").
 * Rules that cover every purchase (procurement, records, subawards) are no kind of spending and raise no check.
 */
export const KIND_COVERS: Record<SpendingKind, readonly string[]> = {
  consultants: ['professional-services'],
  travel: ['travel'],
  mileage: ['travel', 'mileage'],
  conferences: ['conferences'],
  equipment: ['equipment'],
  supplies: [],
  'participant-support': [],
  'food-entertainment': [],
  insurance: ['insurance'],
  admin: ['admin'],
  other: [],
}

/**
 * The words that say a kind, sure ones only: a name that says none, or says two kinds, is asked about, never guessed
 * (owner's decision, 2026-12-24). Earlier entries win only where one kind's words contain another's (mileage is travel).
 */
const KIND_WORDS: [SpendingKind, RegExp][] = [
  ['mileage', /\bmileage\b/],
  ['conferences', /\bconferences?\b|\bregistration fees?\b/],
  ['travel', /\btravel\b|\bairfare\b|\blodging\b|\bhotels?\b|\bper diem\b/],
  ['consultants', /\bconsult(ant|ants|ing)\b|\bprofessional (services|fees)\b/],
  ['equipment', /\bequipment\b/],
  ['supplies', /\bsupplies\b/],
  ['participant-support', /\bparticipant support\b|\bstipends?\b/],
  ['food-entertainment', /\bmeals?\b|\bcatering\b|\bentertainment\b/],
  ['insurance', /\binsurance\b/],
  ['admin', /\badministrative\b|\badministration\b|\bindirect\b/],
]

/** Kinds whose words a broader kind's words also catch: the narrower one stands (Travel:Mileage is mileage). */
const NARROWER: Partial<Record<SpendingKind, SpendingKind>> = {
  mileage: 'travel',
  conferences: 'travel',
}

function kindsIn(text: string): SpendingKind[] {
  const t = text.toLowerCase()
  const found = KIND_WORDS.filter(([, re]) => re.test(t)).map(([k]) => k)
  return found.filter((k) => !found.some((n) => NARROWER[n] === k))
}

/**
 * The kind a QuickBooks name says, or null when it says none or two. A name written with its parents ("6400
 * Travel:Mileage") is read by its own part first, then whole, as the names list looks names up.
 */
export function kindFromName(name: string | null | undefined): SpendingKind | null {
  if (!name) return null
  const own = name.split(':').pop() ?? name
  for (const text of own === name ? [name] : [own, name]) {
    const kinds = kindsIn(text)
    if (kinds.length === 1) return kinds[0]
    if (kinds.length > 1) return null
  }
  return null
}

const coversMatch = (covers: string, word: string) => {
  const c = covers.toLowerCase()
  return c === word || c.startsWith(`${word} (`)
}

/** One rule that applies to an expense, award terms and rule sets alike. */
export interface CostRule {
  id: string
  citation: string
  outcome: RuleOutcome
  plain: string
  limit?: { amount: number; unit: string }
  /** 'award' for the engagement's own terms, else the rule set's name. */
  from: string
  /** The award term that overrides this rule and wins, when one does. */
  overriddenBy?: string
}

const STRICTNESS: RuleOutcome[] = ['not-allowed', 'needs-approval', 'needs-proof', 'allowed']

/**
 * The rules an expense of `kind` is checked against, strictest first. A rule the award overrides is left out (the
 * award's term stands in its place), and an award term whose `covers` is its own label (a daily cap, a custom term)
 * is matched by reading that label as a name. `raises` is false when every rule left is Allowed: no check, only the
 * green "Allowed by the award" note where the award waived something.
 */
/** Award terms that are "not allowed" only in a case the app can't see on an expense: travel abroad. */
const AWARD_CONDITIONS = new Set(['award-no-foreign-travel'])

type Labelled = Pick<CostRule, 'outcome' | 'from'> & Partial<Pick<CostRule, 'id' | 'limit'>>

/**
 * The outcome a rule counts as for the check's label (#116; owner's decisions, 2026-12-24 and 2026-12-28). A "not
 * allowed" that names a case the app can't see on an expense counts as something to confirm, "Needs more proof": a
 * shared rule set's (dependents' travel, a fare above economy), a limit's (the admin cap, a daily cap: only the amount
 * over it is not allowed) and the award's ban on travel abroad. Only an award term that bans the kind outright stays
 * "Not allowed".
 */
export const labelOutcome = (r: Labelled): RuleOutcome =>
  r.outcome === 'not-allowed' && (r.from !== 'award' || r.limit || AWARD_CONDITIONS.has(r.id ?? ''))
    ? 'needs-proof'
    : r.outcome

/** The check's label: the strictest outcome its rules count as (`labelOutcome`); null when only Allowed rules apply. */
export function costLabel(rules: Labelled[]): Exclude<RuleOutcome, 'allowed'> | null {
  const outs = rules
    .map(labelOutcome)
    .filter((o): o is Exclude<RuleOutcome, 'allowed'> => o !== 'allowed')
    .sort((a, b) => STRICTNESS.indexOf(a) - STRICTNESS.indexOf(b))
  return outs[0] ?? null
}

export function costRulesFor(
  kind: SpendingKind,
  rules: { setRules: EffectiveSharedRule[]; awardRules: EffectiveAwardRule[] }
): {
  rules: CostRule[]
  raises: boolean
  strictest: RuleOutcome | null
  waived: CostRule[]
  overridden: CostRule[]
} {
  const words = KIND_COVERS[kind]
  const ofKind = (covers: string) =>
    words.some((w) => coversMatch(covers, w)) || kindFromName(covers) === kind
  // The shared rules of this kind, by logical id: an award term that replaces one of them is this kind's too, whatever
  // its own "covers" says ("Capital purchases" replacing the equipment rule).
  const setIdsOfKind = new Set(
    rules.setRules
      .filter((s) => words.some((w) => coversMatch(s.rule.covers, w)))
      .map((s) => logicalRuleId(s.rule.id))
  )
  const award: CostRule[] = rules.awardRules
    .filter((r) =>
      r.covers === 'prior-approval'
        ? false
        : ofKind(r.covers) ||
          (!!r.overridesRuleId && setIdsOfKind.has(logicalRuleId(r.overridesRuleId)))
    )
    .map((r) => ({
      id: r.id,
      citation: r.citation,
      outcome: r.outcome,
      plain: r.plain,
      ...(r.limit ? { limit: r.limit } : {}),
      from: 'award',
    }))
  const set: CostRule[] = rules.setRules
    .filter((s) => words.some((w) => coversMatch(s.rule.covers, w)))
    .map((s) => ({
      id: s.rule.id,
      citation: s.rule.citation,
      outcome: s.rule.outcome,
      plain: s.rule.plain,
      ...(s.rule.limit ? { limit: s.rule.limit } : {}),
      from: s.setName,
      ...(s.overriddenBy ? { overriddenBy: s.overriddenBy } : {}),
    }))
  // A waived prior approval belongs to the rule it waives: shown when that rule is one of this kind's.
  const waivedIds = new Set(set.filter((r) => r.overriddenBy).map((r) => logicalRuleId(r.id)))
  const waived: CostRule[] = rules.awardRules
    .filter(
      (r) =>
        r.covers === 'prior-approval' &&
        r.overridesRuleId &&
        waivedIds.has(logicalRuleId(r.overridesRuleId))
    )
    .map((r) => ({
      id: r.id,
      citation: r.citation,
      outcome: r.outcome,
      plain: r.plain,
      from: 'award',
    }))
  const standing = [...award, ...set.filter((r) => !r.overriddenBy)].sort(
    (a, b) => STRICTNESS.indexOf(a.outcome) - STRICTNESS.indexOf(b.outcome)
  )
  const raising = standing.filter((r) => r.outcome !== 'allowed')
  return {
    rules: standing,
    raises: raising.length > 0,
    strictest: costLabel(standing),
    waived,
    // The regulations the award replaces, shown beside the award's term (the award wins and both show), never counted.
    overridden: set.filter((r) => r.overriddenBy),
  }
}
