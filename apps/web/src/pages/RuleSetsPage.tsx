import { useEffect, useId, useState } from 'react'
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
import { SourceWatchCard } from '@/pages/SourceWatchCard'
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
    <div className="aud-tablewrap mt-3">
      <table className="aud-table aud-table-fit rs-table">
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

/** A web address the server takes for a rule-set request: http:// or https:// only. */
function isWebLink(text: string): boolean {
  try {
    const u = new URL(text)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Every problem with a rule-set request at once, as the server checks it (workspaces.service.ts `suggest`): the name,
 * each link by its place in the list, and the whole request's length.
 */
function requestProblems(
  name: string,
  links: string[]
): { name?: string; links: (string | undefined)[]; all?: string } {
  const cleanName = name.trim()
  const cleanLinks = links.map((l) => l.trim()).filter(Boolean)
  const out: { name?: string; links: (string | undefined)[]; all?: string } = {
    links: links.map((l) =>
      l.trim() && !isWebLink(l.trim())
        ? 'Enter a web address that starts with http:// or https://'
        : undefined
    ),
  }
  if (!cleanName) out.name = 'Name the rule set to request'
  else if (cleanName.length > 150)
    out.name = `Keep it to 150 characters (this is ${cleanName.length})`
  if (cleanLinks.length === 0)
    out.links[0] = 'Add at least one link to the official document or guidelines'
  const text = `${cleanName} — ${cleanLinks.join(', ')}`
  if (text.length > 1000)
    out.all = `Keep the name and links to 1000 characters in all (this is ${text.length})`
  return out
}

/**
 * Read-only reference of the shared rule sets, one page for everyone: opened from the account menu, an engagement, its
 * form or the Admin tools tile. Owners and bookkeepers can submit a request for a new rule set with links to official
 * guidelines. `admin` shows it in the Admin tools frame (/admin/rule-sets).
 */
export function RuleSetsPage({ admin = false }: { admin?: boolean }) {
  const api = useApi()
  // The set an engagement's chip links to (/rule-sets#<id>) opens, once the list is in.
  const { hash } = useLocation()
  const { data, error } = useLoad<RuleSetsResponse>(admin ? '/admin/rule-sets' : '/rule-sets')
  const { data: workspaces } = useLoad<WorkspaceDto[]>('/workspaces')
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
  // Set once Submit found a problem: each is then shown beside its field, and updates as the person types.
  const [showProblems, setShowProblems] = useState(false)
  const linksId = useId()
  const problems = requestProblems(name, links)
  const toFix = [
    ...(problems.name ? ['Rule set name'] : []),
    ...problems.links.flatMap((p, i) => (p ? [`Link ${i + 1}`] : [])),
    ...(problems.all ? ['the length of the request'] : []),
  ]
  const shown = showProblems ? problems : { links: [] as (string | undefined)[] }

  const openAsk = () => {
    // Cleared so a second request in the same visit shows its own confirmation.
    setSavedMsg(null)
    setFormError(null)
    setShowProblems(false)
    setAskOpen(true)
  }

  const submitRequest = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (toFix.length) {
      setShowProblems(true)
      return
    }
    const cleanName = name.trim()
    const cleanLinks = links.map((l) => l.trim()).filter(Boolean)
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
      setShowProblems(false)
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

  const askButton = manageable.length > 0 && (
    <Button kind="navy" onClick={openAsk}>
      Ask for a new rule set
    </Button>
  )

  return (
    <>
      {admin ? (
        <>
          <AdminToolHead to="/admin/rule-sets" />
          {askButton && <div className="mb-4 flex justify-end">{askButton}</div>}
        </>
      ) : (
        <div className="aud-head">
          <div>
            <p className="aud-eyebrow">Compliance reference</p>
            <h1 className="aud-h1">Rule sets</h1>
            <p className="aud-sub">
              The shared regulations a workspace and its engagements follow. Each month, an expense
              a rule covers gets a Needs attention check. Not legal advice: each rule says what the
              regulation says and links to its source; a person decides.
            </p>
          </div>
          {askButton}
        </div>
      )}

      {savedMsg && (
        <Notice tone="ok" fade>
          {savedMsg}
        </Notice>
      )}
      <ErrorNote message={error} />

      <div className="rs-grid grid gap-5">
        {/* Admin tools put no directions above the work; the admin frame says it under How this works. */}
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

        {admin && <SourceWatchCard />}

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
            <ul className="aud-rows">
              {requests.map((r) => (
                <li key={r.id} className="aud-row">
                  <span className="aud-row-main">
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
          <form onSubmit={submitRequest} className="grid gap-4" noValidate>
            <ErrorNote message={formError} />
            {showProblems && toFix.length > 0 && (
              <p className="aud-field-error-sum" role="status">
                Fill in or fix {toFix.join(', ')}
              </p>
            )}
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
                  <div className="aud-static">{manageable[0].name}</div>
                </Field>
              )
            )}
            <Field
              label="Rule set name"
              required
              hint="e.g. Delaware Department of Labor Youth Guidelines"
              error={shown.name}
            >
              <input
                className={inputClass}
                value={name}
                aria-invalid={!!shown.name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            {/* A group, not a <label>: each link is named on its own, and the buttons sit outside any label. */}
            <div className="aud-field aud-field-group" role="group" aria-labelledby={linksId}>
              <span id={linksId}>
                Links to official documents or guidelines
                <i className="aud-req" aria-label="required">
                  *
                </i>
              </span>
              <div className="grid gap-2">
                {links.map((link, i) => (
                  <div key={i} className="grid gap-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="url"
                        className={inputClass}
                        placeholder="https://..."
                        aria-label={`Link ${i + 1}`}
                        aria-invalid={!!shown.links[i]}
                        value={link}
                        onChange={(e) =>
                          setLinks((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))
                        }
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
                    {shown.links[i] && (
                      <small className="aud-field-error" role="alert">
                        {shown.links[i]}
                      </small>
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
              {shown.all ? (
                <small className="aud-field-error" role="alert">
                  {shown.all}
                </small>
              ) : (
                <small>
                  Paste one or more web links (http:// or https://) to the official text.
                </small>
              )}
            </div>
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
