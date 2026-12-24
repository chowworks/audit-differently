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

/** What is wrong with award terms a person entered, by field and row, in the screen's words. */
export interface AwardTermsProblems {
  adminCapPct?: string
  reportingForms?: string
  waivers: { ruleId?: string; citation?: string; note?: string }[]
  caps: { label?: string; amount?: string; unit?: string; citation?: string }[]
  custom: { plain?: string; citation?: string; covers?: string; overridesRuleId?: string }[]
  count: number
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
