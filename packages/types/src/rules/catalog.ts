import { delawareLaw } from './sets/delaware-law'
import { dolAdditions } from './sets/dol-additions'
import { far31 } from './sets/far-31'
import { federalCostPrinciples } from './sets/federal-cost-principles'
import { federalTravelAddOns } from './sets/federal-travel-add-ons'
import { otherRfpConditions } from './sets/other-rfp-conditions'
import { wioaAdmin } from './sets/wioa-admin'
import type { RuleSet, RuleSetVersion } from './types'

/** The shared rule sets, in #14's order. One file each under `sets/`. */
export const RULE_SETS: RuleSet[] = [
  federalCostPrinciples,
  dolAdditions,
  wioaAdmin,
  far31,
  federalTravelAddOns,
  delawareLaw,
  otherRfpConditions,
]

export const RULE_SET_IDS: readonly string[] = RULE_SETS.map((s) => s.id)

export function ruleSetById(id: string): RuleSet | undefined {
  return RULE_SETS.find((s) => s.id === id)
}

/**
 * A rule's identity without its version: `fly-america-ftr-2026-07`, `fly-america-ftr-2025-12` are the same rule in
 * two versions, as are `de-6960-prevailing-wage-2021` and `-2026`, so an award's waiver or override saved against one
 * still applies on the other's dates (#14). A version suffix is a year, or a year and month, at the end of the id.
 */
export function logicalRuleId(id: string): string {
  return id.replace(/-\d{4}(?:-\d{2})?$/, '')
}

type CitationParts = { title: string | null; section: string; paras: [string, string][] }

// Digits and section ranges are bounded, so a long string of digits can't make the match crawl.
const SECTION = String.raw`(\d{1,6}(?:-\d{1,6})?\.\d{1,6}(?:-\d{1,6}(?:\.\d{1,6})?){0,4})((?:\([a-z0-9]+\)(?:-\([a-z0-9]+\))?)*)`
const WITH_TITLE = new RegExp(String.raw`(\d{1,3})c\.?f\.?r\.?` + SECTION)
const BARE = new RegExp(SECTION)

/**
 * A citation's CFR title, section and paragraph levels, each level a [from, to] range: "2 CFR § 200.439(b)(1)-(3)" ->
 * { title: '2', section: '200.439', paras: [['b','b'], ['1','3']] }. A "<title> CFR <section>" is read first, so the
 * award's own numbering ("Section 2.3; 2 CFR 200.439") is not taken for the regulation. Null when it cites no section.
 */
function citationParts(text: string): CitationParts | null {
  const t = text.toLowerCase().replace(/§/g, '').replace(/\s+/g, '')
  const titled = WITH_TITLE.exec(t)
  const m = titled ? titled.slice(1) : BARE.exec(t)?.slice(1)
  if (!m) return null
  const [title, section, rest] = titled ? m : [null, m[0], m[1]]
  const paras = [...(rest ?? '').matchAll(/\(([a-z0-9]+)\)(?:-\(([a-z0-9]+)\))?/g)].map(
    (p) => [p[1], p[2] ?? p[1]] as [string, string]
  )
  return { title, section, paras }
}

/**
 * Whether a citation covers the whole of a rule's citation: every section and paragraph the rule cites. A citation of
 * part of a rule ("200.439(b)(2)" of a rule citing (b)(1)-(3), one section of a rule citing a range) does not, so a
 * waiver of part never waives the rest (#14 review). A citation of the whole section covers every rule in it.
 */
