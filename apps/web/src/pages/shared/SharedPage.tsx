import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { ReviewSwitch } from '@/ReviewSwitch'
import {
  PAYROLL_DOCUMENT_KINDS,
  SHARED_SESSION_MINUTES,
  type AttachedDocument,
  type ReportItem,
  type SharedLinkGate,
  type SharedReport,
} from '@ad/types'
import { ApiTokenProvider } from '@/hooks/useApi'
import { ApiError, apiDownload, apiFetch } from '@/services/api'
import { proofLabel } from '@/lib/final-report'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Button, Card, Empty, ErrorNote, Modal } from '@/components/ui'
import { DocumentViewer } from '@/components/DocumentViewer'
import { HandCard } from '@/components/HandCard'
import { Icon } from '@/components/icons'
import './shared.css'
import './gate-designs.css'

/**
 * A shared link's page (#236), for one named person with no account. It asks for a code emailed to them, then shows
 * the transactions the owner chose, today's rows, each with its documents in the app's viewer, and a zip of it all.
 * The session the code opened lives in this tab only, for SHARED_SESSION_MINUTES; then the page asks for a new code.
 */
export function SharedPage() {
  const { token = '' } = useParams()
  const key = `ad-shared:${token}`
  const [session, setSession] = useState<string | null>(() => sessionStorage.getItem(key))
  const [gate, setGate] = useState<SharedLinkGate | null>(null)
  const [gone, setGone] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [locked, setLocked] = useState<string | null>(null)

  useEffect(() => {
    apiFetch<SharedLinkGate>(`/shared/${token}`, null)
      .then(setGate)
      .catch((e) =>
        e instanceof ApiError && [404, 410].includes(e.status)
          ? setGone(true)
          : setFailed(e.message)
      )
  }, [token])

  const lock = useCallback(
    (message: string) => {
      sessionStorage.removeItem(key)
      sessionStorage.removeItem(`${key}:at`)
      setSession(null)
      setLocked(message)
    },
    [key]
  )

  // The hour a code opens the page for, from when it was entered: then back to the code step.
  useEffect(() => {
    if (!session) return
    const started = Number(sessionStorage.getItem(`${key}:at`) ?? Date.now())
    const t = setTimeout(
      () => lock('This page closed after an hour. Ask for a new code to open it again.'),
      Math.max(started + SHARED_SESSION_MINUTES * 60_000 - Date.now(), 0)
    )
    return () => clearTimeout(t)
  }, [session, key, lock])

  const open = (s: string) => {
    sessionStorage.setItem(`${key}:at`, String(Date.now()))
    sessionStorage.setItem(key, s)
    setLocked(null)
    setSession(s)
  }

  if (gone)
    return (
      <Frame>
        <div className="sh-gate">
          <div className="sh-card">
            <div className="sh-card-top sh-card-top-off">
              <div className="sh-seal" aria-hidden="true">
                <Icon name="key" size={26} />
              </div>
              <p className="sh-eyebrow">Secure shared records</p>
              <h1 className="sh-title">This link no longer works</h1>
              <p className="sh-hello">
                It was turned off, or its time ran out. Ask the person who shared it with you for a
                new one.
              </p>
            </div>
          </div>
        </div>
      </Frame>
    )
  if (failed && !gate)
    return (
      <Frame>
        <ErrorNote message={failed} />
      </Frame>
    )
  if (!gate)
    return (
      <Frame>
        <Empty>Loading…</Empty>
      </Frame>
    )
  return (
    <Frame>
      {session ? (
        <ApiTokenProvider value={async () => session}>
          <Shared token={token} session={session} onLocked={lock} />
        </ApiTokenProvider>
      ) : (
        <CodeStep token={token} gate={gate} locked={locked} onOpen={open} />
      )}
    </Frame>
  )
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <div className="ad-top">
        <header className="ad-wrap ad-header">
          <span className="ad-brand">
            <span className="ad-wordmark">
              audit<span className="ad-slash">/</span>differently
            </span>
          </span>
        </header>
      </div>
      <main className="ad-wrap ad-main flex-1">{children}</main>
    </div>
  )
}

