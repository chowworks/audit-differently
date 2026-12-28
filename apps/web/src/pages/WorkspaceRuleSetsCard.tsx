import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { WorkspaceRuleSetsDto, WorkspaceRuleSetsPreview } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { MultiSelect } from '@/components/MultiSelect'
import { ruleSetOptions } from '@/components/RuleSetsField'
import { Button, Card, Chip, ErrorNote, Modal, Notice } from '@/components/ui'
import { recheckProblem } from './SpendingKinds'

/** A rule set by its full name, as the pickers show it ("1. Federal cost principles"). */
const nameOf = (id: string) => ruleSetOptions([id]).find((o) => o.value === id)?.label ?? id

/**
 * Configuration Data's Rule sets card (#116; owner's decision, 2026-12-24): the rule sets every engagement follows,
 * and which engagements keep their own list instead. Owners change them, after seeing what a change checks again;
 * bookkeepers read them.
 */
export function WorkspaceRuleSetsCard({ workspaceId }: { workspaceId: string }) {
  const path = `/workspaces/${workspaceId}/rule-sets`
  const { data, error, setData } = useLoad<WorkspaceRuleSetsDto>(path)
  const [editing, setEditing] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  return (
    <Card
      id="rule-sets"
      title="Rule sets"
      aside={
        data?.canEdit && (
          <Button kind="navy" size="sm" onClick={() => setEditing(true)}>
            Edit
          </Button>
        )
      }
    >
      <p className="mb-3 text-sm text-soft">
        The regulations every engagement follows. An engagement can keep its own list instead. Its
        award&apos;s own terms (admin cap, waived approvals, daily caps) are set on the engagement
        and win over these.
      </p>
      <ErrorNote message={error} />
      {done && (
        <Notice tone="ok" fade>
          {done}
        </Notice>
      )}
      {problem && <Notice tone="warn">{problem}</Notice>}
      {data && (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {data.ruleSets.length ? (
              data.ruleSets.map((id) => (
                <Chip key={id} tone="info">
                  {nameOf(id)}
                </Chip>
              ))
            ) : (
              <span className="text-sm text-soft">
                None yet.{' '}
                {data.canEdit
                  ? 'Choose the regulations your engagements follow.'
                  : 'An owner chooses them.'}
              </span>
            )}
          </div>
          {data.engagements.length > 0 && (
            <div className="ad-tablewrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    <th>Engagement</th>
                    <th>Rule sets it follows</th>
                    <th aria-label="Open the engagement" />
                  </tr>
                </thead>
                <tbody>
                  {data.engagements.map((e) => (
                    <tr key={e.id}>
                      <td>{e.name}</td>
                      <td>
                        {e.own ? (
                          <>
                            <b>Its own:</b>{' '}
                            {e.ruleSets.length ? e.ruleSets.map(nameOf).join(', ') : 'none'}
                            <span className="ad-table-sub">
                              Set on the engagement. A change here doesn&apos;t reach it.
                            </span>
                          </>
                        ) : (
                          "The workspace's"
                        )}
                      </td>
                      <td className="ad-num">
                        {e.own && <Link to={`/engagements/${e.id}`}>Open engagement</Link>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {editing && data && (
        <RuleSetsModal
          path={path}
          now={data.ruleSets}
          onClose={() => setEditing(false)}
          onSaved={(out, said) => {
            setData(out)
            setEditing(false)
            setDone(said)
            setProblem(recheckProblem(out.rechecked))
          }}
        />
      )}
    </Card>
  )
}

/** Edit: the picker, and what saving checks again, from the same code that saves. */
function RuleSetsModal({
  path,
  now,
  onClose,
  onSaved,
}: {
  path: string
  now: string[]
  onClose: () => void
  onSaved: (out: WorkspaceRuleSetsDto, said: string) => void
}) {
  const api = useApi()
  const [pick, setPick] = useState<string[]>(now)
  const [preview, setPreview] = useState<WorkspaceRuleSetsPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Each "Try again" asks for the preview once more.
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let live = true
    api
      .post<WorkspaceRuleSetsPreview>(`${path}/preview`, { ruleSets: now })
      .then((p) => live && setPreview(p))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [api, path, now, tries])

  const unchanged = [...pick].sort().join() === [...now].sort().join()
  const months = preview?.engagements.reduce((n, e) => n + e.months, 0) ?? 0
  const save = async () => {
    if (unchanged) return onClose()
    setBusy(true)
    setError(null)
    try {
      const out = await api.put<WorkspaceRuleSetsDto>(path, { ruleSets: pick })
      onSaved(
        out,
        months ? 'Rule sets saved. Their months were checked again.' : 'Rule sets saved.'
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Rule sets for every engagement" onClose={onClose}>
      <ErrorNote message={error} />
      {!preview && error && (
        <Button
          kind="navy"
          size="sm"
          onClick={() => {
            setError(null)
            setTries((n) => n + 1)
          }}
        >
          Try again
        </Button>
      )}
      <div className="ad-field">
        <span>Applicable rule sets</span>
        <MultiSelect
          label="Applicable rule sets"
          options={ruleSetOptions(pick)}
          value={pick}
          onChange={setPick}
          placeholder="Choose the rule sets your engagements follow"
        />
      </div>
      {preview && !unchanged && (
        <div className="mt-4 rounded-lg bg-surface-alt p-3.5 text-sm">
          {preview.engagements.length ? (
            <>
              <b>Saving checks these again</b>
              <ul className="mt-1.5 list-disc pl-5">
                {preview.engagements.map((e) => (
                  <li key={e.id}>
                    {e.name}: {e.months === 1 ? '1 month' : `${e.months} months`}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <b>No engagement follows the workspace&apos;s rule sets yet.</b>
          )}
          <p className="mt-1.5 text-soft">
            {preview.own.length
              ? `${preview.own.map((e) => e.name).join(', ')} ${
                  preview.own.length === 1 ? 'keeps its' : 'keep their'
                } own list and ${preview.own.length === 1 ? "doesn't" : "don't"} change. `
              : ''}
            No month is sent back: cost checks only need attention, and decisions already made stay.
          </p>
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        {/* What saving checks again shows before anything is saved: Save waits for it (a change to many months). */}
        <Button kind="navy" onClick={save} disabled={busy || (!preview && !unchanged)}>
          Save
        </Button>
      </div>
    </Modal>
  )
}
