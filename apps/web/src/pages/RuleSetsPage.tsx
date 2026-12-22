import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  RULE_OUTCOMES,
  RULE_OUTCOME_DESCRIPTIONS,
  RULE_OUTCOME_LABELS,
  type RuleEntry,
  type RuleOutcome,
  type RuleSet,
  type RuleSetVersion,
  type WorkspaceDetail,
  type WorkspaceDto,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { shortDate } from '@/lib/format'
import { HandCard } from '@/components/HandCard'
import { AdminHow, AdminToolHead } from '@/pages/AdminPage'
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorNote,
  Field,
  Modal,
  Notice,
  inputClass,
  type Tone,
} from '@/components/ui'
import './rule-sets.css'

type RuleSetsResponse = {
  ruleSets: (RuleSet & { due: boolean })[]
}

const OUTCOME_TONE: Record<RuleOutcome, Tone> = {
  allowed: 'ok',
  'not-allowed': 'danger',
  'needs-approval': 'warn',
  'needs-proof': 'info',
}

function dollarLimit(n: number): string {
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })
}

function limitText(r: RuleEntry): string {
  if (!r.limit) return '—'
  const u = r.limit.unit.trim()
  if (u === '%' || u.startsWith('%')) return `${r.limit.amount}${u}`
  if (/cent/i.test(u)) return `${r.limit.amount}¢ (${u})`
  if (u === 'days' || u === 'months' || u === 'hours') return `${r.limit.amount} ${u}`
  const cleanUnit = u.replace(/^USD\s+/i, '')
  return `${dollarLimit(r.limit.amount)} ${cleanUnit}`.trim()
}