/** Send a code to the link's own email, then enter it. */
function CodeStep({
  token,
  gate,
  locked,
  onOpen,
}: {
  token: string
  gate: SharedLinkGate
  locked: string | null
  onOpen: (session: string) => void
}) {
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(locked)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)

  const send = async () => {
    setBusy(true)
    setFailed(null)
    try {
      await apiFetch(`/shared/${token}/code`, null, { method: 'POST' })
      setSent(true)
      setCode('')
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const verify = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      setCodeError('Enter the 6-digit code from the email')
      return
    }
    setBusy(true)
    setCodeError(null)
    try {
      const r = await apiFetch<{ session: string }>(`/shared/${token}/session`, null, {
        method: 'POST',
        body: JSON.stringify({ code: code.replace(/\s/g, '') }),
      })
      onOpen(r.session)
    } catch (e) {
      setCodeError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const digits = code.replace(/\D/g, '').slice(0, 6)
  // Design experiment (review only): ?design=a|b|c, see gate-designs.css.
  const [params] = useSearchParams()
  const design = ['a', 'b', 'c'].includes(params.get('design') ?? '') ? params.get('design') : 'a'
  const step = sent ? 2 : 1
  return (
    <div className={`sh-gate sh-${design}`}>
      <ReviewSwitch
        param="design"
        options={[
          { value: 'a', label: 'A: navy card' },
          { value: 'b', label: 'B: app card' },
          { value: 'c', label: 'C: split' },
        ]}
      />
      <div className="sh-card">
        <div className="sh-card-top">
          <div className="sh-seal" aria-hidden="true">
            <Icon name="shield" size={design === 'a' ? 26 : 22} />
          </div>
          <p className="sh-eyebrow">Secure shared records</p>
          <h1 className="sh-title">{gate.workspaceName} shared transactions with you</h1>
          <p className="sh-hello">
            Hello {gate.recipientName}. To keep these records private, we check it's you first.
          </p>
        </div>
        <ol className="sh-steps" aria-label="Steps">
          {['Request a code', 'Enter the code here', 'See the records'].map((t, n) => (
            <li
              key={t}
              className={n + 1 < step ? 'done' : n + 1 === step ? 'on' : undefined}
              aria-current={n + 1 === step ? 'step' : undefined}
            >
              <span>{n + 1 < step ? '✓' : n + 1}</span>
              {t}
            </li>
          ))}
        </ol>
        <div className="sh-card-body">
          <ErrorNote message={failed} />
          {!sent ? (
            <>
              <p className="sh-lead">
                We'll email a 6-digit code to{' '}
                <span className="sh-to">
                  <Icon name="mail" size={14} />
                  {gate.emailHint}
                </span>
              </p>
              <Button kind="navy" className="sh-go" onClick={send} disabled={busy}>
                {busy ? 'Sending…' : 'Email me a code'}
              </Button>
            </>
          ) : (
            <form onSubmit={verify} noValidate>
              <p className="sh-lead">
                Enter the code we sent to{' '}
                <span className="sh-to">
                  <Icon name="mail" size={14} />
                  {gate.emailHint}
                </span>
              </p>
              <label className="sh-otp" aria-label="Code from the email">
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={digits}
                  onChange={(ev) => {
                    setCode(ev.target.value.replace(/\D/g, '').slice(0, 6))
                    setCodeError(null)
                  }}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  autoFocus
                />
                {Array.from({ length: 6 }, (_, n) => (
                  <span
                    key={n}
                    className={`sh-box ${digits[n] ? 'full' : ''} ${
                      focused && n === Math.min(digits.length, 5) ? 'at' : ''
                    } ${codeError ? 'bad' : ''}`}
                    aria-hidden="true"
                  >
                    {digits[n] ?? ''}
                  </span>
                ))}
              </label>
              {codeError && <p className="sh-bad">{codeError}</p>}
              <Button kind="navy" type="submit" className="sh-go" disabled={busy}>
                {busy ? 'Checking…' : 'Open the records'}
              </Button>
              <p className="sh-again">
                Didn't get it? Check your spam folder, or{' '}
                <button type="button" className="sh-link" onClick={send} disabled={busy}>
                  send a new code
                </button>
                .
              </p>
            </form>
          )}
        </div>
        <ul className="sh-facts">
          <li>
            <Icon name="calendar" size={15} />
            This link works until {shortDate(gate.expiresAt)}
          </li>
          <li>
            <Icon name="key" size={15} />A code opens it for {SHARED_SESSION_MINUTES} minutes
          </li>
          <li>
            <Icon name="shield" size={15} />
            Every open is recorded for {gate.workspaceName}
          </li>
        </ul>
      </div>
      <p className="sh-foot">No account needed. Only you were sent this link.</p>
    </div>
  )
}

/** The page a payroll proof opens at: its highlight's. */
const pageOf = (d: AttachedDocument, noteFirst: boolean) =>
  noteFirst && d.document.kind === 'paystub' ? undefined : (d.mark?.page ?? d.marks?.[0]?.page)

function Shared({
  token,
  session,
  onLocked,
}: {
  token: string
  session: string
  onLocked: (message: string) => void
}) {
  const [r, setR] = useState<SharedReport | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [open, setOpen] = useState<{ item: ReportItem; at: number } | null>(null)
  const [busy, setBusy] = useState(false)

  const onError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) onLocked(e.message)
      else if (e instanceof ApiError && e.status === 410)
        onLocked('This link no longer works. Ask the person who shared it with you for a new one.')
      else setFailed((e as Error).message)
    },
    [onLocked]
  )
  useEffect(() => {
    apiFetch<SharedReport>(`/shared/${token}/report`, session).then(setR).catch(onError)
  }, [token, session, onError])

  const label = useMemo(() => new Map(r?.lineLabels.map((l) => [l.line, l.label])), [r])
  if (failed && !r) return <ErrorNote message={failed} />
  if (!r) return <Empty>Loading…</Empty>
  const total = r.items.reduce((t, i) => t + i.amount, 0)

  const download = async () => {
    setBusy(true)
    setFailed(null)
    try {
      await apiDownload(
        `/shared/${token}/export`,
        session,
        `${r.engagement.name} - shared transactions.zip`
      )
    } catch (e) {
      onError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="sh-head">
        <p className="ad-eyebrow">Shared by {r.workspaceName}</p>
        <h1 className="ad-h1">{r.engagement.name}</h1>
        <p className="text-sm text-soft">
          {[r.engagement.funder, r.engagement.number].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="sh-hand">
        <HandCard
          title="What you can see here"
          icon="🔗"
          lead={`${r.items.length} transaction${r.items.length === 1 ? '' : 's'} from ${shortDate(r.from)} to ${shortDate(r.to)}, shared with ${r.recipientName}.`}
        >
          <ol className="ad-hand-steps">
            <li>
              Click a document to open it here; a payroll file opens highlighted for its
              transaction.
            </li>
            <li>
              Download all gives the list as a spreadsheet and every document, one folder per
              transaction.
            </li>
            <li>
              The link works until {shortDate(r.expiresAt)}. Every open is recorded for the team
              that shared it.
            </li>
          </ol>
        </HandCard>
      </div>
      <ErrorNote message={failed} />
      <Card
        title="Transactions"
        aside={
          <Button kind="navy" size="sm" onClick={download} disabled={busy}>
            {busy ? 'Preparing…' : '⬇ Download all (zip)'}
          </Button>
        }
      >
        <div className="fr-tx">
          <table className="ad-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Paid to</th>
                <th>Line</th>
                <th>Month reported</th>
                <th>Documentation</th>
                <th className="ad-num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {r.items.map((i) => (
                <tr key={i.key}>
                  <td>{shortDate(i.date)}</td>
                  <td>{i.payee}</td>
                  <td>{label.get(i.line) ?? i.line}</td>
                  <td>{periodLabel(i.period)}</td>
                  <td>
                    {i.documents.length ? (
                      <span className="fr-docs">
                        {i.documents.map((d, k) => (
                          <button
                            key={`${d.document.id}-${k}`}
                            type="button"
                            className="fr-doc"
                            onClick={() => setOpen({ item: i, at: k })}
                            title={d.document.fileName}
                          >
                            <Icon name="file" size={14} />
                            {proofLabel(d)}
                          </button>
                        ))}
                      </span>
                    ) : (
                      <span className="text-sm text-soft">None</span>
                    )}
                  </td>
                  <td className="ad-num font-semibold">{money(i.amount)}</td>
                </tr>
              ))}
              {r.items.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-soft">
                    None of the shared transactions is on the report right now.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={5}>
                  {r.items.length} transaction{r.items.length === 1 ? '' : 's'}
                </th>
                <td className="ad-num">{money(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
      {open && <Proofs token={token} item={open.item} at={open.at} onClose={() => setOpen(null)} />}
    </>
  )
}

/** One transaction's documents, as tabs over the app's viewer. */
function Proofs({
  token,
  item,
  at,
  onClose,
}: {
  token: string
  item: ReportItem
  at: number
  onClose: () => void
}) {
  const [shown, setShown] = useState(at)
  const d = item.documents[shown]
  const src = (PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(d.document.kind)
    ? `/shared/${token}/proof/${item.target}/${item.id}/${d.document.id}`
    : `/shared/${token}/documents/${d.document.id}/file`
  return (
    <Modal
      title={`${item.payee}, ${shortDate(item.date)}: ${money(item.amount)}`}
      onClose={onClose}
      full
    >
      <div className="fr-tabs" role="tablist" aria-label="The documents">
        {item.documents.map((x, k) => (
          <button
            key={`${x.document.id}-${k}`}
            type="button"
            role="tab"
            aria-selected={k === shown}
            className={k === shown ? 'on' : ''}
            onClick={() => setShown(k)}
          >
            {proofLabel(x)}
          </button>
        ))}
      </div>
      <p className="text-sm text-soft my-2">{d.document.fileName}</p>
      <div className="sh-viewer">
        <DocumentViewer
          key={src}
          file={d.document}
          doc={d.document}
          src={src}
          page={pageOf(d, item.noteFirst)}
        />
      </div>
    </Modal>
  )
}
