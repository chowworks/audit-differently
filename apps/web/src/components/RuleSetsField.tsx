import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  RULE_OUTCOMES,
  RULE_OUTCOME_DESCRIPTIONS,
  RULE_OUTCOME_LABELS,
  RULE_SETS,
  awardTermsProblems,
  logicalRuleId,
  priorApprovalRules,
  type AwardTermCap,
  type AwardTermCustomRule,
  type AwardTerms,
  type RuleEntry,
  type RuleOutcome,
} from '@ad/types'
import { MultiSelect, type MultiOption } from '@/components/MultiSelect'
import { Button, Field, inputClass } from '@/components/ui'
import { RuleSetChips } from '@/components/RuleSetChips'

export { awardTermsSummary } from '@ad/types'

const RULE_SET_OPTIONS: MultiOption[] = RULE_SETS.map((s) => ({
  value: s.id,
  label: `${s.number}. ${s.name}`,
}))

/** The rule sets on offer, plus any saved one no longer offered, so its chip can still be unticked. */
export function ruleSetOptions(saved: string[]): MultiOption[] {
  return [
    ...RULE_SET_OPTIONS,
    ...saved
      .filter((id) => !RULE_SET_OPTIONS.some((o) => o.value === id))
      .map((id) => ({ value: id, label: `${id} (no longer offered)` })),
  ]
}

/** Two ids of the same shared rule, whatever their versions (`fly-america-ftr-2025-12` and `-2026-01`). */
const sameRule = (a: string, b: string) => logicalRuleId(a) === logicalRuleId(b)

/**
 * The prior approvals a waiver can name, each with the latest version's words. A waiver saved against another version
 * of the same rule keeps its saved id as the option's value, so nothing saved is rewritten unless the person changes
 * it; one no shared rule carries is still offered, so it can be unticked.
 */
export function waiverOptions(savedIds: string[]): MultiOption[] {
  const rules = priorApprovalRules()
  return [
    ...rules.map((r) => ({
      value: savedIds.find((id) => sameRule(id, r.id)) ?? r.id,
      label: `${r.citation} — ${r.plain}`,
    })),
    ...savedIds
      .filter((id) => !rules.some((r) => sameRule(id, r.id)))
      .map((id) => ({ value: id, label: `${id} (not a shared rule)` })),
  ]
}

/**
 * What an award term can override: the ticked sets' latest rules. A saved override of another version of one of them
 * keeps its saved id on that rule's line; one whose set is no longer ticked stays listed first, so the box never reads
 * "overrides none".
 */
export function overrideOptions(
  rules: Pick<RuleEntry, 'id' | 'citation' | 'covers'>[],
  saved?: string
): { id: string; label: string }[] {
  const match = saved ? rules.find((r) => sameRule(saved, r.id)) : undefined
  return [
    ...(saved && !match ? [{ id: saved, label: `Set not ticked: ${ruleCitation(saved)}` }] : []),
    ...rules.map((r) => ({
      id: r === match ? saved! : r.id,
      label: `${r.citation} — ${r.covers}`,
    })),
  ]
}

// Each row's fields as the form labels them; '' is the row itself (a waiver's rule, which has no field of its own).
const WAIVER_FIELDS = {
  ruleId: '',
  citation: 'Where in the award (section/page)',
  note: 'Note',
}
const CAP_FIELDS = { label: 'What it caps', amount: 'Max ($)', unit: 'Unit', citation: 'Clause' }
const TERM_FIELDS = {
  citation: 'Clause / section',
  covers: 'Covers',
  overridesRuleId: 'Overrides shared rule',
  plain: 'Plain-English rule',
}

/**
 * The award terms' fields still to fix, named as the form shows them ("dollar cap 2’s Max ($)"), for the one line at
 * the top of the New engagement and Edit details forms.
 */