function RuleTable({ rules }: { rules: RuleEntry[] }) {
  return (
    <div className="ad-tablewrap mt-3">
      <table className="ad-table ad-table-fit rs-table">
        <thead>
          <tr>
            <th>Citation</th>
            <th>Covers</th>
            <th>Outcome</th>
            <th>Limit</th>
            <th>Rule</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id}>
              <td className="rs-cite whitespace-nowrap font-semibold">
                {r.url ? (
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-navy underline hover:opacity-80"
                  >
                    {r.citation}
                  </a>
                ) : (
                  r.citation
                )}
              </td>
              <td data-label="Covers">{r.covers}</td>
              <td className="whitespace-nowrap">
                <Chip tone={OUTCOME_TONE[r.outcome]}>{RULE_OUTCOME_LABELS[r.outcome]}</Chip>
              </td>
              <td data-label="Limit" className="text-soft">
                {limitText(r)}
              </td>
              <td>{r.plain}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function VersionBlock({ v }: { v: RuleSetVersion }) {
  return (
    <div className="mt-3">
      <p className="text-xs text-soft">
        <b className="text-ink">{v.version}</b> · Effective{' '}
        {shortDate(`${v.effectiveFrom}T00:00:00Z`)}
      </p>
      <RuleTable rules={v.rules} />
    </div>
  )
}

/**
 * Read-only reference of the shared rule sets, opened from an engagement or its form; `admin` is the same page as the
 * Admin tools tile. Owners and bookkeepers can submit a request for a new rule set with links to official guidelines.
 */
export function RuleSetsPage({ admin = false }: { admin?: boolean }) {
  const api = useApi()
  // The set an engagement's chip links to (/rules#<id>) opens, once the list is in.
  const { hash } = useLocation()
  const { data, error } = useLoad<RuleSetsResponse>('/rule-sets')
  const { data: workspaces } = useLoad<WorkspaceDto[]>(admin ? null : '/workspaces')
  useEffect(() => {
    const row = data && hash ? document.getElementById(hash.slice(1)) : null
    if (!(row instanceof HTMLDetailsElement)) return
    row.open = true
    row.scrollIntoView({ block: 'start' })
  }, [data, hash])
  const manageable = (workspaces ?? []).filter(
    (w) => w.myRole === 'owner' || w.myRole === 'bookkeeper'
  )

  const [wsId, setWsId] = useState('')
  useEffect(() => {
    if (!wsId && manageable.length > 0) setWsId(manageable[0]!.id)
  }, [wsId, manageable])

  const { data: wsDetail, setData: setWsDetail } = useLoad<WorkspaceDetail>(
    wsId ? `/workspaces/${wsId}` : null
  )
  const requests = (wsDetail?.suggestions ?? []).filter((s) => s.kind === 'rule-set')

  const [askOpen, setAskOpen] = useState(false)
  const [name, setName] = useState('')
  const [links, setLinks] = useState<string[]>([''])
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  const submitRequest = async (ev: React.FormEvent) => {
    ev.preventDefault()
    const cleanName = name.trim()
    const cleanLinks = links.map((l) => l.trim()).filter(Boolean)
    if (!cleanName) {
      setFormError('Name the rule set to request.')
      return
    }
    if (cleanLinks.length === 0) {
      setFormError('Add at least one link to the official document or guidelines.')
      return
    }
    setBusy(true)
    setFormError(null)
    try {
      const updated = await api.post<WorkspaceDetail>(`/workspaces/${wsId}/suggestions`, {
        kind: 'rule-set',
        name: cleanName,
        links: cleanLinks,
      })
      setWsDetail(updated)
      setName('')
      setLinks([''])
      setAskOpen(false)
      setSavedMsg(
        'Rule set request saved. Platform admins review requests before adding a new set.'
      )
    } catch (e) {
      setFormError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {admin ? (
        <AdminToolHead to="/admin/rule-sets" />
      ) : (
        <div className="ad-head">
          <div>
            <p className="ad-eyebrow">Compliance reference</p>
            <h1 className="ad-h1">Rule sets</h1>
            <p className="ad-sub">
              The shared regulations an engagement can pick from. For reference: no month check
              reads them yet. Not legal advice: each rule says what the regulation says and links to
              its source; a person decides.
            </p>
          </div>
          {manageable.length > 0 && (
            <Button kind="navy" onClick={() => setAskOpen(true)}>
              Ask for a new rule set
            </Button>
          )}
        </div>
      )}

      {savedMsg && (
        <Notice tone="ok" fade>
          {savedMsg}
        </Notice>
      )}
      <ErrorNote message={error} />

      <div className="rs-grid grid gap-5">
        {!admin && (
          <HandCard
            title="The award's own terms"
            icon="📄"
            lead="Your award letter and signed contract live on each engagement—and when they differ from shared regulations, the award's own terms win."
          >
            <p>
              Set the award's own terms during engagement setup or from <b>Edit details</b> on any
              engagement: administrative cost caps, foreign travel bans, waived prior approvals,
              per-day or mileage caps, and funder-specific reporting clauses.
            </p>
          </HandCard>
        )}

        {!data && !error && <Empty>Loading rule sets…</Empty>}

        {data && (
          <Card eyebrow="Read only" title="The shared rule sets">
            <div className="rs-legend">
              <p className="text-sm font-bold text-navy">What the outcome tags mean</p>
              <ul>
                {RULE_OUTCOMES.map((o) => (
                  <li key={o} className="rs-help-item">
                    <Chip tone={OUTCOME_TONE[o]}>{RULE_OUTCOME_LABELS[o]}</Chip>
                    <span>{RULE_OUTCOME_DESCRIPTIONS[o]}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rs-list">
              {data.ruleSets.map((s) => {
                const latest = s.versions[s.versions.length - 1]
                const earlier = s.versions.slice(0, -1).reverse()
                return (
                  <details key={s.id} id={s.id} className="rs-row">
                    <summary className="rs-sum">
                      <span className="rs-num">Rule set {s.number}</span>
                      <span className="rs-name">{s.name}</span>
                      <span className="rs-applies">Applies to: {s.awards}</span>
                      {s.due ? (
                        <Chip tone="warn" fill>
                          Due for update ({s.updateDue})
                        </Chip>
                      ) : (
                        <Chip tone="ok">Current</Chip>
                      )}
                    </summary>
                    <div className="rs-body">
                      <p className="text-sm text-soft">{s.summary}</p>
                      {latest && <VersionBlock v={latest} />}
                      {earlier.length > 0 && (
                        <details className="mt-4 text-sm">
                          <summary className="cursor-pointer font-semibold text-navy">
                            Earlier{' '}
                            {earlier.length === 1 ? 'version' : `versions (${earlier.length})`} —
                            kept for charges dated under them
                          </summary>
                          <div className="mt-2 grid gap-4 border-t border-line pt-2">
                            {earlier.map((v) => (
                              <VersionBlock key={v.version} v={v} />
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  </details>
                )
              })}
            </div>
            {admin && <AdminHow to="/admin/rule-sets" />}
          </Card>
        )}

        {requests.length > 0 && (
          <Card
            title={`Requested rule sets (${wsDetail?.name ?? ''})`}
            eyebrow="Submitted by your team"
          >
            <ul className="ad-rows">
              {requests.map((r) => (
                <li key={r.id} className="ad-row">
                  <span className="ad-row-main">
                    <b>{r.text}</b>
                    <span>
                      {r.by} · {shortDate(r.createdAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {askOpen && (
        <Modal title="Ask for a new rule set" onClose={() => setAskOpen(false)}>
          <form onSubmit={submitRequest} className="grid gap-4">
            <ErrorNote message={formError} />
            {manageable.length > 1 ? (
              <Field label="Workspace">
                <select
                  className={inputClass}
                  value={wsId}
                  onChange={(e) => setWsId(e.target.value)}
                >
                  {manageable.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              manageable[0] && (
                <Field label="Workspace">
                  <div className="ad-static">{manageable[0].name}</div>
                </Field>
              )
            )}
            <Field
              label="Rule set name"
              required
              hint="e.g. Delaware Department of Labor Youth Guidelines"
            >
              <input
                className={inputClass}
                value={name}
                maxLength={150}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </Field>
            <Field
              label="Links to official documents or guidelines"
              required
              hint="Paste one or more web links (http:// or https://) to the official text."
            >
              <div className="grid gap-2">
                {links.map((link, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="url"
                      className={inputClass}
                      placeholder="https://..."
                      value={link}
                      onChange={(e) =>
                        setLinks((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))
                      }
                      required={i === 0}
                    />
                    {links.length > 1 && (
                      <Button
                        kind="ghost"
                        size="sm"
                        className="text-danger"
                        onClick={() => setLinks((prev) => prev.filter((_, j) => j !== i))}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                ))}
                {links.length < 10 && (
                  <div>
                    <Button kind="navy" size="sm" onClick={() => setLinks((prev) => [...prev, ''])}>
                      + Add another link
                    </Button>
                  </div>
                )}
              </div>
            </Field>
            <div className="flex justify-end gap-2">
              <Button kind="ghost" onClick={() => setAskOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" kind="navy" disabled={busy}>
                Submit request
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
