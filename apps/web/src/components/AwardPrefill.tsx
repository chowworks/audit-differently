/*
 * The award-prefill UI for issue #113 (prefill a new engagement from its documents). Two uses:
 *  - New Engagement "Read my documents for me" path: ClassifyDocs (choose what each file is), ProcessingDocs
 *    (the processing screen that explains the colour system), ReviewDetails and ReviewBudget (the review substeps).
 *  - Existing engagement award dialog (RecordModal): AwardPrefillReading + AwardPrefillReview.
 * The extracted values come from the document reader; until that is wired, the components show placeholder
 * values (see the TODO(#113) markers).
 */
import { useEffect, useState } from 'react'
import {
  AWARD_FIELD_LABELS,
  ENGAGEMENT_KINDS,
  ENGAGEMENT_KIND_LABELS,
  ENGAGEMENT_TRACKS,
  ENGAGEMENT_TRACK_LABELS,
  type AwardBudgetLine,
  type AwardBudgetUnplaced,
  type AwardCite,
  type AwardField,
  type EngagementInput,
  type EngagementKind,
  type EngagementTrack,
  type WorkspaceDto,
  inUseWords,
  type EngagementInUse,
} from '@ad/types'
import { Field, MoneyInput, Notice, inputClass } from '@/components/ui'
import { TagPicker } from '@/components/Tags'
import { CustomFieldInputs } from '@/components/CustomFields'
import { AwardSource, BudgetDraftReview } from '@/components/award-budget'
import { GraceFields } from '@/components/AwardWindowNote'
import { RuleSetsField } from '@/components/RuleSetsField'

/** The sources each prefilled value was read from, keyed by field (#113). */
export type AwardSources = Partial<Record<AwardField, AwardCite>>

/* ------------------------------------------------------------------ *
 * New Engagement "Read my documents for me" path.                     *
 * ------------------------------------------------------------------ */

/** The record kinds each uploaded file can be, and how they read on screen. */
export const DOC_KINDS = ['award-letter', 'contract', 'proposal'] as const
export type DocKind = (typeof DOC_KINDS)[number]
export const DOC_KIND_LABEL: Record<DocKind, string> = {
  'award-letter': 'Award letter',
  contract: 'Contract',
  proposal: 'Proposal',
}