export function awardTermsFieldNames(raw: unknown): string[] {
  const p = awardTermsProblems(raw)
  const names: string[] = []
  if (p.adminCapPct) names.push('Administrative cost cap (%)')
  if (p.reportingForms) names.push('Reporting forms & cadence')
  const rows = (list: object[], fields: Record<string, string>, what: string) =>
    list.forEach((row, i) => {
      const r = row as Record<string, unknown>
      for (const [key, label] of Object.entries(fields))
        if (r[key]) names.push(label ? `${what} ${i + 1}’s ${label}` : `${what} ${i + 1}`)
    })
  rows(p.waivers, WAIVER_FIELDS, 'waived approval')
  rows(p.caps, CAP_FIELDS, 'dollar cap')
  rows(p.custom, TERM_FIELDS, 'award term')
  return names
}

/** A shared rule's citation and what it covers, from any version, or its id when no set carries it. */
function ruleCitation(id: string): string {
  for (const s of RULE_SETS)
    for (const v of s.versions) {
      const r = v.rules.find((x) => x.id === id)
      if (r) return `${r.citation} — ${r.covers}`
    }
  return id
}

export function ruleSetLabel(id: string): string {
  const s = RULE_SETS.find((x) => x.id === id)
  return s ? `${s.number}. ${s.name}` : id
}

const SHORT_LABELS: Record<string, string> = {
  'federal-cost-principles': '2 CFR 200',
  'dol-additions': '2 CFR 2900',
  'wioa-admin': 'WIOA',
  'far-31': 'FAR Part 31',
  'federal-travel-add-ons': 'Federal travel',
  'delaware-law': 'Delaware law',
  'other-rfp-conditions': 'Delaware RFP',
}

/** A rule set's name short enough for a chip; a set not listed above goes by its name up to the colon. */
export function ruleSetShortLabel(id: string): string {
  const s = RULE_SETS.find((x) => x.id === id)
  return SHORT_LABELS[id] ?? s?.name.split(':')[0]?.trim() ?? id
}

/**
 * Picks which shared rule sets apply to an engagement and edits the award's own terms.
 * Kept compact: the core terms sit directly below the picker, and waivers / dollar caps / custom terms sit
 * in a collapsible details section (open whenever any are entered).
 */
