import {
  type AwardTermCap,
  type AwardTermCustomRule,
  type AwardTermWaiver,
  type AwardTerms,
  type AwardTermsProblems,
  RULE_OUTCOMES,
  type RuleOutcome,
} from './types'

/**
 * The most characters each typed field of the award's terms keeps. cleanAwardTerms keeps no more, and
 * awardTermsProblems refuses more beside the field, so a clause is never cut short on save (#14 review).
 */
export const AWARD_TERM_LIMITS = {
  reportingForms: 300,
  waiverCitation: 120,
  waiverNote: 300,
  capLabel: 120,
  capUnit: 60,
  capCitation: 120,
  termPlain: 400,
  termCitation: 120,
  termCovers: 80,
  waiverRuleId: 120,
  termOverridesRuleId: 120,
} as const
const L = AWARD_TERM_LIMITS

const isBlank = (v: unknown): boolean =>
  v == null ||
  (typeof v === 'number' && Number.isNaN(v)) ||
  (typeof v === 'string' && v.trim() === '')

/**
 * Trimmed text, never cut short: what is too long is refused beside its field (awardTermsProblems), and an AI read
 * keeps the award's wording whole for the person to see flagged (#14 review). Only an id is cut (`max`).
 */
const cleanStr = (v: unknown, max?: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const t = max ? v.trim().slice(0, max) : v.trim()
  return t || undefined
}

/** Normalizes `AwardTerms` into a canonical object with empty defaults omitted so comparisons are deterministic. */
export function cleanAwardTerms(raw: unknown): AwardTerms {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const o = raw as Record<string, unknown>
  const out: AwardTerms = {}
  // Blank, spaces included, is no cap: Number('  ') is 0, which would be a 0% cap.
  if (!isBlank(o.adminCapPct)) {
    const n = Number(o.adminCapPct)
    if (Number.isFinite(n) && n >= 0 && n <= 100) out.adminCapPct = Math.round(n * 100) / 100
  }
  if (Array.isArray(o.waivedApprovals)) {
    const waivers: AwardTermWaiver[] = []
    for (const item of o.waivedApprovals.slice(0, 50)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const w = item as Record<string, unknown>
      const ruleId = cleanStr(w.ruleId)
      if (!ruleId) continue
      const citation = cleanStr(w.citation)
      const note = cleanStr(w.note)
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
      const label = cleanStr(c.label)
      // Number(null) and Number('') are 0: a cap with no amount is no cap, never a $0 one.
      const amount = isBlank(c.amount) ? NaN : Number(c.amount)
      const unit = cleanStr(c.unit) ?? 'USD per day'
      if (!label || !Number.isFinite(amount) || amount < 0 || amount >= 1e10) continue
      const id = cleanStr(c.id, 80) ?? `cap-${idx + 1}`
      const citation = cleanStr(c.citation)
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
  const forms = cleanStr(o.reportingForms)
  if (forms) out.reportingForms = forms
  if (Array.isArray(o.customTerms)) {
    const terms: AwardTermCustomRule[] = []
    for (const [idx, item] of o.customTerms.slice(0, 50).entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const t = item as Record<string, unknown>
      const plain = cleanStr(t.plain)
      if (!plain) continue
      const id = cleanStr(t.id, 80) ?? `term-${idx + 1}`
      const citation = cleanStr(t.citation)
      const covers = cleanStr(t.covers) ?? 'general'
      const outcome =
        typeof t.outcome === 'string' && (RULE_OUTCOMES as readonly string[]).includes(t.outcome)
          ? (t.outcome as RuleOutcome)
          : 'needs-proof'
      const overridesRuleId = cleanStr(t.overridesRuleId)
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

/** "Keep it to 400 characters (this is 412)" when typed text is longer than its field keeps, else undefined. */
const tooLong = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim().length > max
    ? `Keep it to ${max} characters (this is ${v.trim().length})`
    : undefined

/**
 * The award terms cleanAwardTerms would drop or cut short without a word: a cap with no label or amount, a term with
 * no rule, an administrative cap outside 0 to 100, text longer than its field keeps (AWARD_TERM_LIMITS). A form says each beside its field and the API refuses them, so nothing a
 * person typed is lost on save. A row with nothing typed in it is no problem: it is left out.
 */
export function awardTermsProblems(raw: unknown): AwardTermsProblems {
  const out: AwardTermsProblems = { waivers: [], caps: [], custom: [], count: 0 }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const o = raw as Record<string, unknown>
  if (!isBlank(o.adminCapPct)) {
    const n = Number(o.adminCapPct)
    if (!Number.isFinite(n) || n < 0 || n > 100)
      out.adminCapPct = 'Enter a percentage from 0 to 100'
  }
  const forms = tooLong(o.reportingForms, L.reportingForms)
  if (forms) out.reportingForms = forms
  const rows = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v)
      ? v.map((x) =>
          x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
        )
      : []
  // Only what a row has: a field it doesn't have is left out, so a row with no problem is {}.
  const pick = <T extends object>(row: T): T =>
    Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T
  for (const w of rows(o.waivedApprovals))
    out.waivers.push(
      pick({
        // The waiver's name can't be edited, only unticked: say what to do instead.
        ruleId: tooLong(w.ruleId, L.waiverRuleId)
          ? 'Too long to keep as a waiver: untick it and add it as an award term'
          : undefined,
        citation: tooLong(w.citation, L.waiverCitation),
        note: tooLong(w.note, L.waiverNote),
      })
    )
  for (const c of rows(o.dailyCaps)) {
    const row: AwardTermsProblems['caps'][number] = {}
    if (!isBlank(c.label) || !isBlank(c.amount) || !isBlank(c.citation)) {
      if (isBlank(c.label)) row.label = 'Say what it caps'
      const n = Number(c.amount)
      if (isBlank(c.amount)) row.amount = 'Enter the most it may be ($0 or more)'
      else if (!Number.isFinite(n) || n < 0 || n >= 1e10)
        row.amount = 'Enter an amount of $0 or more'
    }
    out.caps.push(
      pick({
        ...row,
        label: row.label ?? tooLong(c.label, L.capLabel),
        unit: tooLong(c.unit, L.capUnit),
        citation: tooLong(c.citation, L.capCitation),
      })
    )
  }
  for (const t of rows(o.customTerms)) {
    const row: AwardTermsProblems['custom'][number] = {}
    if (
      isBlank(t.plain) &&
      (!isBlank(t.citation) || !isBlank(t.covers) || !isBlank(t.overridesRuleId))
    )
      row.plain = 'Write the rule in one plain sentence'
    out.custom.push(
      pick({
        plain: row.plain ?? tooLong(t.plain, L.termPlain),
        citation: tooLong(t.citation, L.termCitation),
        covers: tooLong(t.covers, L.termCovers),
        overridesRuleId: tooLong(t.overridesRuleId, L.termOverridesRuleId),
      })
    )
  }
  const filled = (row: object) => Object.values(row).filter(Boolean).length
  out.count =
    (out.adminCapPct ? 1 : 0) +
    (out.reportingForms ? 1 : 0) +
    [...out.waivers, ...out.caps, ...out.custom].reduce((n, r) => n + filled(r), 0)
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
