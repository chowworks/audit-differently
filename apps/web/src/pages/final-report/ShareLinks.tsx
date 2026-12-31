import { useState } from 'react'
import {
  type FinalReportMonth,
  type ReportItem,
  finalReportItems,
  monthsBetween,
  type SharedLinkCreated,
  type SharedLinkDto,
  type SystemValues,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { useSystemValues } from '@/hooks/useSystemValues'
import { localDate, money, periodLabel, shortDate, shortTime } from '@/lib/format'
import { Button, Card, ErrorNote, Field, Modal, Notice, inputClass } from '@/components/ui'
import { HandCard } from '@/components/HandCard'
import { short } from './TransactionView'
import { MultiSelect } from '@/components/MultiSelect'

// The API's own pattern (`shared-link-body.ts`), so a refusal shows beside the field.
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/

/**
 * Share chosen transactions with one named person who has no account (#236): their name and email, a warning, and a
 * confirm tick before the link is made.
 */
/** "2026-12-29" in the person's own time zone. */
const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The days a link may end on: tomorrow to the longest a link can last, and a new link's days ahead (system settings). */
const endRange = (v: SystemValues) => {
  const now = Date.now()
  return {
    min: day(new Date(now + 86_400_000)),
    max: day(new Date(now + v['shared-link-max-days'] * 86_400_000)),
    usual: day(new Date(now + v['shared-link-days'] * 86_400_000)),
  }
}

/** The end of that day where the owner is, with their offset so the access log names the same day they picked. */
const endOfDay = (d: string) => {
  const local = new Date(`${d}T23:59:59`)
  const m = -local.getTimezoneOffset()
  const sign = m < 0 ? '-' : '+'
  const a = Math.abs(m)
  const hh = String(Math.floor(a / 60)).padStart(2, '0')
  const mm = String(a % 60).padStart(2, '0')
  return `${d}T23:59:59${sign}${hh}:${mm}`
}

/** A "Works until" field (Chow, 2026-12-22: the owner sets how long). */
function UntilField({
  value,
  onChange,
  error,
}: {
  value: string
  onChange: (v: string) => void
  error: string | null
}) {
  const values = useSystemValues()
  const { min, max } = endRange(values)
  return (
    <Field
      label="Works until"
      hint={`Up to ${values['shared-link-max-days']} days from today`}
      error={error}
    >
      <input
        type="date"
        className={inputClass}
        min={min}
        max={max}
        value={value}
        onChange={(ev) => onChange(ev.target.value)}
      />
    </Field>
  )
}

/** The email address in a free-text contact, without the sentence's own full stop. */
export const emailIn = (contact: string | null | undefined) =>
  contact?.match(/[^\s@<>(),;:]+@[^\s@<>(),;:.]+(?:\.[^\s@<>(),;:.]+)+/)?.[0]

/**
 * With `funder` (#237), the link holds the months picked here, each with the funder's form, instead of `items`.
 */
export function ShareModal({
  engagementId,
  items: ticked,
  funder,
  from,
  to,
  onClose,
  onShared,
}: {
  engagementId: string
  items: ReportItem[]
  /** The submitted months, and the funder's contact as the award names it. */
  funder?: { months: FinalReportMonth[]; contact: string | null }
  from: string
  to: string
  onClose: () => void
  onShared: (link: SharedLinkDto) => void
}) {
  const api = useApi()
  const values = useSystemValues()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [confirm, setConfirm] = useState(false)
  // Only the owner's own pick is kept: otherwise the day follows the settings, which may arrive after this opens.
  const [picked, setUntil] = useState<string | null>(null)
  const until = picked ?? endRange(values).usual
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [made, setMade] = useState<SharedLinkCreated | null>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const [months, setMonths] = useState<string[]>([])
  const items = funder
    ? funder.months.filter((m) => months.includes(m.period)).flatMap(finalReportItems)
    : ticked
  // The award's contact is free text: offered only when an email address is in it.
  const contactEmail = emailIn(funder?.contact)
  const total = items.reduce((t, i) => t + i.amount, 0)
  const person = name.trim() || 'this person'
  const problems = {
    months: funder && !months.length ? 'Choose at least one month' : null,
    name: !name.trim() ? 'Enter their name' : null,
    email: !EMAIL.test(email.trim())
      ? 'Enter their email: the code to open the link goes there'
      : null,
    confirm: !confirm ? 'Tick this to share' : null,
    until:
      !until || until < endRange(values).min || until > endRange(values).max
        ? `Choose a day from tomorrow to ${shortDate(endRange(values).max)}`
        : null,
  }
  const missing = Object.values(problems).filter(Boolean).length

  const share = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setTried(true)
    if (missing) return
    setBusy(true)
    setFailed(null)
    try {
      const person = {
        recipientName: name.trim(),
        recipientEmail: email.trim(),
        confirmPersonal: confirm,
        until: endOfDay(until),
      }
      const r = funder
        ? await api.post<SharedLinkCreated>(`/engagements/${engagementId}/funder-links`, {
            ...person,
            months,
          })
        : await api.post<SharedLinkCreated>(`/engagements/${engagementId}/shared-links`, {
            ...person,
            from,
            to,
            items: items.map((i) => i.key),
          })
      setMade(r)
      onShared(r.link)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // When no email went out the link shows once: only Done closes this, never Escape or a stray click, so it is not
  // lost before it is copied. When it was emailed, ✕ and Escape close it normally.
  if (made)
    return (
      <Modal
        title={funder ? 'Monthly reports shared' : 'Transactions shared'}
        onClose={made.emailed ? onClose : undefined}
      >
        <HandCard
          title={`Shared with ${made.link.recipientName}`}
          icon="🔗"
          lead={
            made.emailed
              ? `We emailed the link to ${made.link.recipientEmail}.`
              : `No email went out from this system: copy the link and send it to ${made.link.recipientEmail} yourself.`
          }
        >
          <ol className="aud-hand-steps">
            <li>When they open it, we email them a code. Nobody else can open it.</li>
            <li>
              It works until {localDate(made.link.expiresAt)}. Extend it or turn it off under{' '}
              <b>Shared links</b>, below the transactions on this page.
            </li>
          </ol>
          {/* Shown only when no email went out: otherwise the email is the one way the link travels. */}
          {!made.emailed && (
            <>
              <p className="aud-hand-address flex-nowrap">
                <span className="aud-mono min-w-0 flex-1 truncate" title={made.url}>
                  {made.url}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(made.url)
                      .then(() => setCopied('yes'))
                      .catch(() => setCopied('no'))
                  }
                >
                  {copied === 'yes' ? 'Copied' : 'Copy link'}
                </button>
              </p>
            </>
          )}
        </HandCard>
        {copied === 'no' && (
          <p className="aud-field-error mt-2">
            This browser would not copy it. Select the link above and copy it yourself.
          </p>
        )}
        {!made.emailed && (
          <p className="mt-3 text-sm text-soft">
            Copy it now: this is the only time it is shown. We don't keep the link itself, so it
            can't be taken from our records.
          </p>
        )}
        <div className="mt-4 flex justify-end">
          <Button
            kind="navy"
            onClick={() => {
              onClose()
              // Show where the link is kept now.
              setTimeout(
                () =>
                  document
                    .getElementById('shared-links')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                50
              )
            }}
          >
            Done
          </Button>
        </div>
      </Modal>
    )

  return (
    <Modal title={funder ? 'Share with the funder' : 'Share these transactions'} onClose={onClose}>
      <form onSubmit={share} noValidate>
        <ErrorNote message={failed} />
        {tried && missing > 0 && (
          <ErrorNote
            message={`Still to fix: ${[
              problems.months && 'the months',
              problems.name && 'their name',
              problems.email && 'their email',
              problems.until && 'the end date',
              problems.confirm && 'the confirm tick',
            ]
              .filter(Boolean)
              .join(', ')}.`}
          />
        )}
        {funder && (
          <div className="mb-3">
            <Field
              label="Months"
              hint="Only submitted months can be shared."
              error={tried ? problems.months : null}
              required
            >
              <MultiSelect
                label="Months"
                placeholder="Choose the months"
                options={[...funder.months]
                  .reverse()
                  .map((m) => ({ value: m.period, label: periodLabel(m.period) }))}
                value={months}
                onChange={setMonths}
              />
            </Field>
            <p className="mt-2 text-sm">
              They see each month's form and signed copy, with{' '}
              <b>
                {items.length} transaction{items.length === 1 ? '' : 's'}, {money(total)}
              </b>
              , and their documents. They also see spending against the budget and the forecast,
              from <b>every</b> submitted month.
            </p>
          </div>
        )}
        {!funder && (
          <p className="mb-3 text-sm">
            <b>
              {items.length} transaction{items.length === 1 ? '' : 's'}, {money(total)}
            </b>{' '}
            from {shortDate(from)} to {shortDate(to)}, with their documents. They see nothing else.
          </p>
        )}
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
          {contactEmail && email !== contactEmail && (
            <button
              type="button"
              className="fr-tlink text-left text-sm"
              onClick={() => setEmail(contactEmail)}
            >
              Use the award's funder contact: {contactEmail}
            </button>
          )}
          <UntilField value={until} onChange={setUntil} error={tried ? problems.until : null} />
        </div>
        {/* One general warning and one confirm tick for every link (Chow, 2026-12-22). */}
        <div className="mt-4">
          <HandCard
            title="Before you share"
            icon="⚠️"
            lead="This report contains information that may be sensitive and personally identifiable, and will be shared with the named party via a secure link."
          >
            <ol className="aud-hand-steps">
              <li>
                <b>Only what you selected is shared:</b>{' '}
                {funder
                  ? "those months' forms, signed copies, transactions and proof, with the budget and forecast."
                  : 'those transactions and their proof.'}
              </li>
              <li>
                <b>Secure link sent:</b> only the named person is sent this link, never the
                documents. Each time they open it, we email them a one-time code to get in.
              </li>
              <li>
                <b>Stop sharing any time:</b> Turn off, under Shared links.
              </li>
            </ol>
          </HandCard>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
              className="mt-1"
            />
            <span>
              <b>
                I confirm {person} may see and download the selected{' '}
                {funder ? 'monthly reports, transactions' : 'transactions'} and documents.
              </b>
              {tried && problems.confirm && (
                <small className="aud-field-error block">{problems.confirm}</small>
              )}
            </span>
          </label>
        </div>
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

/** The engagement's shared links (#236), owners only: who has each, what it holds, until when; extend, resend or turn off. */
/** A funder link's months: "Jul 2026 to Sep 2026" only when none between is left out, else each by name. */
const monthsWhat = (months: string[]) => {
  const last = months[months.length - 1]
  const run = months.length > 1 && monthsBetween(months[0], last) === months.length
  return run ? `${short(months[0])} to ${short(last)}` : months.map(short).join(', ')
}

/** A link's What, in the words of the Shared links table: "3 transactions, Jul 8, 2026 to Aug 28, 2026". */
export const linkWhat = (l: SharedLinkDto) =>
  l.kind === 'funder'
    ? `${l.months.length} monthly report${l.months.length === 1 ? '' : 's'}, ${monthsWhat(l.months)}`
    : `${l.transactions} transaction${l.transactions === 1 ? '' : 's'}, ${shortDate(l.from)} to ${shortDate(l.to)}`

export function SharedLinksCard({
  engagementId,
  added,
  shownId,
  personalOf,
  onShow,
}: {
  engagementId: string
  /** Links made on this page since it opened, newest first. */
  added: SharedLinkDto[]
  /** The link whose transactions the table above shows, if any: its row is marked. */
  shownId: string | null
  /** How many personal documents the link opens. */
  personalOf: (l: SharedLinkDto) => number
  /** Shows the link's transactions in the table above: what its person sees. */
  onShow: (l: SharedLinkDto) => void
}) {
  const api = useApi()
  const { data, setData, error } = useLoad<SharedLinkDto[]>(
    `/engagements/${engagementId}/shared-links`
  )
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [extending, setExtending] = useState<SharedLinkDto | null>(null)
  const [stopping, setStopping] = useState<SharedLinkDto | null>(null)
  const links = [...added.filter((a) => !data?.some((d) => d.id === a.id)), ...(data ?? [])]
  if (error && links.length === 0)
    return (
      <Card title="Shared links">
        <ErrorNote message={`The shared links could not be loaded: ${error}`} />
      </Card>
    )
  if (links.length === 0) return null
  const run = async (l: SharedLinkDto, what: 'extend' | 'resend' | 'turn-off', until?: string) => {
    setBusy(true)
    setFailed(null)
    try {
      const answer = await api.post<SharedLinkDto | { link: SharedLinkDto; emailed: boolean }>(
        `/shared-links/${l.id}/${what}`,
        what === 'extend' ? { until } : undefined
      )
      const updated = 'link' in answer ? answer.link : answer
      setData(
        [updated, ...links.filter((x) => x.id !== l.id)].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)
        )
      )
      if ('emailed' in answer && !answer.emailed)
        setFailed(
          `No email went out from this system, so ${l.recipientName} has no working link now. Try Resend again later.`
        )
      else
        setNotice(
          what === 'extend'
            ? `Extended until ${localDate(updated.expiresAt)}.`
            : what === 'resend'
              ? `Sent ${l.recipientName} a new link, until ${localDate(updated.expiresAt)}. The old link no longer works.`
              : `Turned off. ${l.recipientName} can no longer open it.`
        )
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card
      id="shared-links"
      title="Shared links"
      aside={<span>Shared with people outside the team, without an account</span>}
    >
      <ErrorNote message={failed} />
      {notice && (
        <Notice tone="ok" fade>
          {notice}
        </Notice>
      )}
      <div className="aud-tablewrap">
        <table className="aud-table fr-links-table">
          <thead>
            <tr>
              <th>Shared with</th>
              <th>What</th>
              <th>Sent</th>
              <th>Last opened</th>
              <th>Expiration</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {links.map((l) => {
              const live = !l.turnedOffAt && new Date(l.expiresAt) > new Date()
              const personal = personalOf(l)
              return (
                <tr key={l.id} className={l.id === shownId ? 'fr-link-shown' : undefined}>
                  <td>
                    <b>{l.recipientName}</b>
                    <br />
                    <small className="text-soft">{l.recipientEmail}</small>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="fr-tlink"
                      title="Show these transactions in the table above"
                      onClick={() => onShow(l)}
                    >
                      {linkWhat(l)}
                    </button>
                    {personal > 0 && (
                      <>
                        <br />
                        <small className="text-soft">
                          with {personal} personal document
                          {personal === 1 ? '' : 's'}
                        </small>
                      </>
                    )}
                  </td>
                  <td>
                    {localDate(l.createdAt)}, {shortTime(l.createdAt)}
                    <br />
                    <small className="text-soft">by {l.createdByName}</small>
                  </td>
                  <td>{l.lastOpenedAt ? localDate(l.lastOpenedAt) : 'Not yet'}</td>
                  <td>
                    {localDate(l.turnedOffAt ?? l.expiresAt)}
                    {l.turnedOffAt && (
                      <>
                        <br />
                        <small className="text-soft">Turned off</small>
                      </>
                    )}
                  </td>
                  <td className="aud-num whitespace-nowrap">
                    {!l.turnedOffAt && (
                      <Button kind="navy" size="sm" disabled={busy} onClick={() => setExtending(l)}>
                        Extend
                      </Button>
                    )}
                    {!l.turnedOffAt && (
                      <Button
                        kind="navy"
                        size="sm"
                        className="ml-2"
                        disabled={busy}
                        onClick={() => void run(l, 'resend')}
                      >
                        Resend
                      </Button>
                    )}
                    {live && (
                      <Button
                        kind="ghost"
                        size="sm"
                        className="text-danger"
                        disabled={busy}
                        onClick={() => setStopping(l)}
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
      </div>
      {extending && (
        <ExtendModal
          link={extending}
          busy={busy}
          onClose={() => setExtending(null)}
          onExtend={async (until) => {
            await run(extending, 'extend', until)
            setExtending(null)
          }}
        />
      )}
      {stopping && (
        <Modal
          title={`Turn off the link shared with ${stopping.recipientName}?`}
          onClose={() => setStopping(null)}
        >
          <p className="text-sm">
            It stops working at once, for good: {stopping.recipientName} can no longer open it, and
            an open page closes. To share again, send a new link.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button kind="ghost" onClick={() => setStopping(null)}>
              Cancel
            </Button>
            <Button
              kind="danger"
              disabled={busy}
              onClick={async () => {
                await run(stopping, 'turn-off')
                setStopping(null)
              }}
            >
              Turn off
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}

/**
 * Extend a link to a day the owner picks (Chow, 2026-12-22: "let them set how long"), at most the longest a link can
 * last (a system setting) from today. It works through the end of that day; the same address keeps working.
 */
function ExtendModal({
  link,
  busy,
  onClose,
  onExtend,
}: {
  link: SharedLinkDto
  busy: boolean
  onClose: () => void
  onExtend: (until: string) => Promise<void>
}) {
  const { min, max } = endRange(useSystemValues())
  const current = day(new Date(link.expiresAt))
  // Only the owner's own pick is kept: otherwise the day follows the settings, which may arrive after this opens.
  const [picked, setUntil] = useState<string | null>(null)
  const until = picked ?? (current >= min && current <= max ? current : min)
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    if (!until || until < min || until > max) {
      setError(`Choose a day from tomorrow to ${shortDate(max)}`)
      return
    }
    void onExtend(endOfDay(until))
  }
  return (
    <Modal title={`Extend the link shared with ${link.recipientName}`} onClose={onClose}>
      <p className="text-sm">
        It now ends {localDate(link.expiresAt)}. The same link keeps working; nothing is emailed.
      </p>
      <div className="mt-4 max-w-[16rem]">
        <UntilField
          value={until}
          onChange={(v) => {
            setUntil(v)
            setError(null)
          }}
          error={error}
        />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button kind="navy" disabled={busy} onClick={save}>
          Extend
        </Button>
      </div>
    </Modal>
  )
}
