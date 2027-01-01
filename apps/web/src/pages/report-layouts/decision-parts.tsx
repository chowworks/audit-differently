import type { ReactNode } from 'react'
import {
  CHECK_DECISION_LABELS,
  DECISION_COMMENT_MAX,
  type CheckDecision,
  type CheckDecisionDto,
  type ReportDetail,
} from '@ad/types'
import { Button, Field, inputClass } from '@/components/ui'
import { shortDate } from '@/lib/format'

/**
 * The parts every check a person decides is made of (#116, #204): the cost rule check and the checks that compare
 * records share them, so each reads and works the same. Keep it, Fix the data or Exclude it, with an explanation; Fix the
 * data saves nothing, and its Check again says whether the check still applies.
 */

/** When the month's checks last ran, in words: "today at 2:17 PM", "yesterday at 9:05 AM" or "Dec 3 at 4:40 PM". */
export function ranWords(at: string, now = new Date()): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86_400_000)
  if (days === 0) return `today at ${time}`
  if (days === 1) return `yesterday at ${time}`
  const date = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
  return `${date} at ${time}`
}

export const clock = (at: string) =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** The month checks itself again after every change: said where people wonder whether their change counted. */
export function ChecksRan({
  at,
  updates,
  testId,
}: {
  at: string | null | undefined
  /** What it updates by itself on: "the expense, Map Financial Categories or the rule sets". */
  updates: string
  testId: string
}) {
  if (!at) return null
  return (
    <p className="aud-cost-checked" data-testid={testId}>
      <span aria-hidden="true">↻</span>
      <span>
        <b>Checked again {ranWords(at)}.</b> This check updates by itself when {updates} change.
      </span>
    </p>
  )
}

/**
 * Whether a decision waits for the month to be reopened: Exclude it, and any change away from it (it charges the
 * expense to the grant again), change the expense, which a closed or submitted month's can't be. Fix the data saves
 * nothing, so it never waits.
 */
export const waitsFor = (r: ReportDetail, decided: CheckDecisionDto | null | undefined) => {
  const locked = r.status !== 'draft'
  const wasExcluded = decided?.decision === 'exclude'
  return (v: CheckDecision) => v !== 'fix' && locked && (v !== 'keep' || wasExcluded)
}

/** What was decided, who and when, with Change decision. */
export function WhatWasDecided({
  decided,
  ranAt,
  updates,
  testPrefix,
  onChange,
}: {
  decided: CheckDecisionDto
  ranAt: string | null | undefined
  updates: string
  testPrefix: string
  onChange: () => void
}) {
  const wasExcluded = decided.decision === 'exclude'
  return (
    <div className="mt-4">
      <p className="text-sm font-bold">What was decided</p>
      <div className="aud-cost-opt is-on mt-2" data-testid={`${testPrefix}-decision`}>
        <span>
          <b className={wasExcluded ? 'text-soft' : 'text-ok'}>
            {wasExcluded ? '⊘' : '✓'} {CHECK_DECISION_LABELS[decided.decision]}
            {decided.by ? ` · ${decided.by}` : ''} · {shortDate(decided.at)}
          </b>
          <span className="aud-table-sub">{decided.comment}</span>
        </span>
      </div>
      {wasExcluded && (
        <p className="mt-2 text-sm text-soft">
          Not on the funder’s report or in anything the auditor sees. Change decision brings it back
          to the grant.
        </p>
      )}
      <ChecksRan at={ranAt} updates={updates} testId={`${testPrefix}-checked`} />
      <button type="button" className="aud-linkbtn mt-2 text-sm font-bold" onClick={onChange}>
        Change decision
      </button>
    </div>
  )
}

/** The words under Exclude it: what it does, or why it waits for the month to be reopened. */
export const excludeWords = (r: ReportDetail, waits: boolean) =>
  waits
    ? r.status === 'submitted'
      ? 'Reopen the month first; the funder then needs a corrected report'
      : 'Reopen the month first'
    : 'Not charged to the grant: we’re paying for it ourselves. It leaves the grant’s totals and the auditor’s view.'

/** The last step of How to clear it, the same on every check: Exclude it, and what it does. */
export function ExcludeStep({ locked }: { locked: boolean }) {
  return (
    <li>
      <b>It can’t be charged to the grant:</b> {locked ? 'reopen the month, then choose' : 'choose'}{' '}
      Exclude it and say who is paying for it. It stays on this month for you, at $0.00 charged, and
      leaves the grant’s totals, the funder’s report and everything the auditor sees.
    </li>
  )
}

