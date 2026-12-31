import { Fragment, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ALLOWED_UPLOAD_TYPES,
  DISMISS_REASONS,
  DOCUMENT_SENSITIVITY,
  DISMISS_REASON_LABELS,
  EMAILED_KINDS,
  EMAILED_KIND_WORDS,
  INBOUND_RECEIPT_STATUS_LABELS,
  emailedFolder,
  type DismissReason,
  type EmailedFileDto,
  type EmailedFilesDto,
  type EmailedKind,
  type EmailedMoveDto,
  RECEIPTS_ADDRESS_PATTERN,
  type EngagementSummary,
  type InboundReceiptDto,
  type InboundReceiptStatus,
  type ReceiptsInboxDto,
  type WorkspaceDetail,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { ApiError } from '@/services/api'
import { shortDate } from '@/lib/format'
import { Fold } from '@/components/Fold'
import { ActionRow } from '@/components/DangerZone'
import { HandCard } from '@/components/HandCard'
import { CopyPill } from '@/components/MatchReceipts'
import { Placeholder } from '@/components/Placeholder'
import {
  Button,
  Card,
  Chip,
  EmailText,
  Empty,
  ErrorNote,
  Field,
  Modal,
  Notice,
  inputClass,
  type Tone,
} from '@/components/ui'

/** The words a subject takes, from the folder list: receipts, timesheets, … (issue #82). */
const SUBJECT_WORDS = EMAILED_KINDS.map((k) => EMAILED_KIND_WORDS[k][0]!)

/**
 * "How it works" inside the navy card (#197): shown on the Files tabs, closed until clicked elsewhere, the navy form of the "How to …?" line. A pill with
 * the "i" circle and a chevron that flips when it opens.
 */
function HowItWorks({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <details className="aud-hand-help" open={open}>
      <summary>
        <span className="aud-hand-i" aria-hidden="true">
          i
        </span>
        How it works
        <svg
          className="aud-hand-chev"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden="true"
        >
          <path
            d="M2.5 4.5 6 8l3.5-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </summary>
      <ol className="aud-hand-steps">{children}</ol>
    </details>
  )
}

/** A month as the screens say it: 2026-10 is October 2026. */
const monthLabel = (period: string) =>
  new Date(`${period}-01T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

/** Where a filed email went, in the inbox's words. */
export function whereFiled(r: InboundReceiptDto): string {
  const files = `${r.documentCount} ${r.documentCount === 1 ? 'file' : 'files'}`
  // Award documents (#156): the engagement they made, waiting for someone to review its setup.
  if (r.award)
    return `Made the engagement ${r.engagementName ?? '(since deleted)'} with ${files}; review its setup`
  if (r.kind && r.kind !== 'receipt')
    return `${files} in ${emailedFolder(r.kind).name}${r.period ? `, ${monthLabel(r.period)}` : ''}; an owner matches them`
  // A receipt filed to no engagement went to Month End Close's Receipts, where an owner matches it to the books' bills.
  if (r.kind === 'receipt' && !r.engagementId)
    return `${files} in ${emailedFolder('receipt').name}${r.period ? `, ${monthLabel(r.period)}` : ''}; an owner matches them`
  return `${files} in ${r.engagementName ?? 'an engagement'}`
}

/**
 * Move to…'s folders for one emailed file: every folder but its own, those that take its type, and for a personal
 * file (a pay stub, payroll details) only the personal ones, as File Management's Move to… offers them.
 */
export function moveOptions(
  f: Pick<EmailedFileDto, 'kind' | 'contentType' | 'personal'>
): EmailedKind[] {
  const ext = ALLOWED_UPLOAD_TYPES[f.contentType] ?? ''
  return EMAILED_KINDS.filter(
    (k) =>
      k !== f.kind &&
      emailedFolder(k).extensions.includes(ext) &&
      !(f.personal && DOCUMENT_SENSITIVITY[k] !== 'personal')
  )
}

const TONE: Record<InboundReceiptStatus, Tone> = {
  received: 'info',
  processing: 'info',
  filed: 'ok',
  unmatched: 'warn',
  rejected: 'danger',
  failed: 'danger',
  dismissed: 'muted',
}

/**
 * The workspace's receipts address. The domain is the environment's; an owner picks the part before the @, and may
 * change it later (never clear it): the old one is then refused and never used again unless a platform admin releases
 * it. Owners do not see past addresses. Platform admins see it read only.
 */
export function ReceiptsAddress({
  w,
  onChange,
}: {
  w: {
    id: string
    canManage: boolean
    receiptsAddress: string | null
    receiptsEmail: string | null
    /** Absent on the admin's page: the setting is the owners' alone. */
    readEmailedReceiptsWithAi?: boolean
    aiAvailable?: boolean
  }
  /** Called with the workspace as the save returned it, so every place showing the address updates at once. */
  onChange: (updated: WorkspaceDetail) => void | Promise<void>
}) {
  const api = useApi()
  const [local, setLocal] = useState('')
  const [error, setError] = useState<string | null>(null)
  // "That address isn't available": said under the field, not at the top (docs/ui-design-rules.md, "Something wrong in a form").
  const [taken, setTaken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [changing, setChanging] = useState(false)
  const clean = local.trim().toLowerCase()
  const valid = !clean || RECEIPTS_ADDRESS_PATTERN.test(clean)
  const domain = w.receiptsEmail?.split('@')[1]
  const setAi = async (on: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await onChange(
        await api.patch<WorkspaceDetail>(`/workspaces/${w.id}/lists`, {
          readEmailedReceiptsWithAi: on,
        })
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true)
    setError(null)
    setTaken(null)
    try {
      await onChange(
        await api.patch<WorkspaceDetail>(`/workspaces/${w.id}/lists`, { receiptsAddress: clean })
      )
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setTaken(e.message)
      else setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <ErrorNote message={error} />
      <ActionRow
        title="Documents email"
        action={
          w.receiptsAddress &&
          w.canManage && (
            <Button size="sm" kind="navy" onClick={() => setChanging(true)}>
              Change address…
            </Button>
          )
        }
      >
        {w.receiptsAddress && (
          <span className="aud-mono block text-sm">{w.receiptsEmail ?? w.receiptsAddress}</span>
        )}
        Owners and bookkeepers email receipts, payroll files and award documents here from their own
        address.
        {!w.receiptsAddress && !w.canManage && ' Not set yet. An owner sets it.'}
        {!w.receiptsAddress && w.canManage && (
          <form onSubmit={save} className="mt-3 flex flex-wrap items-center gap-2">
            <input
              className={`${inputClass} aud-mono max-w-xs`}
              aria-label="Documents address, the part before the @"
              placeholder="your-team"
              value={local}
              maxLength={40}
              onChange={(e) => {
                setLocal(e.target.value)
                setTaken(null)
              }}
            />
            <span className="aud-mono text-sm text-soft">@{domain ?? 'your documents domain'}</span>
            <Button type="submit" size="sm" kind="navy" disabled={busy || !clean || !valid}>
              Save address
            </Button>
            {!valid || taken ? (
              <small className="aud-field-error w-full" role="alert">
                {taken ??
                  '3 to 40 lowercase letters, digits and hyphens, starting and ending with a letter or digit.'}
              </small>
            ) : (
              <small className="w-full text-soft">
                Choose carefully: an address once used is never used again, by any workspace.
              </small>
            )}
          </form>
        )}
      </ActionRow>
      {w.aiAvailable && w.readEmailedReceiptsWithAi !== undefined && (
        <ActionRow
          title="Read emailed documents with AI"
          action={
            w.canManage ? (
              <input
                type="checkbox"
                aria-label="Read emailed documents with AI"
                checked={w.readEmailedReceiptsWithAi}
                disabled={busy}
                onChange={(e) => setAi(e.target.checked)}
              />
            ) : (
              <span>{w.readEmailedReceiptsWithAi ? 'On' : 'Off'}. An owner changes it.</span>
            )
          }
        >
          <span className="aud-ai-tag my-1 inline-block">✨ Optional AI Automation</span>
          <span className="block">
            On, a receipt whose PDF text does not give the amount, date and vendor is sent to an AI
            model to read them, and award documents (&quot;award&quot; in the subject) are sent to
            make a new engagement. Only the attached files are sent, never the email itself. Off,
            you type what the text does not give, and award emails make no engagement.
            {w.readEmailedReceiptsWithAi &&
              ' Turned on before award emails existed? It now covers them too.'}
          </span>
        </ActionRow>
      )}
      {changing && w.receiptsAddress && (
        <ChangeReceiptsAddress
          w={{ id: w.id, receiptsAddress: w.receiptsAddress, receiptsEmail: w.receiptsEmail }}
          domain={domain}
          onClose={() => setChanging(false)}
          onChanged={async (updated) => {
            setChanging(false)
            await onChange(updated)
          }}
        />
      )}
    </>
  )
}

/**
 * An owner changes the workspace's receipts address. The old one stops working at once: mail still sent to it is
 * refused, and it is never offered to any workspace again (unless a platform admin releases it).
 */
function ChangeReceiptsAddress({
  w,
  domain,
  onClose,
  onChanged,
}: {
  w: { id: string; receiptsAddress: string; receiptsEmail: string | null }
  domain: string | undefined
  onClose: () => void
  onChanged: (updated: WorkspaceDetail) => Promise<void>
}) {
  const api = useApi()
  const [local, setLocal] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [taken, setTaken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  const clean = local.trim().toLowerCase()
  const fieldError = !clean
    ? null
    : taken
      ? taken
      : !RECEIPTS_ADDRESS_PATTERN.test(clean)
        ? '3 to 40 lowercase letters, digits and hyphens, starting and ending with a letter or digit.'
        : clean === w.receiptsAddress
          ? 'That is the address now.'
          : null
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!clean || fieldError) return
    setBusy(true)
    setError(null)
    setTaken(null)
    try {
      await onChanged(
        await api.patch<WorkspaceDetail>(`/workspaces/${w.id}/lists`, { receiptsAddress: clean })
      )
    } catch (e) {
      // Taken, or kept as another's old address: said under the field. Anything else, at the top.
      if (e instanceof ApiError && e.status === 409) setTaken(e.message)
      else setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Change the documents address" onClose={onClose}>
      <form onSubmit={save} className="aud-change-address">
        <ErrorNote message={error} />
        <div className="aud-change-address-lead">
          <p>
            <strong>
              Mail to <span className="aud-mono">{w.receiptsEmail ?? w.receiptsAddress}</span> is
              refused from the moment you change it.
            </strong>
          </p>
          <ol>
            <li>Tell your owners and bookkeepers the new address.</li>
            <li>Ask vendors who send receipts there to use it too.</li>
            <li>The old address can't be chosen again, here or by anyone else.</li>
          </ol>
        </div>
        <Field label="New address, the part before the @" error={fieldError} required>
          <div className="aud-change-address-input">
            <input
              ref={field}
              className={`${inputClass} aud-mono`}
              placeholder="your-team"
              value={local}
              maxLength={40}
              onChange={(e) => {
                setLocal(e.target.value)
                setTaken(null)
              }}
            />
            <span className="aud-mono text-sm text-soft">@{domain ?? 'your documents domain'}</span>
          </div>
        </Field>
        <div className="aud-change-address-foot">
          <Button kind="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy || !clean || !!fieldError}>
            Change address
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Emailing documents in, explained once for both kinds of email (#197): the address, then each question with its
 * subject, an example and its steps behind "How it works". Its own box, beside whatever lists what arrived; only
 * owners and bookkeepers send, so an auditor sees none of it.
 */
export function EmailInBox({
  address,
  steps = false,
}: {
  address: string | null
  /** Its "How it works" steps start open. */
  steps?: boolean
}) {
  if (!address) return null
  return (
    <HandCard
      title="Quickly email in documents for processing"
      icon="📬"
      lead="Email documents and receipts to link them to your workspace and engagements."
    >
      <CopyPill label="Email" value={address} />
      <div className={steps ? 'aud-hand-two' : undefined}>
        <div className="aud-hand-q">
          <h3>Emailing receipts?</h3>
          <p className="aud-hand-address">
            <span className="aud-hand-address-label">Subject</span>
            <span className="aud-mono">&lt;word&gt; &lt;month&gt;</span>
          </p>
          <CopyPill label="Example" value="receipts November" />
          <HowItWorks open={steps}>
            <li>Send from the email you sign in with, up to 10 files per email.</li>
            <li>
              Subject word:{' '}
              {SUBJECT_WORDS.map((w, i) => (
                <Fragment key={w}>
                  {i > 0 && ' '}
                  <code className="aud-hand-word">{w}</code>
                </Fragment>
              ))}
              . No word: they&apos;re receipts. Add an engagement&apos;s code to file them on its
              month.
            </li>
            <li>Name the month, or they go in this month. We email you where they went.</li>
            <li>Never email eligibility records: upload those on the engagement.</li>
          </HowItWorks>
        </div>
        <div className="aud-hand-q">
          <h3>Emailing documents to start an engagement?</h3>
          <p className="aud-hand-address">
            <span className="aud-hand-address-label">Subject</span>
            <span className="aud-mono">award &lt;engagement name&gt;</span>
          </p>
          <CopyPill label="Example" value="award Summer Bridge" />
          <HowItWorks open={steps}>
            <li>
              Put <code className="aud-hand-word">award</code> in the subject. No month is needed.
            </li>
            <li>
              Attach the award letter, contract, proposal or budget (PDF, Word, PNG or JPG), each
              file with its own name. Reading works best on PDF or Word files you get directly from
              the funder vs scans or photos.
            </li>
            <li>
              It needs &ldquo;Read emailed documents with AI&rdquo; turned on by an owner in
              Workspace Settings.
            </li>
            <li>We email you what to check. Fix each item, then press Mark reviewed.</li>
          </HowItWorks>
        </div>
      </div>
    </HandCard>
  )
}

/**
 * The emailed documents inbox: every emailed receipt or payroll file and what became of it, newest first. Owners and
 * bookkeepers run a failed one again, and file one that needs filing as what they say it is, into the month (and, for a
 * receipt, the engagement) they choose; an auditor reads.
 */
export function ReceiptsInbox({
  workspaceId,
  address,
  engagements,
  engagementId,
  onChange,
}: {
  workspaceId: string
  /** The workspace's receipts email as the page has it, so a change shows here at once (the inbox's own is older). */
  address: string | null
  engagements: EngagementSummary[]
  /** Lists only the documents of this engagement: its Files tab. */
  engagementId?: string
  /** After a receipt is filed, moved, dismissed or run again: the page's owner actions count it again. */
  onChange?: () => void
}) {
  const api = useApi()
  const {
    data,
    error,
    setData: setInbox,
  } = useLoad<ReceiptsInboxDto>(`/workspaces/${workspaceId}/receipts-inbox`)
  const setData = (next: ReceiptsInboxDto) => {
    setInbox(next)
    onChange?.()
  }
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [filing, setFiling] = useState<InboundReceiptDto | null>(null)
  const [dismissing, setDismissing] = useState<InboundReceiptDto | null>(null)
  const [moving, setMoving] = useState<InboundReceiptDto | null>(null)
  const [moved, setMoved] = useState<string | null>(null)
  if (error) return <ErrorNote message={error} />
  if (!data) return <Placeholder />
  const runAgain = async (id: string) => {
    setBusy(id)
    setActionError(null)
    try {
      setData(await api.post<ReceiptsInboxDto>(`/inbound-receipts/${id}/run-again`))
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const listed = engagementId
    ? data.items.filter((r) => r.engagementId === engagementId)
    : data.items
  const settled = (r: InboundReceiptDto) =>
    r.status === 'filed' || r.status === 'rejected' || r.status === 'dismissed'
  const open = listed.filter((r) => !settled(r))
  const done = listed.filter(settled)
  const table = (items: InboundReceiptDto[]) => (
    <div className="aud-tablewrap">
      <table className="aud-table aud-table-fit">
        <thead>
          <tr>
            <th>Received</th>
            <th>From</th>
            <th>Subject</th>
            <th>Status</th>
            <th>What happened</th>
            {data.canManage && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap">{shortDate(r.receivedAt)}</td>
              <td className="aud-mono text-xs">
                {r.fromAddress ? <EmailText value={r.fromAddress} /> : '—'}
              </td>
              <td>{r.subject || <span className="text-soft">(no subject)</span>}</td>
              <td>
                <Chip tone={TONE[r.status]}>{INBOUND_RECEIPT_STATUS_LABELS[r.status]}</Chip>
              </td>
              <td className="text-sm">
                {r.status === 'filed' &&
                  (r.award && r.engagementId ? (
                    <Link to={`/engagements/${r.engagementId}/files`}>{whereFiled(r)}</Link>
                  ) : (
                    <span>{whereFiled(r)}</span>
                  ))}
                {r.reason && <span>{capitalize(r.reason)}</span>}
                {r.error && <span className="aud-table-sub">{r.error}</span>}
              </td>
              {data.canManage && (
                <td>
                  {/* Stacked, so the column stays narrow and the table fits its card. */}
                  <div className="aud-row-actions">
                    {r.status === 'unmatched' && (
                      <Button size="sm" kind="navy" onClick={() => setFiling(r)}>
                        File it
                      </Button>
                    )}
                    {(r.status === 'failed' || r.status === 'unmatched') && (
                      <button
                        type="button"
                        className="aud-linkbtn"
                        disabled={busy === r.id}
                        onClick={() => runAgain(r.id)}
                      >
                        Run again
                      </button>
                    )}
                    {(r.status === 'failed' || r.status === 'unmatched') && (
                      <button
                        type="button"
                        className="aud-linkbtn aud-linkbtn-danger"
                        onClick={() => setDismissing(r)}
                      >
                        Dismiss
                      </button>
                    )}
                    {/* Whoever emailed it, or an owner, until an owner matched it: the server says which. */}
                    {r.status === 'filed' && r.documentCount > 0 && !r.award && (
                      <Button size="sm" kind="navy" onClick={() => setMoving(r)}>
                        Move to…
                      </Button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  return (
    <Card title="Reconcile documents we couldn't match">
      {!data.configured ? (
        <Notice tone="info">
          Emailing documents in is not set up on this server yet: it needs the email provider
          connected first. Documents that came in elsewhere still show below.
        </Notice>
      ) : (
        !address && (
          <Notice tone="info">
            Not set up yet: an owner sets the documents address under Workspace Settings.
          </Notice>
        )
      )}
      <ErrorNote message={actionError} />
      {moved && (
        <Notice tone="ok" fade>
          {moved}
        </Notice>
      )}
      {open.length === 0 ? (
        <p className="text-sm text-soft">
          {listed.length ? 'Every emailed document is filed.' : 'Nothing emailed in yet.'}
        </p>
      ) : (
        table(open)
      )}
      {done.length > 0 && (
        <Fold className="mt-3" head={`${done.length} already filed or refused`}>
          {table(done)}
        </Fold>
      )}
      {dismissing && (
        <DismissModal
          receipt={dismissing}
          onClose={() => setDismissing(null)}
          onDismissed={(inbox) => {
            setData(inbox)
            setDismissing(null)
          }}
        />
      )}
      {moving && (
        <MoveModal
          workspaceId={workspaceId}
          receipt={moving}
          onClose={() => setMoving(null)}
          onMoved={(note) => {
            setMoved(note)
            setMoving(null)
            onChange?.()
          }}
        />
      )}
      {filing && (
        <FileModal
          receipt={filing}
          engagements={engagements}
          onClose={() => setFiling(null)}
          onFiled={(inbox) => {
            setData(inbox)
            setFiling(null)
          }}
        />
      )}
    </Card>
  )
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Files one emailed document that needs filing: what it is (a receipt or one of the month's payroll folders), the month,
 * and a receipt's engagement (its month a draft, started if it is not yet). Starts from what the subject said.
 */
function FileModal({
  receipt,
  engagements,
  onClose,
  onFiled,
}: {
  receipt: InboundReceiptDto
  engagements: EngagementSummary[]
  onClose: () => void
  onFiled: (inbox: ReceiptsInboxDto) => void
}) {
  const api = useApi()
  const [kind, setKind] = useState<EmailedKind>(receipt.kind ?? 'receipt')
  const [engagementId, setEngagementId] = useState(
    receipt.engagementId ?? (engagements.length === 1 ? engagements[0]!.id : '')
  )
  const [period, setPeriod] = useState(receipt.period ?? receipt.receivedAt.slice(0, 7))
  const isReceipt = kind === 'receipt'
  const [error, setError] = useState<string | null>(null)
  // "Choose the engagement": a workspace that has never imported its books files receipts on an engagement only.
  const [engagementError, setEngagementError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true)
    setError(null)
    setEngagementError(null)
    try {
      onFiled(
        await api.post<ReceiptsInboxDto>(`/inbound-receipts/${receipt.id}/file`, {
          kind,
          ...(isReceipt && engagementId && { engagementId }),
          period,
        })
      )
    } catch (e) {
      const message = (e as Error).message
      if (isReceipt && !engagementId && /choose the engagement/i.test(message))
        setEngagementError(message)
      else setError(message)
      setBusy(false)
    }
  }
  return (
    <Modal title="File an emailed document" onClose={onClose}>
      <form onSubmit={save} className="grid gap-4">
        <p className="text-sm text-soft">
          {receipt.subject || '(no subject)'} · {receipt.fromAddress} ·{' '}
          {shortDate(receipt.receivedAt)}
        </p>
        <ErrorNote message={error} />
        <Field
          label="What is it"
          hint={
            receipt.kind
              ? `Read from the subject: ${emailedFolder(receipt.kind).name}${receipt.period ? `, ${monthLabel(receipt.period)}` : ''}.`
              : undefined
          }
          required
        >
          <select
            className={inputClass}
            value={kind}
            onChange={(e) => setKind(e.target.value as EmailedKind)}
            required
          >
            {EMAILED_KINDS.map((k) => (
              <option key={k} value={k}>
                {emailedFolder(k).name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Month"
          hint={
            isReceipt
              ? 'A draft month within the contract; it is started if it is not yet.'
              : "Goes into this month's payroll files on Month End Close; an owner matches them."
          }
          required
        >
          <input
            type="month"
            className={inputClass}
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            required
          />
        </Field>
        {isReceipt && (
          <Field
            label="Engagement"
            hint="Leave it empty to file it in Month End Close's Receipts, where an owner matches it to the books' bills."
            error={engagementError}
          >
            <select
              className={inputClass}
              value={engagementId}
              onChange={(e) => {
                setEngagementId(e.target.value)
                setEngagementError(null)
              }}
            >
              <option value="">None: Month End Close's Receipts</option>
              {engagements.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.code ? ` (${c.code})` : ''}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="flex justify-end gap-2">
          <Button kind="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy || !period}>
            File it
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/** Puts aside a receipt that needs filing but should never be filed, with its reason; it leaves the inbox. */
function DismissModal({
  receipt,
  onClose,
  onDismissed,
}: {
  receipt: InboundReceiptDto
  onClose: () => void
  onDismissed: (inbox: ReceiptsInboxDto) => void
}) {
  const api = useApi()
  const [reason, setReason] = useState<DismissReason | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dismiss = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!reason) return
    setBusy(true)
    setError(null)
    try {
      onDismissed(
        await api.post<ReceiptsInboxDto>(`/inbound-receipts/${receipt.id}/dismiss`, { reason })
      )
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Dismiss this emailed document?" onClose={onClose}>
      <form onSubmit={dismiss} className="grid gap-4">
        <ErrorNote message={error} />
        <p className="text-sm">
          {receipt.subject || '(no subject)'} · {receipt.fromAddress ?? 'unknown sender'}. It leaves
          the inbox and nothing is filed. The access log keeps who dismissed it and why.
        </p>
        <fieldset className="aud-field">
          <span>
            Why<i className="aud-req">*</i>
          </span>
          <div className="grid gap-2">
            {DISMISS_REASONS.map((r) => (
              <label key={r} className="inline-flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="reason"
                  checked={reason === r}
                  onChange={() => setReason(r)}
                />
                {DISMISS_REASON_LABELS[r]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button type="button" kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy || !reason}>
            Dismiss
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Move to… on an emailed document: each file it filed, with the folder it goes to (whoever emailed it, or an owner,
 * until an owner matched it; owner's decision, 2026-11-17). A file that can't move says why instead of a choice.
 */
function MoveModal({
  workspaceId,
  receipt,
  onClose,
  onMoved,
}: {
  workspaceId: string
  receipt: InboundReceiptDto
  onClose: () => void
  onMoved: (note: string) => void
}) {
  const api = useApi()
  const { data, error: loadError } = useLoad<EmailedFilesDto>(
    `/workspaces/${workspaceId}/emailed/${receipt.id}/files`
  )
  const [files, setFiles] = useState<EmailedFileDto[] | null>(null)
  const [to, setTo] = useState<Record<string, EmailedKind | ''>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const shown = files ?? data?.files ?? null
  const chosen = (shown ?? []).filter((f) => !f.cannotMove && to[f.id])
  const go = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!chosen.length) return
    setBusy(true)
    setError(null)
    const notes: string[] = []
    try {
      for (const f of chosen) {
        const done = await api.post<EmailedMoveDto>(
          `/workspaces/${workspaceId}/emailed/${receipt.id}/files/${f.id}/move`,
          { to: to[f.id] }
        )
        setFiles(done.files)
        notes.push(done.note)
      }
      onMoved(notes.join(' '))
    } catch (e) {
      // What moved before the refusal stays moved: the list shows where each file is now.
      setError((e as Error).message)
      setTo({})
      setBusy(false)
    }
  }
  return (
    <Modal title="Move emailed files" onClose={onClose}>
      <form onSubmit={go} className="grid gap-4">
        <p className="text-sm text-soft">
          {receipt.subject || '(no subject)'} · {shortDate(receipt.receivedAt)}
        </p>
        <ErrorNote message={loadError ?? error} />
        {!shown ? (
          <Empty>Loading…</Empty>
        ) : (
          shown.map((f) => {
            const options = moveOptions(f)
            const where = `In ${emailedFolder(f.kind).name}${f.period ? `, ${monthLabel(f.period)}` : ''}.`
            return (
              <Field
                key={f.id}
                label={f.fileName}
                hint={
                  f.cannotMove
                    ? `${where} ${f.cannotMove}.`
                    : options.length
                      ? where
                      : `${where} No other folder takes this file.`
                }
              >
                {!f.cannotMove && options.length > 0 && (
                  <select
                    className={inputClass}
                    aria-label={`Move ${f.fileName} to`}
                    value={to[f.id] ?? ''}
                    onChange={(e) => setTo({ ...to, [f.id]: e.target.value as EmailedKind | '' })}
                  >
                    <option value="">Leave it here</option>
                    {options.map((k) => (
                      <option key={k} value={k}>
                        {emailedFolder(k).name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )
          })
        )}
        <div className="flex justify-end gap-2">
          <Button kind="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="navy" type="submit" disabled={busy || !chosen.length}>
            {busy ? 'Moving…' : 'Move'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
