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
  ENGAGEMENT_KINDS,
  ENGAGEMENT_KIND_LABELS,
  ENGAGEMENT_TRACKS,
  ENGAGEMENT_TRACK_LABELS,
  type EngagementInput,
  type EngagementKind,
  type EngagementTrack,
  type WorkspaceDto,
} from '@ad/types'
import { Button, Chip, Field, MoneyInput, Notice, inputClass } from '@/components/ui'
import { TagPicker } from '@/components/Tags'
import { CustomFieldInputs } from '@/components/CustomFields'

/**
 * Shows where in a document a value was read from: the page and the exact words, always visible.
 * Clicking it would open the document at that page (not wired yet; shows a short note).
 */
function Source({
  page,
  quote,
  doc = 'the award letter',
}: {
  page: number
  quote: string
  doc?: string
}) {
  const [note, setNote] = useState(false)
  return (
    <div className="mt-1">
      <button type="button" className="ad-source" onClick={() => setNote((n) => !n)}>
        <span className="ad-spark" aria-hidden="true">
          ✨
        </span>
        <span>
          📄 From {doc}, page {page}: <span className="italic">“{quote}”</span>
        </span>
      </button>
      {note && (
        <p className="mt-0.5 text-xs text-soft">
          Clicking this opens {doc} at page {page}, so you can check the value against the source.
          (Wired up once the reader is connected.)
        </p>
      )}
    </div>
  )
}

/** Played while the award letter is read, right after the upload (used by the existing award dialog). */
export function AwardPrefillReading() {
  return (
    <div className="grid gap-3">
      <p className="text-sm font-semibold" role="status">
        <span className="ad-hourglass" aria-hidden="true">
          ⏳
        </span>{' '}
        ✨ Reading the award letter: pulling the award details…
      </p>
      {['Funder', 'Award amount', 'Award letter dated'].map((l) => (
        <div key={l} className="grid gap-1">
          <span className="text-xs text-soft">{l}</span>
          <div className="h-9 rounded bg-alt" />
        </div>
      ))}
    </div>
  )
}

/** What the review hands back when the person accepts it. */
export interface AwardPrefill {
  funder: string
  amount: number | null
}

