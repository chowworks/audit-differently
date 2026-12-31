import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  retentionError,
  retentionWords,
  type EngagementRetention,
  type WorkspaceDetail,
} from '@ad/types'
import { ActionRow } from '@/components/DangerZone'
import { useSystemValues } from '@/hooks/useSystemValues'
import { HandCard } from '@/components/HandCard'
import { Button, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { useApi } from '@/hooks/useApi'
import { shortDate } from '@/lib/format'

/**
 * How long documents are kept (#238): the workspace's setting in File Management and each engagement's in its
 * Engagement Documentation. Owners change it. When the time is up the owner is reminded to export and delete; nothing
 * is ever deleted on its own (owner's decision, 2026-12-22).
 */

type Choice = 'workspace' | 'indefinite' | 'years'

const keptWords = (years: number | null) =>
  years == null ? 'indefinitely' : `${retentionWords(years)} after the award date`

function RetentionModal({
  title,
  workspaceYears,
  start,
  onSave,
  onClose,
}: {
  title: string
  /** An engagement's dialog: offers "Use the workspace's setting", which keeps this many years (null: indefinitely). */
  workspaceYears?: number | null
  start: { choice: Choice; years: number | null }
  onSave: (choice: Choice, years: number | null) => Promise<void>
  onClose: () => void
}) {
  const most = useSystemValues()['max-retention-years']
  const [choice, setChoice] = useState<Choice>(start.choice)
  const [years, setYears] = useState(start.years == null ? '' : String(start.years))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const n = years.trim() === '' ? NaN : Number(years)
  const yearsError =
    choice === 'years' ? (Number.isNaN(n) ? 'Enter how many years' : retentionError(n, most)) : null
  const engagement = workspaceYears !== undefined
  const save = async () => {
    if (yearsError) return
    setBusy(true)
    setError(null)
    try {
      await onSave(choice, choice === 'years' ? n : null)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <ErrorNote message={error} />
      <p className="mb-3 text-sm">
        The time counts from {engagement ? "this engagement's" : "each engagement's"} award date.
        When it is up, you are reminded to export and delete. Nothing is deleted on its own.
      </p>
      <div className="aud-kinds mb-4">
        {engagement && (
          <label className="aud-kind">
            <input
              type="radio"
              name="retention"
              checked={choice === 'workspace'}
              onChange={() => setChoice('workspace')}
            />
            <b>Use the workspace&apos;s setting</b>
            <span>Keep {keptWords(workspaceYears ?? null)}.</span>
          </label>
        )}
        <label className="aud-kind">
          <input
            type="radio"
            name="retention"
            checked={choice === 'indefinite'}
            onChange={() => setChoice('indefinite')}
          />
          <b>Keep indefinitely</b>
          <span>Documents stay until an owner deletes the engagement.</span>
        </label>
        <label className="aud-kind">
          <input
            type="radio"
            name="retention"
            checked={choice === 'years'}
            onChange={() => setChoice('years')}
          />
          <b>Keep for a number of years</b>
          <span>As the contract or the funder&apos;s rules say, for example 3 years.</span>
        </label>
      </div>
      {choice === 'years' && (
        <Field
          label="Years after the award date"
          hint={`Whole years, 1 to ${most}`}
          error={years.trim() === '' ? null : yearsError}
          className="mb-4 max-w-[220px]"
        >
          <input
            type="number"
            className={inputClass}
            min={1}
            max={most}
            step={1}
            inputMode="numeric"
            value={years}
            onChange={(e) => setYears(e.target.value)}
          />
        </Field>
      )}
      <div className="flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button kind="navy" disabled={busy || !!yearsError} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Modal>
  )
}

/** File Management (owners): the workspace's setting with Change, and the engagements whose time is up. */
export function WorkspaceRetention({
  workspace: w,
  onSaved,
}: {
  workspace: WorkspaceDetail
  onSaved: (w: WorkspaceDetail) => void
}) {
  const api = useApi()
  const [open, setOpen] = useState(false)
  const years = w.retentionYears ?? null
  return (
    <>
      <ActionRow
        title="How long documents are kept"
        action={
          w.canManage && (
            <Button kind="navy" size="sm" onClick={() => setOpen(true)}>
              Change…
            </Button>
          )
        }
      >
        {years == null ? 'Indefinitely' : `${retentionWords(years)} after each award date`}. An
        engagement may have its own.
      </ActionRow>
      {w.retentionEnded.length > 0 && (
        <HandCard
          icon="🗂️"
          title="Retention period ended"
          lead={
            w.retentionEnded.length === 1
              ? 'One engagement is past its retention period.'
              : `${w.retentionEnded.length} engagements are past their retention period.`
          }
        >
          <ul className="aud-hand-steps !list-disc">
            {w.retentionEnded.map((e) => (
              <li key={e.id}>
                <Link to={`/engagements/${e.id}#danger-zone`}>{e.name}</Link>: ended{' '}
                {shortDate(e.endsOn)}
              </li>
            ))}
          </ul>
          <p>
            Nothing is deleted on its own. When you are ready, export and delete each from its
            page&apos;s Danger zone.
          </p>
        </HandCard>
      )}
      {open && (
        <RetentionModal
          title="How long documents are kept"
          start={{ choice: years == null ? 'indefinite' : 'years', years }}
          onClose={() => setOpen(false)}
          onSave={async (choice, n) => {
            onSaved(
              await api.patch<WorkspaceDetail>(`/workspaces/${w.id}/lists`, {
                retentionYears: choice === 'years' ? n : null,
              })
            )
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

/** Engagement Documentation: how long this engagement's documents are kept, and the owners' reminder once it is up. */
export function EngagementRetentionNote({
  engagementId,
  retention: r,
  owner,
  onSaved,
}: {
  engagementId: string
  retention: EngagementRetention
  owner: boolean
  onSaved: (r: EngagementRetention) => void
}) {
  const api = useApi()
  const [open, setOpen] = useState(false)
  // Only the workspace's is named: a change there changes this engagement too. Its own needs no label.
  const whose = r.own ? '' : " (the workspace's setting)"
  const line =
    r.years == null
      ? `Kept indefinitely${whose}.`
      : r.endsOn
        ? `Kept until ${shortDate(r.endsOn)}: ${retentionWords(r.years)} after the award date${whose}.`
        : `Kept ${retentionWords(r.years)} after the award date${whose}. Add the award letter's date to see when that is.`
  return (
    <div className="mb-4 grid gap-3">
      {r.ended && owner ? (
        // The reminder holds the setting and its Change, so the line under it would only repeat the date.
        <HandCard
          icon="🗂️"
          title="Retention period ended"
          lead={`Its documents were to be kept until ${shortDate(r.endsOn)}.`}
        >
          <p>
            Nothing is deleted on its own. When you are ready, export and delete this engagement
            from its page&apos;s{' '}
            <Link to={`/engagements/${engagementId}#danger-zone`}>Danger zone</Link>.
          </p>
          <p>
            Kept {retentionWords(r.years)} after the award date{whose}.{' '}
            <button
              type="button"
              className="font-semibold text-[var(--brand)] hover:underline"
              onClick={() => setOpen(true)}
            >
              Change setting
            </button>
          </p>
        </HandCard>
      ) : (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span>
            <span aria-hidden="true">🗂️ </span>
            {line}
          </span>
          {owner && (
            <Button kind="navy" size="sm" onClick={() => setOpen(true)}>
              Change
            </Button>
          )}
        </p>
      )}
      {open && (
        <RetentionModal
          title="How long this engagement's documents are kept"
          workspaceYears={r.workspaceYears}
          start={{
            choice: !r.own ? 'workspace' : r.years == null ? 'indefinite' : 'years',
            years: r.own ? r.years : r.workspaceYears,
          }}
          onClose={() => setOpen(false)}
          onSave={async (choice, n) => {
            onSaved(
              await api.patch<EngagementRetention>(`/engagements/${engagementId}/retention`, {
                own: choice !== 'workspace',
                years: choice === 'years' ? n : null,
              })
            )
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}
