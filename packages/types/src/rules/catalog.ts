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

/** A citation's section and paragraph levels, each level a [from, to] range: "2 CFR § 200.439(b)(1)-(3)" ->
 * { section: '200.439', paras: [['b','b'], ['1','3']] }. Null when the text cites no section. */
function citationParts(text: string): { section: string; paras: [string, string][] } | null {
  const t = text.toLowerCase().replace(/§/g, '').replace(/\s+/g, '')
  // Digits and section ranges are bounded, so a long string of digits can't make the match crawl.
  const m =
    /(\d{1,6}(?:-\d{1,6})?\.\d{1,6}(?:-\d{1,6}(?:\.\d{1,6})?){0,4})((?:\([a-z0-9]+\)(?:-\([a-z0-9]+\))?)*)/.exec(
      t
    )
  if (!m) return null
  const paras = [...m[2].matchAll(/\(([a-z0-9]+)\)(?:-\(([a-z0-9]+)\))?/g)].map(
    (p) => [p[1], p[2] ?? p[1]] as [string, string]
  )
  return { section: m[1], paras }
}

/** Whether a cited section and paragraphs fall within a rule's citation; a citation of the whole section does. */
function withinCitation(
  rule: { section: string; paras: [string, string][] },
  cited: { section: string; paras: [string, string][] }
): boolean {
  if (rule.section !== cited.section) {
    // A range of sections, as "301-10.132-301-10.136".
    const range = /^(.+)\.(\d+)-\1\.(\d+)$/.exec(rule.section)
    const one = /^(.+)\.(\d+)$/.exec(cited.section)
    if (!range || !one || one[1] !== range[1]) return false
    const n = Number(one[2])
    return n >= Number(range[2]) && n <= Number(range[3])
  }
  for (let i = 0; i < Math.min(rule.paras.length, cited.paras.length); i++) {
    const [from, to] = rule.paras[i]
    const want = cited.paras[i][0]
    if (from === to) {
      if (want !== from) return false
      continue
    }
    const numeric = [from, to, want].every((v) => /^\d+$/.test(v))
    if (
      numeric
        ? Number(want) < Number(from) || Number(want) > Number(to)
        : want !== from && want !== to
    )
      return false
  }
  return true
}

/**
 * The canonical prior-approval rule id for a waiver the award names: its own id when it is one, else the rule whose
 * citation the waiver's id or citation falls within, by section and paragraph ("2 CFR § 200.439(b)(2)" ->
 * "200.439-equipment-approval"; "200.439(b)(7)" is no such rule). Null when it names none.
 */
export function resolvePriorApprovalId(ruleId: string, citation?: string): string | null {
  const rules = priorApprovalRules()
  const byId = rules.find((r) => r.id === ruleId || logicalRuleId(r.id) === logicalRuleId(ruleId))
  if (byId) return byId.id
  for (const text of [ruleId, citation]) {
    const cited = text ? citationParts(text) : null
    if (!cited) continue
    const hit = rules.find((r) => {
      const own = citationParts(r.citation)
      return own !== null && withinCitation(own, cited)
    })
    if (hit) return hit.id
  }
  return null
}

/** The version of a rule set in force on a day (yyyy-mm-dd): the latest one that has taken effect by then, or null. */
export function ruleSetVersionOn(set: RuleSet, day: string): RuleSetVersion | null {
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
