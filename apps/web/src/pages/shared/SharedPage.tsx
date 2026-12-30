import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  minutesInWords,
  opensAsOwnCopy,
  type ReportItem,
  type ReportLine,
  type SharedLinkGate,
  type SharedReport,
} from '@ad/types'
import { ApiTokenProvider } from '@/hooks/useApi'
import { ApiError, apiDownload, apiFetch } from '@/services/api'
import { proofDoc, proofLabel, transactions } from '@/lib/final-report'
import { localDate, money, periodLabel, shortDate } from '@/lib/format'
import { Placeholder } from '@/components/Placeholder'
import { Button, Card, ErrorNote, Notice, Tile } from '@/components/ui'
import { Evidence, TransactionView, highlightOf, pageOf } from '../final-report/TransactionView'
import { Icon } from '@/components/icons'
import '../final-report/final-report.css'
import './shared.css'

/** A session opened before its own minutes were kept: the hour every session had then. */
const LEGACY_SESSION_MINUTES = 60

/**
 * A shared link's page (#236), for one named person with no account. It asks for a code emailed to them, then shows
 * the transactions the owner chose, today's rows, each with its documents in the app's viewer, and a zip of it all.
 * The session the code opened lives in this tab only, for the minutes it was opened with (a system setting then); then the page asks for a new code.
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
        e instanceof ApiError && [404, 410].includes(e.status) ? setGone(true) : setFailed(said(e))
      )
  }, [token])

  const lock = useCallback(
    (message: string) => {
      sessionStorage.removeItem(key)
      sessionStorage.removeItem(`${key}:at`)
      sessionStorage.removeItem(`${key}:minutes`)
      setSession(null)
      setLocked(message)
    },
    [key]
  )

  // The time a code opens the page for, from when it was entered: then back to the code step. The minutes this session was opened with (fixed then, as the server keeps them); one opened before they were kept
  // had the hour every session had then, as the server counts it too.
  const kept = Number(sessionStorage.getItem(`${key}:minutes`)) || LEGACY_SESSION_MINUTES
  const minutes = session ? kept : undefined
  useEffect(() => {
    if (!session || minutes === undefined) return
    const started = Number(sessionStorage.getItem(`${key}:at`) ?? Date.now())
    const t = setTimeout(
      () =>
        lock(
          `This page closed after ${minutesInWords(minutes)}. Ask for a new code to open it again.`
        ),
      Math.max(started + minutes * 60_000 - Date.now(), 0)
    )
    return () => clearTimeout(t)
  }, [session, key, lock, minutes])

  // A link turned off, resent or past its day closes an open page too: asked again each minute and on return to the
  // tab (the link's own check, which reads no records and logs nothing), and at the link's end.
  useEffect(() => {
    if (!session) return
    const check = () =>
      apiFetch<SharedLinkGate>(`/shared/${token}`, null)
        .then(setGate)
        .catch((e) => {
          if (e instanceof ApiError && [404, 410].includes(e.status)) {
            lock('This link no longer works.')
            setGone(true)
          }
        })
    const every = setInterval(check, 60_000)
    const back = () => document.visibilityState === 'visible' && void check()
    document.addEventListener('visibilitychange', back)
    const ends = gate ? new Date(gate.expiresAt).getTime() - Date.now() : null
    const end =
      ends !== null && ends < 2 ** 31 - 1
        ? setTimeout(() => void check(), Math.max(ends, 0) + 1000)
        : null
    return () => {
      clearInterval(every)
      document.removeEventListener('visibilitychange', back)
      if (end) clearTimeout(end)
    }
  }, [session, token, gate, lock])

  const open = (s: string, sessionMinutes: number) => {
    sessionStorage.setItem(`${key}:at`, String(Date.now()))
    sessionStorage.setItem(`${key}:minutes`, String(sessionMinutes))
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
        <Placeholder />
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
      <main className="ad-wrap ad-main w-full min-w-0 flex-1">{children}</main>
    </div>
  )
}

/** What went wrong, in words for someone outside the team: the browser's own "Failed to fetch" means we were not reached. */
const said = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : "We couldn't reach Audit Differently. Check your connection, then try again in a minute."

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
  onOpen: (session: string, minutes: number) => void
}) {
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(locked)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [resent, setResent] = useState(0)

  const send = async () => {
    setBusy(true)
    setFailed(null)
    try {
      await apiFetch(`/shared/${token}/code`, null, { method: 'POST' })
      setResent((n) => (sent ? n + 1 : n))
      setSent(true)
      setCode('')
    } catch (e) {
      setFailed(said(e))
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
      const r = await apiFetch<{ session: string; minutes: number }>(
        `/shared/${token}/session`,
        null,
        {
          method: 'POST',
          body: JSON.stringify({ code: code.replace(/\s/g, '') }),
        }
      )
      onOpen(r.session, r.minutes)
    } catch (e) {
      setCodeError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const digits = code.replace(/\D/g, '').slice(0, 6)
  const step = sent ? 2 : 1
  return (
    <div className="sh-gate">
      <div className="sh-card">
        <div className="sh-card-top">
          <div className="sh-seal" aria-hidden="true">
            <Icon name="shield" size={26} />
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
              {resent > 0 && (
                <div className="sh-resent" key={resent}>
                  <Notice tone="ok" fade>
                    ✓ A new code is on its way. Use the newest one.
                  </Notice>
                </div>
              )}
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
            This link works until {localDate(gate.expiresAt)}
          </li>
          <li>
            <Icon name="key" size={15} />A code opens it for {minutesInWords(gate.sessionMinutes)}
          </li>
          <li>
            <Icon name="shield" size={15} />
            Every data access is logged for {gate.workspaceName}
          </li>
        </ul>
      </div>
      <p className="sh-foot">No account needed. Only you were sent this link.</p>
    </div>
  )
}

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
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [onLine, setOnLine] = useState<ReportLine | ''>('')
  const listed = useMemo(
    () => (r ? transactions(r.items, { from, to, line: onLine, q }) : []),
    [r, from, to, onLine, q]
  )
  const docs = r ? new Set(r.items.flatMap((i) => i.documents.map((d) => d.document.id))).size : 0
  const [busy, setBusy] = useState(false)

  const onError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) onLocked(e.message)
      else if (e instanceof ApiError && e.status === 410)
        onLocked('This link no longer works. Ask the person who shared it with you for a new one.')
      else setFailed(said(e))
    },
    [onLocked]
  )
  useEffect(() => {
    apiFetch<SharedReport>(`/shared/${token}/report`, session).then(setR).catch(onError)
  }, [token, session, onError])

  const label = useMemo(() => new Map(r?.lineLabels.map((l) => [l.line, l.label])), [r])
  if (failed && !r) return <ErrorNote message={failed} />
  if (!r) return <Placeholder />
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
    <div className={open ? 'fr-room' : undefined}>
      <div className="sh-head">
        <p className="ad-eyebrow">Shared by {r.workspaceName}</p>
        <h1 className="ad-h1">{r.engagement.name}</h1>
        <p className="text-sm text-soft">
          {[r.engagement.funder, r.engagement.number].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="ad-tiles">
        <Tile label="Transactions" value={r.items.length} />
        <Tile label="Total" value={money(total)} />
        <Tile label="Documents" value={docs} />
        <Tile
          label="Dates"
          value={<span className="sh-dates">{shortDate(r.from)}</span>}
          note={`to ${shortDate(r.to)}`}
        />
      </div>
      <details className="ss-help sh-how">
        <summary>
          <span className="ss-help-i">
            <Icon name="info" size={20} />
          </span>
          How to use this page?
        </summary>
        <ol>
          <li>
            Click a payee or a document: it opens below, with every document of that transaction.
          </li>
          <li>A payroll file opens highlighted on its transaction's line.</li>
          <li>
            Download all gives the list as a spreadsheet and every document, one folder per
            transaction.
          </li>
          <li>
            The link works until {localDate(r.expiresAt)}. Every data access is logged for{' '}
            {r.workspaceName}.
          </li>
        </ol>
      </details>
      <ErrorNote message={failed} />
      <Card
        title="Transactions"
        aside={
          <Button kind="navy" size="sm" onClick={download} disabled={busy}>
            {busy ? 'Preparing…' : '⬇ Download all (zip)'}
          </Button>
        }
      >
        <TransactionView
          items={listed}
          lines={r.lineLabels}
          q={q}
          setQ={setQ}
          filters={{ from, setFrom, to, setTo, line: onLine, setLine: setOnLine }}
          sel={open?.item.key ?? null}
          onPick={(i, at) => setOpen({ item: i, at: at ? at - 1 : 0 })}
        />
        <p className="fr-legend">
          <span>Click a transaction for its documents. They open below.</span>
        </p>
      </Card>
      {open && (
        <Evidence
          head={`${open.item.payee}, ${shortDate(open.item.date)}: ${money(open.item.amount)}`}
          list={listed.length ? listed : r.items}
          item={open.item}
          facts={[
            ['Date', shortDate(open.item.date)],
            ['Paid to', open.item.payee],
            ['Line', label.get(open.item.line) ?? open.item.line],
            ['Month reported', periodLabel(open.item.period)],
            ['Charged to the grant', money(open.item.amount)],
            ['What', open.item.what],
          ]}
          steps={open.item.documents.map((d) => ({
            title: proofLabel(d),
            doc: proofDoc(open.item, d),
            original: d.document,
            src: opensAsOwnCopy(d.document.kind, d.purpose, open.item.allocationType)
              ? `/shared/${token}/proof/${open.item.target}/${open.item.id}/${d.document.id}`
              : `/shared/${token}/documents/${d.document.id}/file`,
            page: pageOf(d, open.item),
            said: highlightOf(d),
          }))}
          step={open.at}
          onStep={(n) => setOpen({ item: open.item, at: n })}
          onPick={(i) => setOpen({ item: i, at: 0 })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}
