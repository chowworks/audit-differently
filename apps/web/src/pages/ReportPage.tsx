import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ENGAGEMENT_KIND_LABELS,
  type ClosingInput,
  type EngagementSummary,
  type ReportDetail,
} from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { auditsIn, roleIn } from '@/lib/auditor'
import { useNav } from '@/nav/NavData'
import { CustomFieldPills } from '@/components/CustomFields'
import { Placeholder } from '@/components/Placeholder'
import { useApi, useLoad } from '@/hooks/useApi'
import { useChangedOver } from '@/hooks/useChanged'
import { ApiError } from '@/services/api'
import { periodLabel, shortDate } from '@/lib/format'
import { Icon } from '@/components/icons'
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
} from '@/components/ui'
import { DocumentLink } from '@/components/DocumentLink'
import { AttachModal } from '@/components/AttachModal'
import { DocumentMenuModal } from '@/components/DocumentMenuModal'
import { ImportTransactionsModal } from '@/components/ImportTransactionsModal'
import { MatchReceipts } from '@/components/MatchReceipts'
import { PayrollProof } from '@/components/PayrollProof'
import { CostCheckModal, CostCheckOpen, type Rechecked } from './report-layouts/CostCheck'
import { CrossCheckModal, isCrossCheck } from './report-layouts/CrossCheck'
import { FundersFormModal } from './ReportFormPage'
import { MonthFrame } from './report-layouts/MonthFrame'
import { MonthView } from './report-layouts/MonthView'
import { unexplainedCheck } from './report-layouts/shared'
import { useRowEditing } from './report-layouts/row-editing'

/** An engagement's month on its own page. */
export function ReportPage() {
  const { id } = useParams()
  const memberships = useMemberships()
  const { engagements, error, refresh } = useNav()
  const c = engagements?.find((e) => e.reports.some((r) => r.id === id))
  const known = !!c
  // A month made a moment ago is not in the list yet: fetch it once more.
  useEffect(() => {
    if (engagements && !known) void refresh().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !engagements])
  // An auditor's one page of an engagement is its final report (#214), whichever month a link names.
  if (c && auditsIn(memberships, c.workspaceId))
    return <Navigate to={`/engagements/${c.id}/report`} replace />
  if (error && !engagements) return <ErrorNote message={error} />
  if (!engagements) return <Placeholder cards={2} />
  return id ? <Month key={id} id={id} engagement={c ?? null} /> : null
}

/**
 * One month, loaded and worked on: the same on its page, under the engagement tabs, and in the dialog that Home and
 * Month End Close open over their lists.
 */
