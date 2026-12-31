import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { WorkspaceRuleSetsDto, WorkspaceRuleSetsPreview } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { RuleSetChips } from '@/components/RuleSetChips'
import { ruleSetOptions } from '@/components/RuleSetsField'
import { Button, Card, ErrorNote, Notice } from '@/components/ui'
import { recheckProblem } from './SpendingKinds'

/** A rule set by its full name, as the pickers show it ("1. Federal cost principles"). */
const nameOf = (id: string) => ruleSetOptions([id]).find((o) => o.value === id)?.label ?? id

/**
 * Configuration Data's Define Default Rule Sets (#116; owner's feedback on #245): the rule sets every engagement
 * follows unless it keeps its own, as chips like a tag's values. Owners add or remove one in place, after seeing what
 * the change checks again (a change to many months: one confirm, from the same code that saves); bookkeepers read them.
 */
export function WorkspaceRuleSetsCard({ workspaceId }: { workspaceId: string }) {
  const path = `/workspaces/${workspaceId}/rule-sets`
  const api = useApi()
  const { data, error, setData } = useLoad<WorkspaceRuleSetsDto>(path)
  const [preview, setPreview] = useState<WorkspaceRuleSetsPreview | null>(null)
  // The change waiting for its confirm: the new list, and what it does in words ("Add 3. WIOA").
  const [pending, setPending] = useState<{ next: string[]; what: string; done: string } | null>(
    null
  )
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const canEdit = !!data?.canEdit

  // What a change checks again: the engagements that follow the defaults, worked out by the code that saves.
  useEffect(() => {
    if (!canEdit) return
    let live = true
    api
      .post<WorkspaceRuleSetsPreview>(`${path}/preview`, { ruleSets: data?.ruleSets ?? [] })
      .then((p) => live && setPreview(p))
      .catch((e: Error) => live && setProblem(e.message))
    return () => {
      live = false
    }
  }, [api, path, canEdit, data?.ruleSets])

  const save = async () => {
    if (!pending) return
    setBusy(true)
    setProblem(null)
    try {
      const out = await api.put<WorkspaceRuleSetsDto>(path, { ruleSets: pending.next })
      setData(out)
      setDone(pending.done)
      setPending(null)
      setProblem(recheckProblem(out.rechecked))
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const months = preview?.engagements.reduce((n, e) => n + e.months, 0) ?? 0
  const own = data?.engagements.filter((e) => e.own) ?? []

  return (
    <Card id="rule-sets" title="Define Default Rule Sets">
      <p className="mb-3 text-sm text-soft">
        The regulations every engagement follows by default. An engagement whose award names other
        regulations can keep its own rule sets instead (Edit rule sets, on its Engagement details).
        Its award&apos;s own terms (admin cap, waived approvals, daily caps) are set on the
        engagement and win over these.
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
          <div className="aud-field">
            <span>Default rule sets</span>
            <RuleSetChips
              label="Default rule sets"
              value={pending?.next ?? data.ruleSets}
              disabled={busy || !!pending || (canEdit && !preview)}
              onAdd={
                canEdit
                  ? (id) =>
                      setPending({
                        next: [...data.ruleSets, id],
                        what: `Add ${nameOf(id)}?`,
                        done: `Added ${nameOf(id)}.`,
                      })
                  : undefined
              }
              onRemove={
                canEdit
                  ? (id) =>
                      setPending({
                        next: data.ruleSets.filter((x) => x !== id),
                        what: `Remove ${nameOf(id)}?`,
                        done: `Removed ${nameOf(id)}.`,
                      })
                  : undefined
              }
            />
            {!canEdit && <small>An owner chooses them.</small>}
            <Link to="/rule-sets" target="_blank" className="text-xs font-semibold underline">
              Browse or request rule sets
            </Link>
          </div>
          {pending && preview && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-[var(--yellow-line)] border-l-4 bg-[var(--yellow-soft)] p-3.5 text-sm text-[var(--yellow-ink)]"
            >
              <p className="mb-1 font-bold">⚠ Are you sure? {pending.what}</p>
              {preview.engagements.length
                ? `This checks ${months === 1 ? '1 month' : `${months} months`} again: ${preview.engagements
                    .map((e) => `${e.name} (${e.months === 1 ? '1 month' : `${e.months} months`})`)
                    .join(', ')}.`
                : 'No engagement follows the defaults yet, so no month is checked again.'}{' '}
              {preview.own.length
                ? `${preview.own.map((e) => e.name).join(', ')} ${
                    preview.own.length === 1 ? 'keeps its' : 'keep their'
                  } own rule sets and ${preview.own.length === 1 ? "doesn't" : "don't"} change. `
                : ''}
              <span>
                No month is sent back: cost checks only need attention, and decisions already made
                stay.
              </span>
              <div className="mt-3 flex gap-2">
                <Button size="sm" kind="navy" onClick={save} disabled={busy}>
                  {pending.next.length > data.ruleSets.length ? 'Yes, add it' : 'Yes, remove it'}
                </Button>
                <Button size="sm" kind="ghost" onClick={() => setPending(null)} disabled={busy}>
                  No, keep it as is
                </Button>
              </div>
            </div>
          )}
          {own.length > 0 && (
            <div className="mt-5">
              <p className="text-sm font-bold text-navy">Engagements with a Rule Set Override</p>
              <div className="aud-tablewrap mt-2">
                <table className="aud-table">
                  <thead>
                    <tr>
                      <th>Engagement</th>
                      <th>Rule Set Override</th>
                      <th aria-label="Open the engagement" />
                    </tr>
                  </thead>
                  <tbody>
                    {own.map((e) => (
                      <tr key={e.id}>
                        <td>{e.name}</td>
                        <td>
                          <RuleSetChips label={`${e.name}'s rule sets`} value={e.ruleSets} />
                          <span className="aud-table-sub">
                            A change to the defaults doesn&apos;t reach it.
                          </span>
                        </td>
                        <td className="aud-num">
                          <Link to={`/engagements/${e.id}`}>Open engagement</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