export function RuleSetsField({
  ruleSets,
  onRuleSets,
  ownRuleSets,
  onOwnRuleSets,
  workspaceRuleSets,
  awardTerms,
  onAwardTerms,
  aiSuggested,
  disabled,
  showErrors,
}: {
  /** Its own list: what applies when it keeps one (#116). */
  ruleSets: string[]
  /** Leave out to show only the award's own terms (the Details dialog: rule sets have their own dialog). */
  onRuleSets?: (next: string[]) => void
  /** It keeps its own list, which replaces the workspace's; otherwise it follows the workspace's. */
  ownRuleSets: boolean
  onOwnRuleSets?: (own: boolean) => void
  /** The workspace's rule sets, which it follows unless it keeps its own. */
  workspaceRuleSets: string[]
  awardTerms: AwardTerms
  onAwardTerms: (next: AwardTerms) => void
  /** Which of the two the AI filled from the documents. */
  aiSuggested?: ('ruleSets' | 'awardTerms')[]
  disabled?: boolean
  /** Say beside each field what keeps the terms from saving (awardTermsProblems). */
  showErrors?: boolean
}) {
  const waived = awardTerms.waivedApprovals ?? []
  const caps = awardTerms.dailyCaps ?? []
  const custom = awardTerms.customTerms ?? []
  const hasExtras = waived.length > 0 || caps.length > 0 || custom.length > 0
  // Opens when something is entered (here or by the AI), and never snaps shut when the last row is removed.
  const [extrasOpen, setExtrasOpen] = useState(hasExtras)
  useEffect(() => {
    if (hasExtras) setExtrasOpen(true)
  }, [hasExtras])
  const problems = showErrors ? awardTermsProblems(awardTerms) : null

  // What applies: its own list, or the workspace's. The waivers below are picked from these.
  const applies = ownRuleSets ? ruleSets : workspaceRuleSets
  const selectedSharedRules = RULE_SETS.filter((s) => applies.includes(s.id)).flatMap((s) => {
    const latest = s.versions[s.versions.length - 1]
    return latest ? latest.rules : []
  })

  const waivedOptions = waiverOptions(waived.map((w) => w.ruleId))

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
          amount: NaN,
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
      {!!aiSuggested?.length && (
        <p className="text-xs font-semibold text-[#6b3fa0]">
          ✨{' '}
          {aiSuggested.length === 2
            ? 'Rule sets and award terms'
            : aiSuggested[0] === 'ruleSets'
              ? 'Rule sets'
              : 'Award terms'}{' '}
          suggested from your documents. No page is cited for these: check each against the award.
        </p>
      )}
      {onRuleSets && onOwnRuleSets && (
        <RuleSetSource
          ruleSets={ruleSets}
          onRuleSets={onRuleSets}
          ownRuleSets={ownRuleSets}
          onOwnRuleSets={onOwnRuleSets}
          workspaceRuleSets={workspaceRuleSets}
          disabled={disabled}
        />
      )}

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
            error={problems?.adminCapPct}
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
          <Field
            label="Reporting forms & cadence"
            hint="e.g. ETA-9130 quarterly"
            error={problems?.reportingForms}
          >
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

        <details
          className="mt-3"
          open={extrasOpen}
          onToggle={(e) => setExtrasOpen(e.currentTarget.open)}
        >
          <summary className="cursor-pointer text-xs font-semibold text-navy">
            Waived prior approvals, dollar caps, and other award terms
            {hasExtras ? ` (${waived.length + caps.length + custom.length} set)` : ' (optional)'}
          </summary>

          <div className="mt-3 grid gap-4">
            <div className="aud-field">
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
                  {waived.map((w, i) => {
                    const rule = priorApprovalRules().find((r) => sameRule(r.id, w.ruleId))
                    const idError = problems?.waivers[i]?.ruleId
                    return (
                      <div
                        key={w.ruleId}
                        className="grid gap-2 rounded border border-line bg-surface p-2.5 sm:grid-cols-2"
                      >
                        <div className="text-xs font-semibold text-navy sm:col-span-2">
                          {rule ? `${rule.citation} — ${rule.plain}` : w.ruleId}
                          {idError && (
                            <small className="aud-field-error mt-0.5 block" role="alert">
                              {idError}
                            </small>
                          )}
                        </div>
                        <Field
                          label="Where in the award (section/page)"
                          error={problems?.waivers[i]?.citation}
                        >
                          <input
                            className={inputClass}
                            disabled={disabled}
                            placeholder="e.g. Special Condition 4"
                            value={w.citation ?? ''}
                            onChange={(e) => updateWaived(w.ruleId, { citation: e.target.value })}
                          />
                        </Field>
                        <Field label="Note" error={problems?.waivers[i]?.note}>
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
                  <Field
                    label="What it caps"
                    className="sm:col-span-2"
                    error={problems?.caps[i]?.label}
                  >
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="e.g. Out-of-state lodging"
                      value={cap.label}
                      onChange={(e) => updateCap(i, { label: e.target.value })}
                    />
                  </Field>
                  <Field label="Max ($)" error={problems?.caps[i]?.amount}>
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      className={inputClass}
                      disabled={disabled}
                      value={Number.isFinite(cap.amount) ? cap.amount : ''}
                      onChange={(e) =>
                        updateCap(i, {
                          amount: e.target.value === '' ? NaN : Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field label="Unit" error={problems?.caps[i]?.unit}>
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="per night"
                      value={cap.unit ?? ''}
                      onChange={(e) => updateCap(i, { unit: e.target.value })}
                    />
                  </Field>
                  <Field label="Above cap" className="sm:col-span-2">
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
                  <div className="flex items-end gap-2 sm:col-span-6">
                    <Field label="Clause" className="flex-1" error={problems?.caps[i]?.citation}>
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
                  <Field label="Clause / section" error={problems?.custom[i]?.citation}>
                    <input
                      className={inputClass}
                      disabled={disabled}
                      placeholder="e.g. Agreement Sec. 9(b)"
                      value={rule.citation ?? ''}
                      onChange={(e) => updateCustom(i, { citation: e.target.value })}
                    />
                  </Field>
                  <Field label="Covers" error={problems?.custom[i]?.covers}>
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
                  <Field
                    label="Overrides shared rule (optional)"
                    error={problems?.custom[i]?.overridesRuleId}
                  >
                    <select
                      className={inputClass}
                      disabled={disabled}
                      value={rule.overridesRuleId ?? ''}
                      onChange={(e) =>
                        updateCustom(i, { overridesRuleId: e.target.value || undefined })
                      }
                    >
                      <option value="">Additional term (overrides none)</option>
                      {overrideOptions(selectedSharedRules, rule.overridesRuleId).map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="flex items-end gap-2 sm:col-span-2">
                    <Field
                      label="Plain-English rule"
                      className="flex-1"
                      error={problems?.custom[i]?.plain}
                    >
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

/**
 * Which rule sets apply to an engagement: the workspace's defaults, or its own list, which replaces them. In the
 * engagement's own Edit rule sets dialog, and where an engagement is made (#116; owner's feedback on #245).
 */
export function RuleSetSource({
  ruleSets,
  onRuleSets,
  ownRuleSets,
  onOwnRuleSets,
  workspaceRuleSets,
  disabled,
}: {
  ruleSets: string[]
  onRuleSets: (next: string[]) => void
  ownRuleSets: boolean
  onOwnRuleSets: (own: boolean) => void
  workspaceRuleSets: string[]
  disabled?: boolean
}) {
  const names = (ids: string[]) =>
    ids.map((id) => RULE_SET_OPTIONS.find((o) => o.value === id)?.label ?? id).join(' · ')
  const added = ruleSets.filter((id) => !workspaceRuleSets.includes(id))
  const left = workspaceRuleSets.filter((id) => !ruleSets.includes(id))
  return (
    <div className="aud-field">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span>Applicable rule sets (regulations & RFP conditions)</span>
        <Link to="/rule-sets" target="_blank" className="text-xs font-semibold underline">
          Browse or request rule sets
        </Link>
      </span>
      <div className="aud-kinds">
        <label className="aud-kind">
          <input
            type="radio"
            name="rule-sets-source"
            checked={!ownRuleSets}
            onChange={() => onOwnRuleSets(false)}
            disabled={disabled}
          />
          <b>Use the workspace&apos;s defaults</b>
          <span>
            {workspaceRuleSets.length
              ? `${names(workspaceRuleSets)}.`
              : 'The workspace has none yet. An owner sets them in Workspace Settings.'}{' '}
            A change to the defaults (Workspace Settings, Define Default Rule Sets) reaches this
            engagement.
          </span>
        </label>
        <label className="aud-kind">
          <input
            type="radio"
            name="rule-sets-source"
            checked={ownRuleSets}
            onChange={() => {
              // Starts from the workspace's list, so a small difference is a small change.
              if (!ruleSets.length) onRuleSets(workspaceRuleSets)
              onOwnRuleSets(true)
            }}
            disabled={disabled}
          />
          <b>Its own rule sets</b>
          <span>
            Use this when the award names other regulations. This list replaces the
            workspace&apos;s, for this engagement only.
          </span>
        </label>
      </div>
      {ownRuleSets && (
        <>
          <RuleSetChips
            label="Applicable rule sets"
            value={ruleSets}
            onAdd={(id) => onRuleSets([...ruleSets, id])}
            onRemove={(id) => onRuleSets(ruleSets.filter((x) => x !== id))}
            disabled={disabled}
          />
          <small>
            {added.length || left.length
              ? `Differs from the workspace's: ${[
                  added.length ? `adds ${names(added)}` : '',
                  left.length ? `leaves out ${names(left)}` : '',
                ]
                  .filter(Boolean)
                  .join(', ')}.`
              : "The same as the workspace's today; a later change there won't reach it."}{' '}
            Leave it blank if only the award’s own terms apply.
          </small>
        </>
      )}
    </div>
  )
}