/* ---- Step 3: choose what type of document each file is --------------------- */
export function ClassifyDocs({
  docs,
  onKind,
  loading = false,
}: {
  docs: { name: string; kind: DocKind }[]
  onKind: (i: number, k: DocKind) => void
  loading?: boolean
}) {
  if (docs.length === 0)
    return (
      <p className="text-sm text-soft">No files yet. Go back a step and upload your documents.</p>
    )
  return (
    <div className="grid gap-4">
      <p className="text-sm text-soft">
        {loading ? (
          <>
            <b className="text-ink">Reading your documents…</b> We’re working out what each file is.
          </>
        ) : (
          'We worked out what each file is. Change any we got wrong — it decides which details land on which record.'
        )}
      </p>
      {/* One grid so every dropdown starts at the same vertical line, whatever the file name's length. */}
      <div className="aud-classify">
        {docs.map((d, i) => (
          <div key={d.name} className="aud-classify-row">
            <span className="aud-classify-name" title={d.name}>
              📄 {d.name}
            </span>
            <label className="sr-only" htmlFor={`doc-${i}`}>
              Type of {d.name}
            </label>
            <select
              id={`doc-${i}`}
              className={`${inputClass} aud-select`}
              value={d.kind}
              disabled={loading}
              onChange={(e) => onKind(i, e.target.value as DocKind)}
            >
              {DOC_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DOC_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ---- Step 3, processing: a magical sparkle animation up top, then the centered "what comes next" ---- */
const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** The phases the processing screen cycles through while it reads. Placeholder until the document reader is wired (TODO #113). */
const PROC_STAGES = ['Reading your documents', 'Finding the award details', 'Drafting the budget']

/**
 * Processing: sparkles twinkle while the phase label cycles; when it finishes, onDone fires (prefill +
 * unlock Continue) and the centered "What comes next" takes over. `done` shows finished at once (revisiting
 * via Back), so the review is not re-prefilled over the person's edits. No checkmarks — the stepper owns those.
 */
export function ProcessingDocs({ done, onDone }: { done: boolean; onDone: () => void }) {
  const [ran, setRan] = useState(() => (done || reducedMotion() ? PROC_STAGES.length : 0))
  useEffect(() => {
    if (done || reducedMotion()) return setRan(PROC_STAGES.length)
    if (ran >= PROC_STAGES.length) return
    const t = setTimeout(() => setRan((n) => n + 1), 850)
    return () => clearTimeout(t)
  }, [done, ran])
  const finished = ran >= PROC_STAGES.length
  // Let the organized page show for a beat before Continue unlocks (onDone sets `processed`).
  useEffect(() => {
    if (!finished || done) return
    const t = setTimeout(() => onDone(), 900)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, done])
  return (
    <div className="aud-proc">
      <div className="aud-scan" aria-hidden="true">
        <div className="aud-scan-page">
          {finished ? (
            <>
              <span className="aud-scan-field">
                <span className="aud-scan-lbl" />
                <span className="aud-scan-inp" />
              </span>
              <span className="aud-scan-field">
                <span className="aud-scan-lbl" />
                <span className="aud-scan-inp" />
              </span>
              <span className="aud-scan-field">
                <span className="aud-scan-lbl" />
                <span className="aud-scan-inp" />
              </span>
            </>
          ) : (
            <>
              <span className="aud-scan-line" />
              <span className="aud-scan-line" />
              <span className="aud-scan-line" />
              <span className="aud-scan-line" />
              <span className="aud-scan-line" />
              <span className="aud-scan-beam" />
            </>
          )}
          <span className="aud-spark aud-scan-s1">✨</span>
          <span className="aud-spark aud-scan-s2">✨</span>
        </div>
      </div>
      <p className="aud-proc-label" role="status">
        {finished
          ? 'Everything is ready.'
          : `${PROC_STAGES[Math.min(ran, PROC_STAGES.length - 1)]}…`}
      </p>
      {finished && (
        <div className="aud-proc-next">
          <h3>What comes next?</h3>
          <ul className="aud-proc-points">
            <li>You'll walk through a review of what it found.</li>
            <li>
              You'll see the fields it populated marked in{' '}
              <span className="aud-ink-purple">purple</span>.
            </li>
            <li>Anything it couldn't fill in is blank.</li>
            <li>
              Required fields are marked with a red asterisk <i className="aud-req">*</i> and need
              to be filled in.
            </li>
          </ul>
        </div>
      )}
    </div>
  )
}

/* ---- Step 4: review the details (engagement, funder, proposal, award, contract) --- */
/**
 * Under Contract number (#196): which engagement of the workspace already uses it, with Open it in a new window, and,
 * when the number was read from one of the uploaded files, Skip that file and continue.
 */
export function NumberInUseNote({
  inUse,
  skip,
}: {
  inUse: EngagementInUse
  skip?: { fileName: string; onSkip: () => void } | null
}) {
  return (
    <div className="mt-1 grid gap-1" role="alert">
      <small className="aud-field-error block">{inUseWords(inUse)}</small>
      <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a
          href={`/engagements/${inUse.id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold"
        >
          Open it in a new window ↗
        </a>
        {skip && (
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-accent hover:underline"
            onClick={skip.onSkip}
          >
            Skip {skip.fileName} and continue
          </button>
        )}
      </span>
    </div>
  )
}

export function ReviewDetails({
  section,
  form,
  set,
  kind,
  setKind,
  tracks,
  onToggleTrack,
  workspace,
  sources = {},
  unsure = [],
  notFound = [],
  files = [],
  errors = {},
  numberNote,
  aiSuggestedRules,
}: {
  /** Which review subsection to show: the core details, or the documents (proposal + contract). */
  section: 'details' | 'documents'
  form: EngagementInput
  set: <K extends keyof EngagementInput>(k: K, v: EngagementInput[K]) => void
  kind: EngagementKind | null
  setKind: (k: EngagementKind) => void
  tracks: EngagementTrack[]
  onToggleTrack: (t: EngagementTrack) => void
  workspace: WorkspaceDto | undefined
  /** Where each prefilled value was read from (#113). */
  sources: AwardSources
  /** Fields the reader filled but is not confident about: shown with a double-check note. */
  unsure: AwardField[]
  /** Fields the reader could not find (left blank), listed once on the details section. */
  notFound: AwardField[]
  /** The uploaded documents, in the order the sources index them, to open at a value's page. */
  files: File[]
  /** What is still wrong, beside its field: Continue waits for these, as on the manual path. */
  errors?: Partial<
    Record<'kind' | 'name' | 'funder' | 'periodEnd' | 'graceBefore' | 'graceAfter', string>
  >
  /** Under Contract number: the engagement that already uses it (#196). */
  numberNote?: React.ReactNode
  /** Which of the rule sets and award terms were pre-filled from the uploaded documents. */
  aiSuggestedRules?: ('ruleSets' | 'awardTerms')[]
}) {
  const hasCustomFields =
    !!kind && !!workspace && (workspace.customFields ?? []).some((f) => f.kinds.includes(kind))
  return (
    <div className="grid gap-6">
      <Notice tone="info">
        Values the system prefilled from your documents are marked with a ✨ showing where they came
        from. A ⚠️ means double-check that one. Edit anything that looks off.
      </Notice>

      {/* A-05/A-01: what the reader could not find, left blank for the person — listed once, up top. */}
      {section === 'details' && notFound.length > 0 && (
        <p className="text-sm text-soft">
          <b className="text-ink">Not found in your documents</b> (left blank for you to fill):{' '}
          {notFound.map((f) => AWARD_FIELD_LABELS[f]).join(', ')}.
        </p>
      )}

      {section === 'details' && (
        <div>
          <p className="aud-group-title !mb-2">The engagement</p>
          <div className="grid gap-5">
            <fieldset className="aud-field">
              <span>
                Kind<i className="aud-req">*</i>
              </span>
              <div className="aud-kinds">
                {ENGAGEMENT_KINDS.map((k) => (
                  <label key={k} className="aud-kind">
                    <input
                      type="radio"
                      name="ai-kind"
                      value={k}
                      checked={kind === k}
                      onChange={() => setKind(k)}
                    />
                    <b>{ENGAGEMENT_KIND_LABELS[k]}</b>
                  </label>
                ))}
              </div>
              <AwardSource cite={sources.kind} files={files} unsure={unsure.includes('kind')} />
              {errors.kind && (
                <small className="aud-field-error" role="alert">
                  {errors.kind}
                </small>
              )}
            </fieldset>
            <Field label="Name" required error={errors.name}>
              <input
                className={inputClass}
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
              />
              <AwardSource cite={sources.name} files={files} unsure={unsure.includes('name')} />
            </Field>
            {/* The workspace is fixed to the one this flow was opened from; shown, not chosen. */}
            {workspace && (
              <Field label="Workspace" hint="The workspace this engagement is added to">
                <div className="aud-static">{workspace.name}</div>
              </Field>
            )}
            {hasCustomFields && kind && workspace && (
              <div className="grid gap-4 sm:grid-cols-2">
                <p className="aud-group-title !mb-0 sm:col-span-2">Custom Workspace Fields</p>
                <CustomFieldInputs
                  fields={workspace.customFields}
                  kind={kind}
                  values={form.customValues ?? {}}
                  onChange={(v) => set('customValues', v)}
                  showMissing
                />
              </div>
            )}
            <fieldset className="aud-field">
              <span>What do you want to track for this engagement?</span>
              <div className="grid gap-2 text-sm">
                {ENGAGEMENT_TRACKS.map((t) => (
                  <label key={t} className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={tracks.includes(t)}
                      onChange={() => onToggleTrack(t)}
                    />
                    {ENGAGEMENT_TRACK_LABELS[t]}
                  </label>
                ))}
                <label className="inline-flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked disabled />
                  <span>
                    Financials <span className="text-soft">· always kept</span>
                  </span>
                </label>
              </div>
            </fieldset>
          </div>
        </div>
      )}

      {section === 'details' && (
        <div>
          <p className="aud-group-title !mb-2">The funder</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Funding organization"
              required
              hint="More than one? Name one here and add the others later, under Edit details"
              error={errors.funder}
            >
              <input
                className={inputClass}
                value={form.funder ?? ''}
                onChange={(e) => set('funder', e.target.value)}
              />
              <AwardSource cite={sources.funder} files={files} unsure={unsure.includes('funder')} />
            </Field>
            <Field
              label="Funding organization contact"
              hint="A name or email there — add it if you have one"
            >
              <input
                className={inputClass}
                value={form.funderContact ?? ''}
                onChange={(e) => set('funderContact', e.target.value)}
              />
              <AwardSource
                cite={sources.funderContact}
                files={files}
                unsure={unsure.includes('funderContact')}
              />
            </Field>
            <div className="aud-field sm:col-span-2">
              <span>Tags</span>
              <TagPicker
                types={workspace?.tagTypes ?? []}
                target="engagement"
                value={form.tags ?? []}
                onChange={(tags) => set('tags', tags)}
              />
              <small>
                The funding programs this is paid from, and any other tag for the engagement.
              </small>
            </div>
          </div>
        </div>
      )}

      {section === 'documents' && tracks.includes('proposal') && (
        <div>
          <p className="aud-group-title !mb-2">The proposal</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Proposal name" className="sm:col-span-2">
              <input
                className={inputClass}
                value={form.solicitation ?? ''}
                onChange={(e) => set('solicitation', e.target.value)}
              />
              <AwardSource
                cite={sources.solicitation}
                files={files}
                unsure={unsure.includes('solicitation')}
              />
            </Field>
            <Field label="Amount requested">
              <MoneyInput
                value={form.requestedAmount ?? null}
                onChange={(v) => set('requestedAmount', v)}
              />
              <AwardSource
                cite={sources.requestedAmount}
                files={files}
                unsure={unsure.includes('requestedAmount')}
              />
            </Field>
            <Field label="Submitted on">
              <input
                type="date"
                className={inputClass}
                value={form.proposalSubmittedOn ?? ''}
                onChange={(e) => set('proposalSubmittedOn', e.target.value)}
              />
              <AwardSource
                cite={sources.proposalSubmittedOn}
                files={files}
                unsure={unsure.includes('proposalSubmittedOn')}
              />
            </Field>
          </div>
        </div>
      )}

      {section === 'documents' && (
        <div>
          <p className="aud-group-title !mb-2">The award</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Award amount">
              <MoneyInput
                value={form.awardAmount ?? null}
                onChange={(v) => set('awardAmount', v)}
              />
              <AwardSource
                cite={sources.awardAmount}
                files={files}
                unsure={unsure.includes('awardAmount')}
              />
            </Field>
            <Field label="Award letter dated">
              <input
                type="date"
                className={inputClass}
                value={form.awardedOn ?? ''}
                onChange={(e) => set('awardedOn', e.target.value)}
              />
              <AwardSource
                cite={sources.awardedOn}
                files={files}
                unsure={unsure.includes('awardedOn')}
              />
            </Field>
          </div>
        </div>
      )}

      {section === 'documents' && (
        <div>
          <p className="aud-group-title !mb-2">Contract and reporting</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contract number" className="sm:col-span-2">
              <input
                className={`${inputClass} aud-mono`}
                value={form.number ?? ''}
                onChange={(e) => set('number', e.target.value)}
              />
              <AwardSource cite={sources.number} files={files} unsure={unsure.includes('number')} />
              {numberNote}
            </Field>
            <Field label="Starts">
              <input
                type="date"
                className={inputClass}
                value={form.periodStart ?? ''}
                onChange={(e) => set('periodStart', e.target.value)}
              />
              <AwardSource
                cite={sources.periodStart}
                files={files}
                unsure={unsure.includes('periodStart')}
              />
            </Field>
            <Field label="Ends" error={errors.periodEnd}>
              <input
                type="date"
                className={inputClass}
                value={form.periodEnd ?? ''}
                onChange={(e) => set('periodEnd', e.target.value)}
              />
              <AwardSource
                cite={sources.periodEnd}
                files={files}
                unsure={unsure.includes('periodEnd')}
              />
            </Field>
            <GraceFields form={form} set={set} errors={errors} />
            <Field label="Monthly report due on day">
              <input
                type="number"
                min="1"
                max="28"
                className={`${inputClass} max-w-[8rem]`}
                value={form.reportDueDay ?? 12}
                onChange={(e) => set('reportDueDay', Number(e.target.value))}
              />
              <AwardSource
                cite={sources.reportDueDay}
                files={files}
                unsure={unsure.includes('reportDueDay')}
              />
            </Field>
            <Field label="Submitted to" hint="The contract specialist: name and email">
              <input
                className={inputClass}
                value={form.reportTo ?? ''}
                onChange={(e) => set('reportTo', e.target.value)}
              />
              <AwardSource
                cite={sources.reportTo}
                files={files}
                unsure={unsure.includes('reportTo')}
              />
            </Field>
            <Field label="Prepared by" hint="Who fills the report and signs it">
              <input
                className={inputClass}
                value={form.preparerName ?? ''}
                onChange={(e) => set('preparerName', e.target.value)}
              />
              <AwardSource
                cite={sources.preparerName}
                files={files}
                unsure={unsure.includes('preparerName')}
              />
            </Field>
            <Field label="Authorized by" hint="Who signs for the organization">
              <input
                className={inputClass}
                value={form.authorizerName ?? ''}
                onChange={(e) => set('authorizerName', e.target.value)}
              />
              <AwardSource
                cite={sources.authorizerName}
                files={files}
                unsure={unsure.includes('authorizerName')}
              />
            </Field>
            <Field
              label="Indirect cost terms"
              hint='The rate or terms, e.g. "10% de minimis" or "none"'
            >
              <input
                className={inputClass}
                value={form.indirectTerms ?? ''}
                onChange={(e) => set('indirectTerms', e.target.value)}
              />
              <AwardSource
                cite={sources.indirectTerms}
                files={files}
                unsure={unsure.includes('indirectTerms')}
              />
            </Field>
            <RuleSetsField
              ruleSets={form.ruleSets ?? []}
              onRuleSets={(v) => set('ruleSets', v)}
              ownRuleSets={form.ownRuleSets ?? false}
              onOwnRuleSets={(v) => set('ownRuleSets', v)}
              workspaceRuleSets={workspace?.ruleSets ?? []}
              awardTerms={form.awardTerms ?? {}}
              onAwardTerms={(v) => set('awardTerms', v)}
              aiSuggested={aiSuggestedRules}
              showErrors
            />
          </div>
        </div>
      )}
    </div>
  )
}

/* ---- Step 4, last substep: the drafted budget (A-05) ----------------------- */
export function ReviewBudget({
  lines,
  onLines,
  unplaceable,
  award,
  files,
}: {
  lines: AwardBudgetLine[]
  onLines: (lines: AwardBudgetLine[]) => void
  unplaceable: AwardBudgetUnplaced[]
  award: number | null
  files: File[]
}) {
  return (
    <div className="grid gap-4">
      <Notice tone="info">
        The budget drafted from your documents, by monthly report line. Edit any line; each ✨ opens
        the document where that amount was read. Nothing is saved until you create the engagement.
      </Notice>
      <BudgetDraftReview
        lines={lines}
        onLines={onLines}
        unplaceable={unplaceable}
        award={award}
        files={files}
      />
    </div>
  )
}