function coversCitation(cited: CitationParts, rule: CitationParts): boolean {
  // "20 CFR 200.439" is not 2 CFR 200.439.
  if (cited.title && rule.title && cited.title !== rule.title) return false
  if (cited.section !== rule.section) {
    // A range of sections cited, as "301-10.132-301-10.136", covers a rule citing one section inside it.
    const range = /^(.+)\.(\d+)-\1\.(\d+)$/.exec(cited.section)
    const one = /^(.+)\.(\d+)$/.exec(rule.section)
    if (!range || !one || one[1] !== range[1]) return false
    const n = Number(one[2])
    if (n < Number(range[2]) || n > Number(range[3])) return false
  }
  for (let i = 0; i < cited.paras.length; i++) {
    // The rule cites the whole of this level, the citation only part of it.
    if (i >= rule.paras.length) return false
    const [from, to] = cited.paras[i]
    const inside = (v: string) =>
      [from, to, v].every((x) => /^\d+$/.test(x))
        ? Number(v) >= Number(from) && Number(v) <= Number(to)
        : v >= from && v <= to
    if (!inside(rule.paras[i][0]) || !inside(rule.paras[i][1])) return false
  }
  return true
}

/**
 * The canonical prior-approval rule id for a waiver the award names: its own id when it is one, else the rule whose
 * citation the waiver's id or citation covers whole, by section and paragraph ("2 CFR § 200.439" or "200.439(b)" ->
 * "200.439-equipment-approval"). A citation of only part of a rule ("200.439(b)(2)") names none. Null when it names
 * none: the waiver is kept as written for a person to keep or remove.
 */
export function resolvePriorApprovalId(ruleId: string, citation?: string): string | null {
  const rules = priorApprovalRules()
  const byId = rules.find((r) => r.id === ruleId || logicalRuleId(r.id) === logicalRuleId(ruleId))
  if (byId) return byId.id
  // The id of a shared rule that needs no approval (a not-allowed rule) names that rule: never read it as a citation.
  const sharedId = RULE_SETS.some((s) =>
    s.versions.some((v) => v.rules.some((r) => logicalRuleId(r.id) === logicalRuleId(ruleId)))
  )
  for (const text of sharedId ? [citation] : [ruleId, citation]) {
    const cited = text ? citationParts(text) : null
    if (!cited) continue
    const hit = rules.find((r) => {
      const own = citationParts(r.citation)
      return own !== null && coversCitation(cited, own)
    })
    if (hit) return hit.id
  }
  return null
}

/** The version of a rule set in force on a day (yyyy-mm-dd): the latest one that has taken effect by then, or null. */
export function ruleSetVersionOn(set: RuleSet, day: string): RuleSetVersion | null {
  // A whole day only: "2026-07" compares before "2026-07-01" and would pick the version before.
  if (!/^\d{4}-\d{2}-\d{2}/.test(day)) return null
  day = day.slice(0, 10)
  let found: RuleSetVersion | null = null
  for (const v of set.versions) {
    if (v.effectiveFrom <= day && (!found || v.effectiveFrom > found.effectiveFrom)) found = v
  }
  return found
}

/** True once a rule set has reached or passed its scheduled update date (`updateDue`). */
export function isRuleSetDue(set: RuleSet, day: string): boolean {
  return set.updateDue !== null && day >= set.updateDue
}

/**
 * Rules tagged needs-approval that define who approves or how far ahead to ask (not a cost an award can waive).
 * Checked against 2 CFR 2900.10 and 2900.16, 20 CFR 683.200(b)(2) on 2026-12-21.
 */
const APPROVAL_PROCESS_RULE_IDS = new Set([
  '2900.16-grant-officer-only',
  '2900.10-thirty-days',
  '683.200-governor-approval',
])

/** Every regulatory rule across the shared sets that requires prior written approval (what an award's own terms may waive). */
export function priorApprovalRules(): {
  id: string
  citation: string
  setId: string
  setName: string
  plain: string
}[] {
  const seen = new Set<string>()
  const out: { id: string; citation: string; setId: string; setName: string; plain: string }[] = []
  for (const set of RULE_SETS) {
    const latest = set.versions[set.versions.length - 1]
    if (!latest) continue
    for (const r of latest.rules) {
      if (r.outcome !== 'needs-approval' || seen.has(r.id) || APPROVAL_PROCESS_RULE_IDS.has(r.id))
        continue
      seen.add(r.id)
      out.push({ id: r.id, citation: r.citation, setId: set.id, setName: set.name, plain: r.plain })
    }
  }
  return out
}
