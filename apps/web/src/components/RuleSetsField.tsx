import { Link } from 'react-router-dom'
import {
  RULE_OUTCOMES,
  RULE_OUTCOME_DESCRIPTIONS,
  RULE_OUTCOME_LABELS,
  RULE_SETS,
  cleanAwardTerms,
  priorApprovalRules,
  type AwardTermCap,
  type AwardTermCustomRule,
  type AwardTerms,
  type RuleOutcome,
} from '@ad/types'
import { MultiSelect, type MultiOption } from '@/components/MultiSelect'
import { Button, Field, inputClass } from '@/components/ui'
import { money } from '@/lib/format'

const RULE_SET_OPTIONS: MultiOption[] = RULE_SETS.map((s) => ({
  value: s.id,
  label: `${s.number}. ${s.name}`,
}))

const PRIOR_OPTIONS: MultiOption[] = priorApprovalRules().map((r) => ({
  value: r.id,
  label: `${r.citation} — ${r.plain}`,
}))

export function ruleSetLabel(id: string): string {
  const s = RULE_SETS.find((x) => x.id === id)
  return s ? `${s.number}. ${s.name}` : id
}

/** Short plain-English list of what Rule set 7 holds on an engagement, for summary rows. */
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
  if (t.dailyCaps?.length) {
    for (const c of t.dailyCaps)
      parts.push(`${c.label}: ${money(c.amount)}${c.unit ? ` ${c.unit}` : ''}`)
  }
  if (t.customTerms?.length) {
    const n = t.customTerms.length
    parts.push(`${n} custom ${n === 1 ? 'term' : 'terms'}`)
  }
  return parts
}

/**
 * Picks which shared rule sets (1–6, 8) apply to an engagement and edits Rule set 7 (the award's own terms).
 * Kept compact: core Set 7 terms sit directly below the picker, and waivers / dollar caps / custom terms sit
 * in a collapsible details section (open whenever any are entered).
 */
