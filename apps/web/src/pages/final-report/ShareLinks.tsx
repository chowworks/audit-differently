import { useState } from 'react'
import {
  DOCUMENT_KIND_LABELS,
  SHARED_LINK_DAYS,
  type ReportItem,
  type SharedLinkCreated,
  type SharedLinkDto,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { money, shortDate } from '@/lib/format'
import { Button, Card, ErrorNote, Field, Modal, Notice, inputClass } from '@/components/ui'
import { HandCard } from '@/components/HandCard'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The documents the items hold that `pick` keeps, each once, counted by kind: "2 pay stubs, 1 eligibility record". */
function kindsOf(
  items: ReportItem[],
  pick: (d: ReportItem['documents'][number]['document']) => boolean
): { total: number; words: string } {
  const seen = new Map<string, string>()
  for (const i of items)
    for (const d of i.documents) if (pick(d.document)) seen.set(d.document.id, d.document.kind)
  const counts = new Map<string, number>()
  for (const k of seen.values()) counts.set(k, (counts.get(k) ?? 0) + 1)
  const words = [...counts]
    .map(([k, n]) => {
      const label = DOCUMENT_KIND_LABELS[k as keyof typeof DOCUMENT_KIND_LABELS] ?? k
      return `${n} ${label}${n === 1 || label.endsWith('s') ? '' : 's'}`
    })
    .join(', ')
  return { total: seen.size, words }
}

export const personalKinds = (items: ReportItem[]) =>
  kindsOf(items, (d) => d.sensitivity === 'personal')

/** Payroll files that list a whole pay run, so everyone paid in it, not only the shared transactions' people. */
const WHOLE_RUN_KINDS: readonly string[] = ['payroll-register', 'bank-statement', 'payroll-details']
export const wholeRunKinds = (items: ReportItem[]) =>
  kindsOf(items, (d) => WHOLE_RUN_KINDS.includes(d.kind))

/**
 * Share chosen transactions with one named person who has no account (#236): their name and email, then the link. When
 * the transactions hold personal documents, the owner sees which and how many, and confirms before the link is made.
 */
export function ShareModal({
  engagementId,
  items,
  from,
  to,
  onClose,
  onShared,
}: {
  engagementId: string
  items: ReportItem[]
  from: string
  to: string
  onClose: () => void
  onShared: (link: SharedLinkDto) => void
}) {
  const api = useApi()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [made, setMade] = useState<SharedLinkCreated | null>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const personal = personalKinds(items)
  const wholeRun = wholeRunKinds(items)
  const total = items.reduce((t, i) => t + i.amount, 0)
  const person = name.trim() || 'this person'
  // What the warning names: personal documents, and payroll files that show everyone paid in that run.
  const sensitive = [
    personal.total > 0 && personal.words,
    wholeRun.total > 0 &&
      `${wholeRun.words}, which list everyone paid in that run, not only these transactions`,
  ].filter((x): x is string => Boolean(x))
  const problems = {
    name: !name.trim() ? 'Enter their name' : null,
    email: !EMAIL.test(email.trim())
      ? 'Enter their email: the code to open the link goes there'
      : null,
    confirm: personal.total && !confirm ? 'Tick this to share personal documents' : null,
  }
  const missing = Object.values(problems).filter(Boolean).length

  const share = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setTried(true)
    if (missing) return
    setBusy(true)
    setFailed(null)
    try {
      const r = await api.post<SharedLinkCreated>(`/engagements/${engagementId}/shared-links`, {
        recipientName: name.trim(),
        recipientEmail: email.trim(),
        from,
        to,
        items: items.map((i) => i.key),
        confirmPersonal: confirm,
      })
      setMade(r)
      onShared(r.link)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // The link shows once: only Done closes this, never Escape or a stray click, so it is not lost before it is copied.
  if (made)
    return (
      <Modal title="Transactions shared" onClose={() => undefined}>
        <HandCard
          title={`Shared with ${made.link.recipientName}`}
          icon="🔗"
          lead={
            made.emailed
              ? `We emailed the link to ${made.link.recipientEmail}.`
              : `No email went out from this system: copy the link and send it to ${made.link.recipientEmail} yourself.`
          }
        >
          <ol className="ad-hand-steps">
            <li>When they open it, we email them a code. Nobody else can open it.</li>
            <li>
              It works until {shortDate(made.link.expiresAt)}. Extend it or turn it off under Shared
              links.
            </li>
          </ol>
          <p className="ad-hand-address">
            <span className="ad-hand-address-label">The link</span>
            <span className="break-all">{made.url}</span>
            <button
              type="button"
              onClick={() =>
                navigator.clipboard
                  .writeText(made.url)
                  .then(() => setCopied('yes'))
                  .catch(() => setCopied('no'))
              }
            >
              {copied === 'yes' ? 'Copied' : 'Copy'}
            </button>
          </p>
        </HandCard>
        {copied === 'no' && (
          <p className="ad-field-error mt-2">
            This browser would not copy it. Select the link above and copy it yourself.
          </p>
        )}
        <p className="mt-3 text-sm text-soft">
          This is the only time the link is shown: we keep a fingerprint of it, not the link itself.
        </p>
        <div className="mt-4 flex justify-end">
          <Button kind="navy" onClick={onClose}>
            Done
          </Button>
        </div>
      </Modal>
    )

  return (
    <Modal title="Share these transactions" onClose={onClose}>
      <form onSubmit={share} noValidate>
        <ErrorNote message={failed} />
        {tried && missing > 0 && (
          <ErrorNote
            message={`Still to fix: ${[
              problems.name && 'their name',
              problems.email && 'their email',
              problems.confirm && 'the tick for personal documents',
            ]
              .filter(Boolean)
              .join(', ')}.`}
          />
        )}
        <p className="mb-3 text-sm">
          <b>
            {items.length} transaction{items.length === 1 ? '' : 's'}, {money(total)}
          </b>{' '}
          from {shortDate(from)} to {shortDate(to)}, with their documents. They see nothing else.
        </p>
        <div className="grid gap-3">
          <Field label="Their name" error={tried ? problems.name : null} required>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field
            label="Their email"
            hint="The link and the code to open it go here."
            error={tried ? problems.email : null}
            required
          >
            <input
              className={inputClass}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
        </div>
        {/* One warning for everything sensitive in the link (Chow, 2026-12-22): personal documents, and payroll files
            that list everyone paid in a run. */}
        <div className="mt-4">
          <HandCard
            title="Before you share"
            icon="⚠️"
            lead={`This link may hold sensitive and personal information (PII), and only ${person} will see it.`}
          >
            <p>
              The documents are the proof of the transactions you ticked, and only those are shared
              {sensitive.length > 0 && <>, including {sensitive.join(' and ')}</>}. We send the link
              to {person} alone when you press Send secure link.
            </p>
            <p className="mt-2">
              To stop their access at any time, press <b>Turn off</b> beside the link under Shared
              links, below the transactions on this page.
            </p>
          </HandCard>
          {personal.total > 0 && (
            <label className="mt-3 flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirm}
                onChange={(e) => setConfirm(e.target.checked)}
                className="mt-1"
              />
              <span>
                <b>
                  I confirm {person} may see and download{' '}
                  {personal.total === 1
                    ? 'this personal document'
                    : `these ${personal.total} personal documents`}
                  .
                </b>
                {tried && problems.confirm && (
                  <small className="ad-field-error block">{problems.confirm}</small>
                )}
              </span>
            </label>
          )}
        </div>
        <p className="mt-4 text-sm text-soft">
          The link works for {SHARED_LINK_DAYS} days. Each time they open it, we email them a code.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="navy" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send secure link'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/** The engagement's shared links (#236), owners only: who has each, what it holds, until when; extend or turn off. */
export function SharedLinksCard({
  engagementId,
  added,
}: {
  engagementId: string
  /** Links made on this page since it opened, newest first. */
  added: SharedLinkDto[]
}) {
  const api = useApi()
  const { data, setData, error } = useLoad<SharedLinkDto[]>(
    `/engagements/${engagementId}/shared-links`
  )
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const links = [...added.filter((a) => !data?.some((d) => d.id === a.id)), ...(data ?? [])]
  if (error && links.length === 0)
    return (
      <Card title="Shared links">
        <ErrorNote message={`The shared links could not be loaded: ${error}`} />
      </Card>
    )
  if (links.length === 0) return null
  const run = async (l: SharedLinkDto, what: 'extend' | 'turn-off') => {
    if (
      what === 'turn-off' &&
      !confirm(
        `Turn off the link shared with ${l.recipientName}? It stops working at once, for good.`
      )
    )
      return
    setBusy(true)
    setFailed(null)
    try {
      const updated = await api.post<SharedLinkDto>(`/shared-links/${l.id}/${what}`)
      setData(
        [updated, ...links.filter((x) => x.id !== l.id)].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)
        )
      )
      setNotice(
        what === 'extend'
          ? `Extended until ${shortDate(updated.expiresAt)}.`
          : `Turned off. ${l.recipientName} can no longer open it.`
      )
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const state = (l: SharedLinkDto) =>
    l.turnedOffAt
      ? `Turned off ${shortDate(l.turnedOffAt)}`
      : new Date(l.expiresAt) < new Date()
        ? `Ended ${shortDate(l.expiresAt)}`
        : `Works until ${shortDate(l.expiresAt)}`
  return (
    <Card
      title="Shared links"
      aside={<span>Shared with people outside the team, without an account</span>}
    >
      <ErrorNote message={failed} />
      {notice && (
        <Notice tone="ok" fade>
          {notice}
        </Notice>
      )}
      <table className="ad-table">
        <thead>
          <tr>
            <th>Shared with</th>
            <th>What</th>
            <th>Shared</th>
            <th>Last opened</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {links.map((l) => {
            const live = !l.turnedOffAt && new Date(l.expiresAt) > new Date()
            return (
              <tr key={l.id}>
                <td>
                  <b>{l.recipientName}</b>
                  <br />
                  <small className="text-soft">{l.recipientEmail}</small>
                </td>
                <td>
                  {l.transactions} transaction{l.transactions === 1 ? '' : 's'}, {shortDate(l.from)}{' '}
                  to {shortDate(l.to)}
                  {l.personalDocuments > 0 && (
                    <>
                      <br />
                      <small className="text-soft">
                        with {l.personalDocuments} personal document
                        {l.personalDocuments === 1 ? '' : 's'}
                      </small>
                    </>
                  )}
                </td>
                <td>
                  {shortDate(l.createdAt)}
                  <br />
                  <small className="text-soft">by {l.createdByEmail}</small>
                </td>
                <td>{l.lastOpenedAt ? shortDate(l.lastOpenedAt) : 'Not yet'}</td>
                <td>{state(l)}</td>
                <td className="ad-num whitespace-nowrap">
                  {!l.turnedOffAt && (
                    <Button
                      kind="navy"
                      size="sm"
                      disabled={busy}
                      onClick={() => void run(l, 'extend')}
                    >
                      Extend {SHARED_LINK_DAYS} days
                    </Button>
                  )}
                  {live && (
                    <Button
                      kind="ghost"
                      size="sm"
                      className="text-danger"
                      disabled={busy}
                      onClick={() => void run(l, 'turn-off')}
                    >
                      Turn off
                    </Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}