/** What will you do? Keep it, Fix the data or Exclude it, each with its one line. */
export function DecisionChoices({
  decision,
  onChoose,
  waits,
  subs,
  problem,
}: {
  decision: CheckDecision | null
  onChoose: (v: CheckDecision) => void
  waits: (v: CheckDecision) => boolean
  subs: Record<'keep' | 'fix' | 'exclude', string>
  problem: string | null
}) {
  const labels = { keep: 'Keep it', fix: 'Fix the data', exclude: 'Exclude it' } as const
  return (
    <fieldset className="mt-4 border-t border-line pt-3">
      <legend className="sr-only">What will you do?</legend>
      <p className="text-sm font-bold">What will you do?</p>
      <div className="mt-2 grid gap-2">
        {(['keep', 'fix', 'exclude'] as const).map((v) => (
          <label key={v} className={`aud-cost-opt ${decision === v ? 'is-on' : ''}`}>
            <input
              type="radio"
              name="decision"
              checked={decision === v}
              disabled={waits(v)}
              onChange={() => onChoose(v)}
            />
            <span>
              <b>{labels[v]}</b>
              <span className="aud-table-sub">{subs[v]}</span>
            </span>
          </label>
        ))}
      </div>
      {problem && (
        <small className="aud-field-error" role="alert">
          {problem}
        </small>
      )}
    </fieldset>
  )
}

/** The explanation kept with a decision, and what is wrong with it once Save was tried. */
export const explanationProblem = (tried: boolean, comment: string) =>
  tried && !comment.trim()
    ? 'Write an explanation: it is kept with the decision.'
    : comment.length > DECISION_COMMENT_MAX
      ? `Keep it to ${DECISION_COMMENT_MAX} characters.`
      : null

export function ExplanationField({
  value,
  onChange,
  error,
}: {
  value: string
  onChange: (v: string) => void
  error: string | null
}) {
  return (
    <Field label="Explanation" required error={error} className="mt-3">
      <textarea
        className={inputClass}
        rows={3}
        value={value}
        maxLength={DECISION_COMMENT_MAX + 100}
        onChange={(ev) => onChange(ev.target.value)}
      />
    </Field>
  )
}

/** Fix the data: the ways to clear it, then Check again, which runs the month's checks on the server. */
export function FixPanel({
  ways,
  checking,
  onCheckAgain,
  still,
  testPrefix,
}: {
  ways: ReactNode
  checking: boolean
  onCheckAgain: () => void
  /** What the last Check again found when the check still applies. */
  still: ReactNode
  testPrefix: string
}) {
  return (
    <div className="aud-cost-fix" data-testid={`${testPrefix}-fix`}>
      <b>Ways to clear it</b>
      <ol>{ways}</ol>
      <div className="aud-cost-fix-again">
        <Button kind="secondary" onClick={onCheckAgain} disabled={checking}>
          {checking ? 'Checking…' : '↻ Check again'}
        </Button>
        <span className="text-soft">
          Changed it in your financial records? Import the month again first.
        </span>
      </div>
      {still && (
        <p
          className="aud-cost-fix-still"
          role="status"
          data-testid={`${testPrefix}-recheck-result`}
        >
          <b>{still}</b>
        </p>
      )}
    </div>
  )
}

/** "Cost rule check 1 of 3 this month", with Previous and Next, then Cancel and Save decision, or Close. */
export function CheckFooter({
  name,
  at,
  count,
  busy,
  onGo,
  saving,
  onCancel,
  onSave,
  onClose,
}: {
  /** "Cost rule check", "Check". */
  name: string
  at: number
  count: number
  busy: boolean
  onGo: (index: number) => void
  /** Choosing a decision to save: Cancel and Save decision; otherwise Close. */
  saving: boolean
  onCancel: () => void
  onSave: () => void
  onClose: () => void
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm text-soft">
        {name} {at + 1} of {count} this month
        {count > 1 && (
          <>
            {' · '}
            <Button kind="ghost" size="sm" disabled={busy || at === 0} onClick={() => onGo(at - 1)}>
              ‹ Previous
            </Button>
            <Button
              kind="ghost"
              size="sm"
              disabled={busy || at === count - 1}
              onClick={() => onGo(at + 1)}
            >
              Next ›
            </Button>
          </>
        )}
      </span>
      {saving ? (
        <span className="flex gap-2">
          <Button kind="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button kind="navy" onClick={onSave} disabled={busy}>
            Save decision
          </Button>
        </span>
      ) : (
        <Button kind="navy" onClick={onClose}>
          Close
        </Button>
      )}
    </div>
  )
}