export function RuleSetsField({
  ruleSets,
  onRuleSets,
  awardTerms,
  onAwardTerms,
  aiSuggested,
  disabled,
}: {
  ruleSets: string[]
  onRuleSets: (next: string[]) => void
  awardTerms: AwardTerms
  onAwardTerms: (next: AwardTerms) => void
  aiSuggested?: boolean
  disabled?: boolean
}) {
  const waived = awardTerms.waivedApprovals ?? []
  const caps = awardTerms.dailyCaps ?? []
  const custom = awardTerms.customTerms ?? []
  const hasExtras = waived.length > 0 || caps.length > 0 || custom.length > 0

  const selectedSharedRules = RULE_SETS.filter((s) => ruleSets.includes(s.id)).flatMap((s) => {
    const latest = s.versions[s.versions.length - 1]
    return latest ? latest.rules : []
  })

  // A waiver the award names but no shared rule carries (e.g. one saved from an API call) is still offered, so it can be unticked.
  const waivedOptions = [
    ...PRIOR_OPTIONS,
    ...waived
      .filter((w) => !PRIOR_OPTIONS.some((o) => o.value === w.ruleId))
      .map((w) => ({ value: w.ruleId, label: `${w.citation || w.ruleId} (not a shared rule)` })),
  ]

  const setWaivedIds = (ids: string[]) => {
    const next = ids.map(
      (id) => waived.find((w) => w.ruleId === id) ?? { ruleId: id, citation: '', note: '' }
    )
    onAwardTerms({ ...awardTerms, waivedApprovals: next })
  }

  const updateWaived = (ruleId: string, patch: { citation?: string; note?: string }) =>
    onAwardTerms({
      ...awardTerms,
      waivedApprovals: waived.map((w) => (w.ruleId === ruleId ? { ...w, ...patch } : w)),
    })

  const updateCap = (index: number, patch: Partial<AwardTermCap>) =>
    onAwardTerms({
      ...awardTerms,
      dailyCaps: caps.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    })

  const addCap = () =>
    onAwardTerms({
      ...awardTerms,
      dailyCaps: [
        ...caps,
        {
          id: `cap-${caps.length + 1}-${Date.now().toString(36)}`,
          label: '',
          amount: 0,
          unit: 'per day',
          citation: '',
          outcome: 'needs-approval',
        },
      ],
    })

  const removeCap = (index: number) =>
    onAwardTerms({ ...awardTerms, dailyCaps: caps.filter((_, i) => i !== index) })

  const updateCustom = (index: number, patch: Partial<AwardTermCustomRule>) =>
    onAwardTerms({
      ...awardTerms,
      customTerms: custom.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    })

  const addCustom = () =>
    onAwardTerms({
      ...awardTerms,
      customTerms: [
        ...custom,
        {
          id: `custom-${custom.length + 1}-${Date.now().toString(36)}`,
          citation: '',
          covers: '',
          outcome: 'needs-approval',
          plain: '',
        },
      ],
    })

  const removeCustom = (index: number) =>
    onAwardTerms({ ...awardTerms, customTerms: custom.filter((_, i) => i !== index) })

  return (
    <div className="grid gap-4 sm:col-span-2">
      {aiSuggested && (
        <p className="text-xs font-semibold text-[#6b3fa0]">
          ✨ Suggested from your uploaded award/contract documents — confirm or adjust below.
        </p>
      )}
      <div className="ad-field">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span>Applicable rule sets (regulations & RFP conditions)</span>
          <Link to="/rules" target="_blank" className="text-xs font-semibold underline">
            Browse all rule sets
          </Link>
        </span>
        <MultiSelect
          label="Applicable rule sets"
          options={RULE_SET_OPTIONS}
          value={ruleSets}
          onChange={onRuleSets}
          placeholder="Choose the rule sets that apply to this award"
          disabled={disabled}
        />
        <small>
          Rule sets 1–6 and 8 come from the regulations. Leave blank if only the award’s own terms
          apply.
        </small>
      </div>

      <div className="rounded-lg border border-line bg-surface-alt p-3.5">
        <p className="text-sm font-bold text-navy">The award’s own terms</p>
        <p className="mt-0.5 text-xs text-soft">
          What your award letter or signed contract states for this engagement. Where these differ
          from shared regulations, the award’s own terms win.
        </p>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field
            label="Administrative cost cap (%)"
            hint="The administrative limit. Not an indirect cost rate. Leave blank if none"
          >
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              className={inputClass}
              disabled={disabled}
              value={awardTerms.adminCapPct ?? ''}
              onChange={(e) => {
                const v = e.target.value.trim()
                onAwardTerms({
                  ...awardTerms,
                  adminCapPct: v === '' ? null : Number(v),
                })
              }}
            />
          </Field>
          <Field label="Foreign travel">
            <select
              className={inputClass}
              disabled={disabled}
              value={awardTerms.foreignTravelAllowed === false ? 'false' : ''}
              onChange={(e) =>
                onAwardTerms({
                  ...awardTerms,
                  foreignTravelAllowed: e.target.value === 'false' ? false : null,
                })
              }
            >
              <option value="">Allowed per regulations</option>
              <option value="false">Not allowed by this award</option>
            </select>
          </Field>
          <Field label="Reporting forms & cadence" hint="e.g. ETA-9130 quarterly">
            <input
              className={inputClass}
              disabled={disabled}
              value={awardTerms.reportingForms ?? ''}
              onChange={(e) =>
                onAwardTerms({ ...awardTerms, reportingForms: e.target.value || null })
              }
            />
          </Field>
        </div>

        <details className="mt-3" open={hasExtras}>
          <summary className="cursor-pointer text-xs font-semibold text-navy">
            Waived prior approvals, dollar caps, and other award terms
            {hasExtras ? ` (${waived.length + caps.length + custom.length} set)` : ' (optional)'}
          </summary>

          <div className="mt-3 grid gap-4">
            <div className="ad-field">
              <span>Prior approvals waived by the funder</span>
              <MultiSelect
                label="Waived prior approvals"
                options={waivedOptions}
                value={waived.map((w) => w.ruleId)}
                onChange={setWaivedIds}
                placeholder="Choose any federal prior approval this award waives"
                disabled={disabled}
              />
              {waived.length > 0 && (
                <div className="mt-2 grid gap-2">
                  {waived.map((w) => {
                    const rule = priorApprovalRules().find((r) => r.id === w.ruleId)
                    return (
                      <div
                        key={w.ruleId}
                        className="grid gap-2 rounded border border-line bg-surface p-2.5 sm:grid-cols-2"
                      >
                        <div className="text-xs font-semibold text-navy sm:col-span-2">
                          {rule ? `${rule.citation} — ${rule.plain}` : w.ruleId}
                        </div>
                        <Field label="Where in the award (section/page)">
                          <input
                            className={inputClass}
                            disabled={disabled}
                            placeholder="e.g. Special Condition 4"
                            value={w.citation ?? ''}
                            onChange={(e) => updateWaived(w.ruleId, { citation: e.target.value })}
                          />
                        </Field>
                        <Field label="Note">
                          <input
                            className={inputClass}
                            disabled={disabled}
                            placeholder="e.g. Pre-approved in Section J budget"
                            value={w.note ?? ''}
                            onChange={(e) => updateWaived(w.ruleId, { note: e.target.value })}
                          />
                        </Field>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-navy">
                  Per-day, per-trip, or mileage dollar caps
                </span>
                <Button kind="navy" size="sm" onClick={addCap} disabled={disabled}>
                  + Add dollar cap
                </Button>
              </div>
              {caps.map((cap, i) => (
                <div
                  key={i}
                  className="grid gap-2 rounded border border-line bg-surface p-2.5 sm:grid-cols-6"
                >
                  <Field label="What it caps" className="sm:col-span-2">
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="e.g. Out-of-state lodging"
                      value={cap.label}
                      onChange={(e) => updateCap(i, { label: e.target.value })}
                    />
                  </Field>
                  <Field label="Max ($)">
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      className={inputClass}
                      disabled={disabled}
                      value={cap.amount}
                      onChange={(e) => updateCap(i, { amount: Number(e.target.value) || 0 })}
                    />
                  </Field>
                  <Field label="Unit">
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="per night"
                      value={cap.unit ?? ''}
                      onChange={(e) => updateCap(i, { unit: e.target.value })}
                    />
                  </Field>
                  <Field label="Above cap">
                    <select
                      className={inputClass}
                      disabled={disabled}
                      value={cap.outcome ?? 'needs-approval'}
                      onChange={(e) =>
                        updateCap(i, { outcome: e.target.value as AwardTermCap['outcome'] })
                      }
                    >
                      <option value="needs-approval">Needs approval</option>
                      <option value="not-allowed">Not allowed</option>
                    </select>
                  </Field>
                  <div className="flex items-end justify-between gap-2">
                    <Field label="Clause" className="flex-1">
                      <input
                        className={inputClass}
                        disabled={disabled}
                        placeholder="Sec. 7"
                        value={cap.citation ?? ''}
                        onChange={(e) => updateCap(i, { citation: e.target.value })}
                      />
                    </Field>
                    <Button
                      kind="ghost"
                      size="sm"
                      className="text-danger"
                      disabled={disabled}
                      onClick={() => removeCap(i)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-navy">Other award-specific terms</span>
                <Button kind="navy" size="sm" onClick={addCustom} disabled={disabled}>
                  + Add award term
                </Button>
              </div>
              {custom.map((rule, i) => (
                <div
                  key={rule.id || i}
                  className="grid gap-2 rounded border border-line bg-surface p-2.5 sm:grid-cols-2"
                >
                  <Field label="Clause / section">
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="e.g. Agreement Sec. 9(b)"
                      value={rule.citation ?? ''}
                      onChange={(e) => updateCustom(i, { citation: e.target.value })}
                    />
                  </Field>
                  <Field label="Covers">
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="e.g. Subcontractor notice"
                      value={rule.covers}
                      onChange={(e) => updateCustom(i, { covers: e.target.value })}
                    />
                  </Field>
                  <Field label="Outcome" hint={RULE_OUTCOME_DESCRIPTIONS[rule.outcome]}>
                    <select
                      className={inputClass}
                      disabled={disabled}
                      value={rule.outcome}
                      onChange={(e) => updateCustom(i, { outcome: e.target.value as RuleOutcome })}
                    >
                      {RULE_OUTCOMES.map((o) => (
                        <option key={o} value={o}>
                          {RULE_OUTCOME_LABELS[o]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Overrides shared rule (optional)">
                    <select
                      className={inputClass}
                      disabled={disabled}
                      value={rule.overridesRuleId ?? ''}
                      onChange={(e) =>
                        updateCustom(i, { overridesRuleId: e.target.value || undefined })
                      }
                    >
                      <option value="">Additional term (overrides none)</option>
                      {selectedSharedRules.map((sr) => (
                        <option key={sr.id} value={sr.id}>
                          {sr.citation} — {sr.covers}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="flex items-end gap-2 sm:col-span-2">
                    <Field label="Plain-English rule" className="flex-1">
                      <input
                        className={inputClass}
                        disabled={disabled}
                        placeholder="One plain sentence stating the rule."
                        value={rule.plain}
                        onChange={(e) => updateCustom(i, { plain: e.target.value })}
                      />
                    </Field>
                    <Button
                      kind="ghost"
                      size="sm"
                      className="text-danger"
                      disabled={disabled}
                      onClick={() => removeCustom(i)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </details>
      </div>
    </div>
  )
}