export function Month({
  id,
  engagement,
  onGone,
}: {
  id: string
  engagement: EngagementSummary | null
  /** In a dialog: closes it when the month is deleted. */
  onGone?: () => void
}) {
  const api = useApi()
  // The open is the one logged read; each change answers with the page as it now stands, so nothing re-fetches.
  const { data: r, error, setData } = useLoad<ReportDetail>(`/reports/${id}`)
  // Workspace Settings opens over the month, and a mapping changed there can send the month back to a draft.
  useChangedOver(useSearchParams()[0].has('settings'), () => {
    void api
      .get<ReportDetail>(`/reports/${id}?again=1`)
      .then(setData)
      .catch(() => undefined)
  })
  const [importing, setImporting] = useState(false)
  const [closing, setClosing] = useState<
    'approve' | 'send-back' | 'request-edits' | 'reopen' | null
  >(null)
  const [signing, setSigning] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The check whose dialog is open: a cost rule check (#116), or one that compares records (#204).
  const [costCheck, setCostCheck] = useState<string | null>(null)
  // What its Check again last found: the dialog reopens on the check's new id, or on none once it cleared.
  const [rechecked, setRechecked] = useState<Rechecked | null>(null)
  // Back on the month's tab, it reloads: a change made on another page or tab shows here (#116). Not logged again.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== 'visible') return
      void api
        .get<ReportDetail>(`/reports/${id}?again=1`)
        .then(setData)
        .catch(() => undefined)
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [api, id, setData])
  const [earlier, setEarlier] = useState(false)
  const [form, setForm] = useState(false)
  const { refresh } = useNav()
  // The signed copy on file: open it, replace it or remove it.
  const [signedMenu, setSignedMenu] = useState(false)
  const navigate = useNavigate()
  const memberships = useMemberships()

  const run = async (fn: () => Promise<ReportDetail>, ok?: string) => {
    setBusy(true)
    setNotice(null)
    try {
      setData(await fn())
      if (ok) setNotice({ tone: 'ok', text: ok })
    } catch (e) {
      setNotice({ tone: 'danger', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  // A row's dialogs (edit, attach, remove), shared with the month end page so a row changes the same way there.
  const rows = useRowEditing({
    onChange: setData,
    onNotice: setNotice,
    run: (fn, ok) => void run(fn, ok),
  })

  // A check on another month links here at one of its expenses (#204): show it once the month is loaded.
  // This month, not the one before it: moving between months keeps the last one on screen until the next loads.
  const loadedId = r?.id
  useEffect(() => {
    const m = /^#expense-(.+)$/.exec(window.location.hash)
    if (loadedId === id && m) setHighlight(m[1]!)
  }, [loadedId, id])

  useEffect(() => {
    if (!highlight) return
    document
      .getElementById(`expense-${highlight}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => setHighlight(null), 2500)
    return () => clearTimeout(t)
  }, [highlight])

  if (error) return <ErrorNote message={error} />
  if (!r) return onGone ? <Empty>Loading…</Empty> : <Placeholder cards={2} />
  // An auditor whose engagements have not loaded, or on a month still being worked: their page is the final report.
  const role = roleIn(memberships, r.engagement.workspace.id)
  if (role === 'auditor') return <Navigate to={`/engagements/${r.engagement.id}/report`} replace />

  const act = rows.forMonth(r)
  const submit = () => {
    // Not blocking (owner's decision, 2026-12-21): the person is told which lines print with no explanation (#115).
    const unexplained = unexplainedCheck(r)
    if (
      unexplained &&
      !confirm(`${unexplained.message}\n\nSubmit ${periodLabel(r.period)} without them?`)
    )
      return
    return run(
      async () => {
        try {
          return await api.post<ReportDetail>(`/reports/${r.id}/submit`)
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) throw new Error(e.message)
          throw e
        }
      },
      `${periodLabel(r.period)} submitted to ${r.engagement.funder ?? 'the funder'}.`
    )
  }
  const downloadBundle = async () => {
    setBusy(true)
    setNotice(null)
    try {
      await api.download(
        `/reports/${r.id}/bundle`,
        `${r.engagement.name} - ${periodLabel(r.period)} - bundle.zip`
      )
      setNotice({
        tone: 'ok',
        text: "Month's bundle downloaded. The download is in the access log.",
      })
    } catch (e) {
      setNotice({ tone: 'danger', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  /** An empty month: nothing to submit, so an owner deletes it, after a yes, and lands on its engagement. */
  const deleteMonth = async () => {
    if (
      !confirm(
        `Delete ${periodLabel(r.period)}? It has no expenses, no payroll and no files, so there is nothing to submit. You can start it again later.`
      )
    )
      return
    setBusy(true)
    try {
      const { engagementId } = await api.del<{ engagementId: string }>(`/reports/${r.id}`)
      // The list still names the month: without this its address would lead back to the report just deleted.
      await refresh().catch(() => undefined)
      // Over a list, closing it is back on the list.
      if (onGone) return onGone()
      navigate(`/engagements/${engagementId}/months?period=${r.period}`)
    } catch (e) {
      setNotice({ tone: 'danger', text: (e as Error).message })
      setBusy(false)
    }
  }

  const receiptsCard = (
    <MatchReceipts
      report={r}
      onChange={setData}
      onNotice={(text) => setNotice({ tone: 'ok', text })}
    />
  )
  const payrollProofCard = (
    <PayrollProof
      report={r}
      onChange={setData}
      onNotice={(text) => setNotice({ tone: 'ok', text })}
    />
  )
  const modals = (
    <>
      {importing && (
        <ImportTransactionsModal
          engagementId={r.engagement.id}
          reportId={r.id}
          onClose={() => setImporting(false)}
          onImported={(result) => result.report && setData(result.report)}
        />
      )}
      {rows.modals}
      {form && <FundersFormModal report={r} onClose={() => setForm(false)} />}
      {earlier && (
        <Modal title="Earlier submissions" onClose={() => setEarlier(false)} wide>
          <div className="rl-c-dialog">
            <EarlierSubmissions report={r} />
          </div>
        </Modal>
      )}
      {signedMenu && r.signedCopy && (
        <DocumentMenuModal
          doc={r.signedCopy}
          canManage={r.status !== 'submitted'}
          replaceWith={{
            workspaceId: r.engagement.workspace.id,
            engagementId: r.engagement.id,
            kind: 'signed-report',
            period: r.period,
          }}
          onClose={() => setSignedMenu(false)}
          onChanged={({ added, removedId }) => {
            setSignedMenu(false)
            setData({
              ...r,
              documents: [
                ...(added ? [added] : []),
                ...r.documents.filter((x) => x.id !== removedId),
              ],
              signedCopy: added ?? null,
              can: { ...r.can, attachSigned: !added },
            })
            setNotice({
              tone: 'ok',
              text: added ? 'Signed copy replaced.' : 'Signed copy removed.',
            })
          }}
        />
      )}
      {signing && (
        <AttachModal
          title={`Signed report for ${periodLabel(r.period)}`}
          workspaceId={r.engagement.workspace.id}
          engagementId={r.engagement.id}
          period={r.period}
          defaultKind="signed-report"
          kinds={['signed-report']}
          uploadOnly
          onClose={() => setSigning(false)}
          onPick={async (doc) => {
            setSigning(false)
            // The upload's answer is the new document; the page adds it without asking again.
            setData({
              ...r,
              documents: [doc, ...r.documents],
              signedCopy: doc,
              can: { ...r.can, attachSigned: false },
            })
            setNotice({ tone: 'ok', text: 'Signed copy on file.' })
          }}
        />
      )}
      {closing === 'approve' && (
        <ClosingModal
          report={r}
          onClose={() => setClosing(null)}
          onSave={async (body) => {
            setData(await api.post<ReportDetail>(`/reports/${r.id}/closing`, body))
            setClosing(null)
            setNotice({
              tone: 'ok',
              text: `Month-end closing of ${periodLabel(r.period)} recorded as approved.`,
            })
          }}
        />
      )}
      {closing === 'send-back' && (
        <SendBackModal
          report={r}
          onClose={() => setClosing(null)}
          onSave={async (reason) => {
            setData(await api.post<ReportDetail>(`/reports/${r.id}/send-back`, { reason }))
            setClosing(null)
            setNotice({
              tone: 'ok',
              text: `Month-end closing of ${periodLabel(r.period)} sent back. The month is a draft again.`,
            })
          }}
        />
      )}
      {closing === 'request-edits' && (
        <RequestEditsModal
          report={r}
          onClose={() => setClosing(null)}
          onSave={async (comment) => {
            setData(await api.post<ReportDetail>(`/reports/${r.id}/request-edits`, { comment }))
            setClosing(null)
            setNotice({
              tone: 'ok',
              text:
                r.status === 'closed'
                  ? `Edits requested. ${periodLabel(r.period)} is a draft again and its closing needs approving again.`
                  : `Edits requested on ${periodLabel(r.period)}. The request shows on the month until its closing is approved.`,
            })
          }}
        />
      )}
      {closing === 'reopen' && (
        <ReopenModal
          report={r}
          onClose={() => setClosing(null)}
          onSave={async (reason) => {
            setData(await api.post<ReportDetail>(`/reports/${r.id}/reopen`, { reason }))
            setClosing(null)
            setNotice({
              tone: 'ok',
              text: `${periodLabel(r.period)} reopened. It is a draft again: correct it, then it can be submitted once an owner approves its closing again.`,
            })
          }}
        />
      )}
    </>
  )

  const pill = pillOf(r)
  return (
    <CostCheckOpen.Provider value={setCostCheck}>
      <MonthFrame
        engagement={engagement}
        name={r.engagement.name}
        about={[ENGAGEMENT_KIND_LABELS[r.engagement.kind], r.engagement.number]}
        period={r.period}
        alone={!!onGone}
        pill={<Chip tone={pill.tone}>{pill.words}</Chip>}
        links={
          <>
            {r.reopenings.length > 0 && (
              <button
                type="button"
                className="aud-linkbtn mf-tool"
                onClick={() => setEarlier(true)}
              >
                <Icon name="folder" size={17} /> Earlier submissions ({r.reopenings.length})
              </button>
            )}
            <button type="button" className="aud-linkbtn mf-tool" onClick={() => setForm(true)}>
              <Icon name="clipboard" size={17} /> Funder&apos;s form
            </button>
            {r.signedCopy && (
              <button
                type="button"
                className="aud-linkbtn mf-tool"
                onClick={() => setSignedMenu(true)}
              >
                <Icon name="file" size={17} /> Signed copy
              </button>
            )}
            <button
              type="button"
              className="aud-linkbtn mf-tool"
              disabled={busy}
              onClick={() => void downloadBundle()}
              aria-label="Download the month's bundle"
              title="Download the month's bundle: the signed report, the ledger summary and the supporting records in one zip, to send with the invoice. Personal records are never in it."
            >
              <Icon name="download" size={17} /> Download
            </button>
          </>
        }
        facts={
          <CustomFieldPills
            fields={r.engagement.customFields}
            kind={r.engagement.kind}
            values={r.engagement.customValues}
          />
        }
      >
        <MonthView
          r={r}
          role={role}
          busy={busy}
          notice={notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          highlight={highlight}
          receipts={receiptsCard}
          payrollProof={payrollProofCard}
          act={{
            ...act,
            addExpense: () => act.add('expense'),
            addPayroll: () => act.add('payroll'),
            importTransactions: () => setImporting(true),
            approve: () => setClosing('approve'),
            sendBack: () => setClosing('send-back'),
            requestEdits: () => setClosing('request-edits'),
            reopen: () => setClosing('reopen'),
            attachSigned: () => setSigning(true),
            submit: () => void submit(),
            // Opens this month's explanations, whichever month the burn rate page would show first.
            explain: () => {
              onGone?.()
              navigate(`/engagements/${r.engagement.id}/budget?month=${r.id}`)
            },
            recheck: () =>
              void run(
                () => api.post<ReportDetail>(`/reports/${r.id}/recheck`),
                'Checks run again.'
              ),
            deleteMonth: () => void deleteMonth(),
          }}
        />
      </MonthFrame>
      {modals}
      {/* The check's own dialog: a cross-check's (#204), open or decided, or the one Check again last ran. */}
      {costCheck &&
      (r.checks.some((k) => k.id === costCheck && isCrossCheck(k)) ||
        (r.decisions ?? []).some((d) => d.checkId === costCheck && isCrossCheck(d)) ||
        (!!rechecked?.code &&
          !r.checks.some((k) => k.id === costCheck) &&
          !(r.decisions ?? []).some((d) => d.checkId === costCheck))) ? (
        <CrossCheckModal
          key={costCheck}
          r={r}
          checkId={costCheck}
          onClose={() => {
            setCostCheck(null)
            setRechecked(null)
          }}
          onGo={(next) => {
            setCostCheck(next)
            setRechecked(null)
          }}
          onShow={setHighlight}
          rechecked={rechecked}
          onRechecked={(next, result, checkId) => {
            setData(next)
            setRechecked(result)
            if (checkId) setCostCheck(checkId)
          }}
          onSaved={(next, text) => {
            setData(next)
            setNotice({ tone: 'ok', text: text ?? 'Decision saved.' })
          }}
        />
      ) : (
        costCheck && (
          <CostCheckModal
            // A fresh dialog for each check: a choice or comment begun on one never carries to the next.
            key={costCheck}
            r={r}
            checkId={costCheck}
            onClose={() => {
              setCostCheck(null)
              setRechecked(null)
            }}
            onGo={(next) => {
              setCostCheck(next)
              setRechecked(null)
            }}
            rechecked={rechecked}
            onRechecked={(next, result, checkId) => {
              setData(next)
              setRechecked(result)
              if (checkId) setCostCheck(checkId)
            }}
            onSaved={(next) => {
              setData(next)
              setNotice({ tone: 'ok', text: 'Decision saved.' })
            }}
          />
        )
      )}
    </CostCheckOpen.Provider>
  )
}

/** Where a month stands, in a word, beside its name. */
function pillOf(r: ReportDetail): { words: string; tone: 'ok' | 'danger' | 'muted' } {
  if (r.status === 'submitted') return { words: 'Submitted', tone: 'ok' }
  if (r.dueDate.slice(0, 10) < today()) return { words: 'Overdue', tone: 'danger' }
  return r.status === 'closed'
    ? { words: 'Approved', tone: 'ok' }
    : { words: 'Draft', tone: 'muted' }
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * The month-end closing: the company's own approval of the month (the CEO's, often given offline) before the
 * report goes to the funder. The bookkeeper records who approved it and when.
 */
function ClosingModal({
  report,
  onClose,
  onSave,
}: {
  report: ReportDetail
  onClose: () => void
  onSave: (body: ClosingInput) => Promise<void>
}) {
  const [form, setForm] = useState<ClosingInput>({
    approvedBy: report.engagement.authorizerName ?? '',
    approvedOn: today(),
    note: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave(form)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Month-end closing for ${periodLabel(report.period)}`} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorNote message={error} />
        <p className="mb-4 text-sm text-soft">
          Record who approved this month for your company, and when, before it goes to{' '}
          {report.engagement.funder ?? 'the funder'}. Once approved, the ledger is locked until the
          closing is sent back.
        </p>
        {report.payrollMatched === false && (
          <Notice tone="warn">
            Payroll for this month was never matched. If it is matched later, this closing is sent
            back and needs approving again.
          </Notice>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Approved by" required>
            <input
              className={inputClass}
              value={form.approvedBy}
              onChange={(e) => setForm({ ...form, approvedBy: e.target.value })}
              maxLength={120}
              required
              data-testid="closing-by"
            />
          </Field>
          <Field label="Approved on" required>
            <input
              type="date"
              className={inputClass}
              value={form.approvedOn}
              max={today()}
              onChange={(e) => setForm({ ...form, approvedOn: e.target.value })}
              required
            />
          </Field>
        </div>
        <Field label="Note" hint="Optional" className="mt-4">
          <textarea
            className={inputClass}
            rows={2}
            maxLength={2000}
            value={form.note ?? ''}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </Field>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy} data-testid="closing-approve">
            Record as approved
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Reopening a submitted month makes it a draft again to correct it (a typo, say), with the reason on its page. Its
 * documents stay; it is closed and submitted again.
 */
function ReopenModal({
  report,
  onClose,
  onSave,
}: {
  report: ReportDetail
  onClose: () => void
  onSave: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave(reason)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Reopen ${periodLabel(report.period)} to correct it`} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorNote message={error} />
        <p className="mb-4 text-sm text-soft">
          The month becomes a draft again so you can correct it. Its documents stay, and the signed
          copy you submitted is kept under Earlier submissions. Then approve its month-end closing
          again, attach the corrected signed copy and submit it again.
        </p>
        <Field label="Why it is reopened" required>
          <textarea
            className={inputClass}
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
        </Field>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="danger" disabled={busy || !reason.trim()}>
            Reopen
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Every time the submitted month was reopened, newest first: the submission it undid, the closing's approval, who
 * reopened it and why, and the signed copy as it was submitted. Every member reads it, auditors too.
 */
function EarlierSubmissions({ report }: { report: ReportDetail }) {
  return (
    <Card title="Earlier submissions" aside={<Chip tone="muted">{report.reopenings.length}</Chip>}>
      <p className="mb-3 text-sm text-soft">
        Each time this month was reopened to correct it, what had been submitted is kept here.
      </p>
      <div className="aud-tablewrap">
        <table className="aud-table" data-testid="earlier-submissions">
          <thead>
            <tr>
              <th>Submitted on</th>
              <th>Month-end closing approved</th>
              <th>Reopened</th>
              <th>Why</th>
              <th>Signed copy as submitted</th>
            </tr>
          </thead>
          <tbody>
            {report.reopenings.map((o) => (
              <tr key={o.id}>
                <td className="whitespace-nowrap">{shortDate(o.submittedAt)}</td>
                <td>
                  {o.approvedAt ? shortDate(o.approvedAt) : '—'}
                  {o.approvedByName && <span className="aud-table-sub">by {o.approvedByName}</span>}
                </td>
                <td>
                  {shortDate(o.reopenedAt)}
                  <span className="aud-table-sub">by {o.reopenedBy}</span>
                </td>
                <td>{o.reason}</td>
                <td>
                  {o.signedDocument ? (
                    <DocumentLink doc={o.signedDocument} />
                  ) : (
                    <span className="text-soft">not on file</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/**
 * Asking for edits, with a comment: on a draft it is recorded on the month, the status unchanged; on a month whose
 * closing is approved it sends the closing back, so the month is a draft again.
 */
function RequestEditsModal({
  report,
  onClose,
  onSave,
}: {
  report: ReportDetail
  onClose: () => void
  onSave: (comment: string) => Promise<void>
}) {
  const [comment, setComment] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave(comment)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Request edits on ${periodLabel(report.period)}`} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorNote message={error} />
        <p className="mb-4 text-sm text-soft">
          {report.status === 'closed'
            ? 'The closing is sent back: the month becomes a draft again so it can be corrected, and its closing needs approving again.'
            : 'The month stays a draft. Your comment shows on it until its closing is approved.'}
        </p>
        <Field label="What needs editing" required>
          <textarea
            className={inputClass}
            rows={3}
            maxLength={500}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            required
          />
        </Field>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy || !comment.trim()}>
            ✏️ Request edits
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/** Sending the month-end closing back reopens the month as a draft, with the reason on its page. */
function SendBackModal({
  report,
  onClose,
  onSave,
}: {
  report: ReportDetail
  onClose: () => void
  onSave: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave(reason)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Send back the closing of ${periodLabel(report.period)}`} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorNote message={error} />
        <p className="mb-4 text-sm text-soft">
          The month becomes a draft again so you can correct it, and its closing needs approving
          again.
        </p>
        <Field label="Why it was sent back" required>
          <textarea
            className={inputClass}
            rows={3}
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
        </Field>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="danger" disabled={busy || !reason.trim()}>
            Send back
          </Button>
        </div>
      </form>
    </Modal>
  )
}