/** The review after the award letter is read: what was filled, with sources (used by the existing award dialog). */
export function AwardPrefillReview({
  onUse,
  onBack,
}: {
  onUse: (v: AwardPrefill) => void
  onBack: () => void
}) {
  const [amount, setAmount] = useState<number | null>(120000)
  const [funder, setFunder] = useState('Lakeshore Workforce Board')
  return (
    <div className="grid gap-4">
      <Notice tone="info">
        ✨ Read from <b>award-letter.pdf</b>. We filled what the letter states; the rest is added on
        later steps.
      </Notice>
      <div>
        <p className="mb-2 text-sm font-semibold">Filled from the letter</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Funder">
            <input
              className={inputClass}
              value={funder}
              onChange={(e) => setFunder(e.target.value)}
            />
            <Source page={1} quote="Lakeshore Workforce Board (LWB)" />
          </Field>
          <Field label="Award amount">
            <MoneyInput value={amount} onChange={setAmount} />
            <Source page={1} quote="in the amount of $120,000.00" />
          </Field>
          <Field label="Award letter dated" className="sm:col-span-2">
            <input className={inputClass} defaultValue="2027-04-24" />
            <Source page={1} quote="April 24, 2027" />
          </Field>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <Button kind="ghost" onClick={onBack}>
          Back
        </Button>
        <Button kind="navy" onClick={() => onUse({ funder, amount })}>
          Use these details
        </Button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * New Engagement "Read my documents for me" path.                     *
 * ------------------------------------------------------------------ */
const AI_AWARD = 120000
const AI_LINES: [name: string, line: string, amount: number, page: number][] = [
  ['Staff Salaries', 'Line 1', 62634, 3],
  ['Staff Fringe Benefits', 'Line 2', 9775, 3],
  ['Participant Wages', 'Line 19', 20101, 4],
  ['Work Experience', 'Line 26', 10490, 5],
  ['Indirect', 'Line 24', 12052, 5],
]
const usd = (n: number) => `$${n.toLocaleString()}`

/** The record kinds each uploaded file can be, and how they read on screen. */
export const DOC_KINDS = ['award-letter', 'contract', 'proposal'] as const
export type DocKind = (typeof DOC_KINDS)[number]
export const DOC_KIND_LABEL: Record<DocKind, string> = {
  'award-letter': 'Award letter',
  contract: 'Contract',
  proposal: 'Proposal',
}
/** Guess a file's kind from its name; a plain award letter is the default. A simple heuristic; refined once the reader is wired. */
export function guessDocKind(name: string): DocKind {
  const n = name.toLowerCase()
  if (n.includes('contract')) return 'contract'
  if (n.includes('proposal')) return 'proposal'
  return 'award-letter'
}

/* ---- Step 3: choose what type of document each file is --------------------- */
export function ClassifyDocs({
  docs,
  onKind,
}: {
  docs: { name: string; kind: DocKind }[]
  onKind: (i: number, k: DocKind) => void
}) {
  if (docs.length === 0)
    return (
      <p className="text-sm text-soft">No files yet. Go back a step and upload your documents.</p>
    )
  return (
    <div className="grid gap-4">
      <p className="text-sm text-soft">
        Tell us what each file is. This is used to put the right details on the right record.
      </p>
      <div className="grid gap-2">
        {docs.map((d, i) => (
          <div key={d.name} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">📄 {d.name}</span>
            <span className="text-soft" aria-hidden="true">
              →
            </span>
            <label className="sr-only" htmlFor={`doc-${i}`}>
              Type of {d.name}
            </label>
            <select
              id={`doc-${i}`}
              className={`${inputClass} max-w-[16rem]`}
              value={d.kind}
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
    <div className="ad-proc">
      <div className="ad-scan" aria-hidden="true">
        <div className="ad-scan-page">
          {finished ? (
            <>
              <span className="ad-scan-field">
                <span className="ad-scan-lbl" />
                <span className="ad-scan-inp" />
              </span>
              <span className="ad-scan-field">
                <span className="ad-scan-lbl" />
                <span className="ad-scan-inp" />
              </span>
              <span className="ad-scan-field">
                <span className="ad-scan-lbl" />
                <span className="ad-scan-inp" />
              </span>
            </>
          ) : (
            <>
              <span className="ad-scan-line" />
              <span className="ad-scan-line" />
              <span className="ad-scan-line" />
              <span className="ad-scan-line" />
              <span className="ad-scan-line" />
              <span className="ad-scan-beam" />
            </>
          )}
          <span className="ad-spark ad-scan-s1">✨</span>
          <span className="ad-spark ad-scan-s2">✨</span>
        </div>
      </div>
      <p className="ad-proc-label" role="status">
        {finished
          ? 'Everything is ready.'
          : `${PROC_STAGES[Math.min(ran, PROC_STAGES.length - 1)]}…`}
      </p>
      {finished && (
        <div className="ad-proc-next">
          <h3>What comes next</h3>
          <p>You'll walk through a review of what it found.</p>
          <p>
            You'll see the fields it populated marked in{' '}
            <span className="ad-ink-purple">purple</span>.
          </p>
          <p>Anything it couldn't fill in is blank.</p>
          <p>
            Required fields are marked with a red asterisk <i className="ad-req">*</i> and need to
            be filled in.
          </p>
        </div>
      )}
    </div>
  )
}

/* ---- Step 4: review the details (engagement, funder, proposal, award, contract) --- */
export function ReviewDetails({
  section,
  form,
  set,
  kind,
  setKind,
  tracks,
  onToggleTrack,
  workspaces,
  workspace,
}: {
  /** Which review subsection to show: the core details, or the documents (proposal + contract). */
  section: 'details' | 'documents'
  form: EngagementInput
  set: <K extends keyof EngagementInput>(k: K, v: EngagementInput[K]) => void
  kind: EngagementKind | null
  setKind: (k: EngagementKind) => void
  tracks: EngagementTrack[]
  onToggleTrack: (t: EngagementTrack) => void
  workspaces: WorkspaceDto[] | null | undefined
  workspace: WorkspaceDto | undefined
}) {
  const hasCustomFields =
    !!kind && !!workspace && (workspace.customFields ?? []).some((f) => f.kinds.includes(kind))
  return (
    <div className="grid gap-6">
      <Notice tone="info">
        Values the system prefilled from your documents are marked with a ✨ showing where they came
        from. Edit anything that looks off.
      </Notice>

      {section === 'details' && (
        <div>
          <p className="ad-group-title !mb-2">The engagement</p>
          <div className="grid gap-5">
            <fieldset className="ad-field">
              <span>
                Kind<i className="ad-req">*</i>
              </span>
              <div className="ad-kinds">
                {ENGAGEMENT_KINDS.map((k) => (
                  <label key={k} className="ad-kind">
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
              <Source page={1} quote="Workforce Innovation Grant Agreement" />
            </fieldset>
            <Field label="Name" required>
              <input
                className={inputClass}
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
              />
              <Source page={1} quote="Youth Coding Pathways" />
            </Field>
            {workspaces && workspaces.length > 1 && (
              <Field label="Workspace" required hint="Which team keeps this engagement">
                <select
                  className={inputClass}
                  value={form.workspaceId}
                  onChange={(e) => {
                    set('workspaceId', e.target.value)
                    set('customValues', {})
                  }}
                >
                  <option value="">Choose a workspace</option>
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {hasCustomFields && kind && workspace && (
              <div className="grid gap-4 sm:grid-cols-2">
                <p className="ad-group-title !mb-0 sm:col-span-2">Custom Workspace Fields</p>
                <CustomFieldInputs
                  fields={workspace.customFields}
                  kind={kind}
                  values={form.customValues ?? {}}
                  onChange={(v) => set('customValues', v)}
                  showMissing
                />
              </div>
            )}
            <fieldset className="ad-field">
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
          <p className="ad-group-title !mb-2">The funder</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Funding organization">
              <input
                className={inputClass}
                value={form.funder ?? ''}
                onChange={(e) => set('funder', e.target.value)}
              />
              <Source page={1} quote="Lakeshore Workforce Board (LWB)" />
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
            </Field>
            <div className="ad-field sm:col-span-2">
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
          <p className="ad-group-title !mb-2">The proposal</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Proposal name" className="sm:col-span-2">
              <input
                className={inputClass}
                value={form.solicitation ?? ''}
                onChange={(e) => set('solicitation', e.target.value)}
              />
            </Field>
            <Field label="Amount requested">
              <MoneyInput
                value={form.requestedAmount ?? null}
                onChange={(v) => set('requestedAmount', v)}
              />
            </Field>
            <Field label="Submitted on">
              <input
                type="date"
                className={inputClass}
                value={form.proposalSubmittedOn ?? ''}
                onChange={(e) => set('proposalSubmittedOn', e.target.value)}
              />
            </Field>
          </div>
        </div>
      )}

      {section === 'documents' && (
        <div>
          <p className="ad-group-title !mb-2">The award</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Award amount">
              <MoneyInput
                value={form.awardAmount ?? null}
                onChange={(v) => set('awardAmount', v)}
              />
              <Source page={1} quote="in the amount of $120,000.00" />
            </Field>
            <Field label="Award letter dated">
              <input
                type="date"
                className={inputClass}
                value={form.awardedOn ?? ''}
                onChange={(e) => set('awardedOn', e.target.value)}
              />
              <Source page={1} quote="April 24, 2027" />
            </Field>
          </div>
        </div>
      )}

      {section === 'documents' && (
        <div>
          <p className="ad-group-title !mb-2">Contract and reporting</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contract number" className="sm:col-span-2">
              <input
                className={`${inputClass} ad-mono`}
                value={form.number ?? ''}
                onChange={(e) => set('number', e.target.value)}
              />
              <Source page={1} quote="Contract No. LWB-2027-0481" doc="the contract" />
            </Field>
            <Field label="Starts">
              <input
                type="date"
                className={inputClass}
                value={form.periodStart ?? ''}
                onChange={(e) => set('periodStart', e.target.value)}
              />
              <Source page={1} quote="July 1, 2027" doc="the contract" />
            </Field>
            <Field label="Ends">
              <input
                type="date"
                className={inputClass}
                value={form.periodEnd ?? ''}
                onChange={(e) => set('periodEnd', e.target.value)}
              />
              <Source page={1} quote="June 30, 2028" doc="the contract" />
            </Field>
            <Field label="Monthly report due on day">
              <input
                type="number"
                min="1"
                max="28"
                className={`${inputClass} max-w-[8rem]`}
                value={form.reportDueDay ?? 12}
                onChange={(e) => set('reportDueDay', Number(e.target.value))}
              />
              <Source page={2} quote="due by the 12th of each month" doc="the contract" />
            </Field>
            <Field label="Submitted to" hint="The contract specialist: name and email">
              <input
                className={inputClass}
                value={form.reportTo ?? ''}
                onChange={(e) => set('reportTo', e.target.value)}
              />
            </Field>
            <Field label="Prepared by" hint="Who fills the report and signs it">
              <input
                className={inputClass}
                value={form.preparerName ?? ''}
                onChange={(e) => set('preparerName', e.target.value)}
              />
            </Field>
            <Field label="Authorized by" hint="Who signs for the organization">
              <input
                className={inputClass}
                value={form.authorizerName ?? ''}
                onChange={(e) => set('authorizerName', e.target.value)}
              />
            </Field>
          </div>
        </div>
      )}
    </div>
  )
}

/* ---- Step 4, last substep: the drafted budget ------------------------------ */
export function ReviewBudget() {
  const draftTotal = AI_LINES.reduce((s, l) => s + l[2], 0)
  const diff = draftTotal - AI_AWARD
  return (
    <div className="grid gap-4">
      <Notice tone="info">
        The budget drafted from your documents, by report line. Each ✨ shows where that amount was
        read from.
      </Notice>
      <table className="ad-table w-full text-sm">
        <thead>
          <tr>
            <th>Account</th>
            <th>Report line</th>
            <th className="ad-num">Amount</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {AI_LINES.map(([name, line, amt, pg]) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{line}</td>
              <td className="ad-num">{usd(amt)}</td>
              <td>
                <Source page={pg} quote={`${name} … ${usd(amt)}`} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2} className="font-bold">
              Draft total
            </td>
            <td className="ad-num font-bold">{usd(draftTotal)}</td>
            <td />
          </tr>
          <tr>
            <td colSpan={2} className="text-soft">
              Award amount
            </td>
            <td className="ad-num text-soft">{usd(AI_AWARD)}</td>
            <td>
              {diff === 0 ? (
                <Chip tone="ok">matches</Chip>
              ) : (
                <Chip tone="warn">
                  {diff > 0 ? '+' : '−'}
                  {usd(Math.abs(diff))} vs award
                </Chip>
              )}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
