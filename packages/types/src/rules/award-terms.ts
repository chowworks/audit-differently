import {
  type AwardTermCap,
  type AwardTermCustomRule,
  type AwardTermWaiver,
  type AwardTerms,
  type AwardTermsProblems,
  RULE_OUTCOMES,
  type RuleOutcome,
} from './types'

const isBlank = (v: unknown): boolean =>
  v == null ||
  (typeof v === 'number' && Number.isNaN(v)) ||
  (typeof v === 'string' && v.trim() === '')

const cleanStr = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const t = v.trim().slice(0, max)
  return t || undefined
}

/** Normalizes `AwardTerms` into a canonical object with empty defaults omitted so comparisons are deterministic. */
export function cleanAwardTerms(raw: unknown): AwardTerms {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const o = raw as Record<string, unknown>
  const out: AwardTerms = {}
  if (o.adminCapPct != null && o.adminCapPct !== '') {
    const n = Number(o.adminCapPct)
    if (Number.isFinite(n) && n >= 0 && n <= 100) out.adminCapPct = Math.round(n * 100) / 100
  }
  if (Array.isArray(o.waivedApprovals)) {
    const waivers: AwardTermWaiver[] = []
    for (const item of o.waivedApprovals.slice(0, 50)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const w = item as Record<string, unknown>
      const ruleId = cleanStr(w.ruleId, 120)
      if (!ruleId) continue
      const citation = cleanStr(w.citation, 120)
      const note = cleanStr(w.note, 300)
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
      const label = cleanStr(c.label, 120)
      // Number(null) and Number('') are 0: a cap with no amount is no cap, never a $0 one.
      const amount = isBlank(c.amount) ? NaN : Number(c.amount)
      const unit = cleanStr(c.unit, 60) ?? 'USD per day'
      if (!label || !Number.isFinite(amount) || amount < 0 || amount >= 1e10) continue
      const id = cleanStr(c.id, 80) ?? `cap-${idx + 1}`
      const citation = cleanStr(c.citation, 120)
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
  const forms = cleanStr(o.reportingForms, 300)
  if (forms) out.reportingForms = forms
  if (Array.isArray(o.customTerms)) {
    const terms: AwardTermCustomRule[] = []
    for (const [idx, item] of o.customTerms.slice(0, 50).entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const t = item as Record<string, unknown>
      const plain = cleanStr(t.plain, 400)
      if (!plain) continue
      const id = cleanStr(t.id, 80) ?? `term-${idx + 1}`
      const citation = cleanStr(t.citation, 120)
      const covers = cleanStr(t.covers, 80) ?? 'general'
      const outcome =
        typeof t.outcome === 'string' && (RULE_OUTCOMES as readonly string[]).includes(t.outcome)
          ? (t.outcome as RuleOutcome)
          : 'needs-proof'
      const overridesRuleId = cleanStr(t.overridesRuleId, 120)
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

/**
 * The award terms cleanAwardTerms would drop without a word: a cap with no label or amount, a term with no rule, an
 * administrative cap outside 0 to 100. A form says each beside its field and the API refuses them, so nothing a
 * person typed is lost on save. A row with nothing typed in it is no problem: it is left out.
 */
export function awardTermsProblems(raw: unknown): AwardTermsProblems {
  const out: AwardTermsProblems = { caps: [], custom: [], count: 0 }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const o = raw as Record<string, unknown>
  if (!isBlank(o.adminCapPct)) {
    const n = Number(o.adminCapPct)
    if (!Number.isFinite(n) || n < 0 || n > 100)
      out.adminCapPct = 'Enter a percentage from 0 to 100'
  }
  const rows = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v)
      ? v.map((x) =>
          x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
        )
      : []
  for (const c of rows(o.dailyCaps)) {
    const row: AwardTermsProblems['caps'][number] = {}
    if (!isBlank(c.label) || !isBlank(c.amount) || !isBlank(c.citation)) {
      if (isBlank(c.label)) row.label = 'Say what it caps'
      const n = Number(c.amount)
      if (isBlank(c.amount)) row.amount = 'Enter the most it may be ($0 or more)'
      else if (!Number.isFinite(n) || n < 0 || n >= 1e10)
        row.amount = 'Enter an amount of $0 or more'
    }
    out.caps.push(row)
  }
  for (const t of rows(o.customTerms)) {
    const row: AwardTermsProblems['custom'][number] = {}
    if (
      isBlank(t.plain) &&
      (!isBlank(t.citation) || !isBlank(t.covers) || !isBlank(t.overridesRuleId))
    )
      row.plain = 'Write the rule in one plain sentence'
    out.custom.push(row)
  }
  out.count =
    (out.adminCapPct ? 1 : 0) +
    out.caps.reduce((n, r) => n + (r.label ? 1 : 0) + (r.amount ? 1 : 0), 0) +
    out.custom.reduce((n, r) => n + (r.plain ? 1 : 0), 0)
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
