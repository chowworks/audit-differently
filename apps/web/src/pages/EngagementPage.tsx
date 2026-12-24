import { Fragment, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  ENGAGEMENT_KIND_LABELS,
  tagValueLabel,
  type AuditPackagePartsDto,
  type BudgetModificationDto,
  type DocumentDto,
  type DocumentKind,
  type EngagementDetail,
  type EngagementTrack,
  type ParticipantDto,
  type ReportSummary,
  type WorkspaceDto,
  type EngagementRetention,
  retentionWords,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { awardDatesWords } from '@/components/AwardWindowNote'
import { money, nextPeriod, periodLabel, shortDate } from '@/lib/format'
import {
  daysUntil,
  nextDue,
  signedCopyOf,
  workflow,
  type RecordItem,
  type Step,
  type StepKey,
} from '@/lib/workflow'
import {
  FullDemoChip,
  Button,
  Card,
  Chip,
  Empty,
  ErrorNote,
  Modal,
  Notice,
  StatusChip,
} from '@/components/ui'
import { DeleteModal } from '@/components/DeleteModal'
import { AttachModal } from '@/components/AttachModal'
import { AddParticipantModal } from '@/components/AddParticipantModal'
import { BudgetHistoryModal } from '@/components/BudgetHistoryModal'
import { BudgetModificationModal } from '@/components/BudgetModificationModal'
import { BudgetSummary, ManageBudgetModal } from '@/components/BudgetSummary'
import { BudgetUploadModal } from '@/components/BudgetUploadModal'
import { BudgetDraft } from '@/components/BudgetDraft'
import { recheckNotice } from '@/lib/budget-recheck'
import { ImportTransactionsModal } from '@/components/ImportTransactionsModal'
import { DocumentMenuModal } from '@/components/DocumentMenuModal'
import { EditEngagementModal } from '@/components/EditEngagementModal'
import { FundersModal } from '@/components/FundersModal'
import { HandCard } from '@/components/HandCard'
import { EmailedRead, SetupReview } from '@/components/SetupReview'
import { ParticipantsModal } from '@/components/ParticipantsModal'
import { StepSummary, type SummaryRow } from '@/components/StepSummary'
import { RecordModal } from '@/components/RecordModal'
import { FundersSummary } from '@/components/Funders'
import { CustomFieldPills } from '@/components/CustomFields'
import { useMemberships } from '@/auth/memberships'
import { auditsIn, onFile } from '@/lib/auditor'
import { awardTermsSummary, ruleSetLabel, ruleSetShortLabel } from '@/components/RuleSetsField'

type Upload = { kind: DocumentKind; period: string | null; title: string }
type Focus = 'proposal' | 'award-letter' | 'contract' | 'waivers'
/** The kinds that have a step of their own; everything else at engagement level is "other records". */
const STEP_KINDS: DocumentKind[] = ['proposal', 'award-letter', 'budget-narrative', 'contract']
const OTHER_KINDS: DocumentKind[] = [
  'other',
  'mou',
  'invoice',
  'receipt',
  'purchase-order',
  'bank-statement',
  'card-statement',
  'eft-confirmation',
  'cancelled-check',
  'allocation-calculation',
  'payroll-register',
  'timesheet',
]

/** One engagement, step by step: the eight steps, the records each needs, this month, and the audit package. */
export function EngagementPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const api = useApi()
  // Opening the page is the one read the access log records. After an action here, the page shows what that action
  // returned (setData) and never fetches the engagement again: a re-fetch would log a read nobody made.
  const { data: c, error, setData } = useLoad<EngagementDetail>(id ? `/engagements/${id}` : null)
  const memberships = useMemberships()
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{
    tone: 'ok' | 'danger'
    text: string
    fade?: boolean
  } | null>(null)
  const [upload, setUpload] = useState<Upload | null>(null)
  const [record, setRecord] = useState<{ kind: DocumentKind; title: string } | null>(null)
  const [editing, setEditing] = useState<Focus | 'all' | null>(null)
  const [editingFunders, setEditingFunders] = useState(false)
  const [addingOther, setAddingOther] = useState(false)
  // "Upload a copy" of a file an email could not read or save (#156): its name, for the dialog's title.
  const [copyOf, setCopyOf] = useState<string | null>(null)
  // Set when the audit package is too big for one zip: the parts to download one by one.
  const [packageParts, setPackageParts] = useState<AuditPackagePartsDto['parts'] | null>(null)
  const [addingParticipant, setAddingParticipant] = useState(false)
  const [participantsOpen, setParticipantsOpen] = useState<{ fileFor?: string } | null>(null)
  const [monthsOpen, setMonthsOpen] = useState<'ledger' | 'submission' | null>(null)
  const [importing, setImporting] = useState(false)
  // The award's own terms, listed under the rule-set chips.
  const [termsOpen, setTermsOpen] = useState(false)
  // Manage Budget is open.
  const [managing, setManaging] = useState(false)
  // The budget upload and the budget history (GitHub issue #98), drafting the budget from a document (#113), and a
  // budget modification to add or finish (#93), opened from Manage Budget; it shows again after.
  const [budgetDialog, setBudgetDialog] = useState<
    'upload' | 'history' | 'draft' | { modify: BudgetModificationDto | null } | null
  >(null)
  const [menu, setMenu] = useState<{
    doc: DocumentDto
    kind: DocumentKind
    period: string | null
  } | null>(null)

  if (error) return <ErrorNote message={error} />
  if (!c) return <Empty>Loading…</Empty>

  // An auditor sees the engagement's records and its submitted months, never the team's work on it (#186): no workflow,
  // next step, this month, readiness or budget management.
  const audit = auditsIn(memberships, c.workspaceId)
  // An auditor's one page is the final report (#214): this address opens it.
  if (audit) return <Navigate to={`/engagements/${c.id}/report`} replace />
  const today = new Date()
  const items = c.eligibilityItems
  const w = workflow(c, c.participants, today, items)
  const due = nextDue(c, today)
  const last = c.reports[c.reports.length - 1]
  const next = last ? nextPeriod(last.period) : (c.periodStart ?? '').slice(0, 7)
  const canAddMonth =
    c.canManage && !!c.periodStart && !!c.periodEnd && next <= c.periodEnd.slice(0, 7)
  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy('x')
    setNotice(null)
    try {
      await fn()
      if (ok) setNotice({ tone: 'ok', text: ok })
    } catch (e) {
      setNotice({ tone: 'danger', text: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }
  // A record the engagement did not keep comes back into use.
  const keep = (t: EngagementTrack) =>
    run(async () =>
      setData(
        await api.patch<EngagementDetail>(`/engagements/${c.id}`, { tracks: [...c.tracks, t] })
      )
    )
  /** Starts a month: the one after the latest (Start in the ledger), or the month the "this month" card names. */
  const addMonth = (period: string = next) =>
    run(async () => {
      const report = await api.post<ReportSummary>(`/engagements/${c.id}/reports`, { period })
      setData((d) =>
        d
          ? {
              ...d,
              reports: [...d.reports, report].sort((a, b) => a.period.localeCompare(b.period)),
            }
          : d
      )
    })
  // A new file is the newest (the list is newest first); a replaced or removed one leaves the list.
  const changeDocuments = (added?: DocumentDto, removedId?: string) =>
    setData((d) =>
      d
        ? {
            ...d,
            documents: [
              ...(added ? [added] : []),
              ...d.documents.filter((x) => x.id !== removedId),
            ],
          }
        : d
    )
  const openMenu = (doc: DocumentDto, kind: DocumentKind, period: string | null = null) =>
    setMenu({ doc, kind, period })
  const downloadPackage = () =>
    run(async () => {
      const listing = await api.download<AuditPackagePartsDto>(
        `/engagements/${c.id}/audit-package`,
        `${c.name} - audit package.zip`
      )
      if (listing) setPackageParts(listing.parts)
      else
        setNotice({
          tone: 'ok',
          text: 'Audit package downloaded. The export is in the access log.',
        })
    })
  const downloadPackagePart = (n: number, fileName: string) =>
    run(async () => {
      await api.download(`/engagements/${c.id}/audit-package?part=${n}`, fileName)
      setNotice({ tone: 'ok', text: `Part ${n} downloaded. The export is in the access log.` })
    })
  const remaining = (c.awardAmount ?? 0) - c.cumulativeBilled
  const billedPct = c.awardAmount ? Math.min(100, (c.cumulativeBilled / c.awardAmount) * 100) : 0
  const editFor = (key: StepKey): Focus =>
    key === 'proposal' ? 'proposal' : key === 'award-letter' ? 'award-letter' : 'contract'
  const terms = awardTermsSummary(c.awardTerms)
  const facts = [
    c.funder ? `Funded by ${c.funder}` : 'Funder not named yet',
    c.tags.length ? c.tags.map((t) => tagValueLabel(c.tagTypes, t)).join(', ') : null,
    awardDatesWords(c),
  ].filter(Boolean)
  const others = c.documents.filter(
    (d) => !d.period && !STEP_KINDS.includes(d.kind) && d.sensitivity !== 'personal'
  )
  const readinessTone = w.readiness.pct >= 90 ? 'ok' : w.readiness.pct >= 60 ? 'warn' : 'danger'

  // The stepper, and the two side cards that stay in view while it scrolls.
  // An auditor sees only what is on file in each step, never what is still missing (#186).
  const steps = audit ? w.steps.map((s) => ({ ...s, records: s.records.filter(onFile) })) : w.steps
  const stepRows = steps.map((s) => (
    <Fragment key={s.key}>
      <StepRow
        step={s}
        audit={audit}
        canManage={c.canManage}
        onRecord={(kind, title) => setRecord({ kind, title })}
        onFact={(r) =>
          // The budget is entered line by line in its own section, not in the Details modal.
          r.key !== 'contract:budget' ? setEditing(editFor(s.key)) : setManaging(true)
        }
        onOpen={(d, kind) => openMenu(d, kind)}
        onUse={() => keep(s.key as EngagementTrack)}
      >
        {/* With the award; under the contract when no award letter is kept (#96). */}
        {s.key === (c.tracks.includes('award-letter') ? 'award-letter' : 'contract') && (
          <FundersSummary
            funders={c.funders}
            onEdit={c.canManage ? () => setEditingFunders(true) : undefined}
          />
        )}
        {s.key === 'contract' && !c.tracks.includes('contract') && (
          <p className="text-sm text-soft">
            Signed contract not kept for this engagement.{' '}
            {c.canManage && (
              <Button size="sm" kind="ghost" onClick={() => keep('contract')}>
                Keep it
              </Button>
            )}
          </p>
        )}
        {s.key === 'contract' && (
          <BudgetSummary
            lines={c.budgetLines}
            onManage={audit ? undefined : () => setManaging(true)}
            quiet={audit}
          />
        )}
        {s.key === 'participants' && (
          <StepSummary
            rows={
              c.participants.length === 0
                ? []
                : audit
                  ? // An auditor's: the participants the submitted months pay, counted, never judged (#186).
                    c.participants.map((p) => ({
                      key: p.id,
                      label: p.displayName,
                      done: true,
                      onClick: () => setParticipantsOpen({ fileFor: p.id }),
                    }))
                  : summaryRows(s.records, (r) =>
                      setParticipantsOpen({ fileFor: r.key.split(':')[1] })
                    )
            }
            neutral={audit}
            unit="participant"
            empty={
              audit
                ? 'No participant is paid in a submitted month.'
                : 'No participants yet. Add each person the program serves the day they enroll.'
            }
            action={{ label: 'Participants', onClick: () => setParticipantsOpen({}) }}
            extra={
              c.canManage && (
                <Button size="sm" onClick={() => setAddingParticipant(true)}>
                  + Add participant
                </Button>
              )
            }
          />
        )}
        {(s.key === 'ledger' || s.key === 'submission') && (
          <StepSummary
            rows={
              audit
                ? // An auditor's: every submitted month, whatever it holds (#186).
                  c.reports.map((m) => ({
                    key: m.id,
                    label: periodLabel(m.period),
                    done: true,
                    onClick: () => navigate(`/reports/${m.id}`),
                  }))
                : summaryRows(s.records, (r) =>
                    r.href?.startsWith('/reports/')
                      ? navigate(r.href)
                      : setMonthsOpen(s.key as 'ledger' | 'submission')
                  )
            }
            neutral={audit}
            unit={audit ? 'submitted month' : 'month'}
            empty={
              c.periodStart
                ? 'No month has ended yet.'
                : 'Set the contract period (step 4) and the months appear here.'
            }
            action={{
              label: 'All months',
              onClick: () => setMonthsOpen(s.key as 'ledger' | 'submission'),
            }}
            extra={
              s.key === 'ledger' && (
                <>
                  {canAddMonth && (
                    <Button size="sm" onClick={() => addMonth()} disabled={!!busy}>
                      + Start {periodLabel(next)}
                    </Button>
                  )}
                  {c.canManage && c.periodStart && c.periodEnd && (
                    <Button size="sm" onClick={() => setImporting(true)}>
                      Import transactions
                    </Button>
                  )}
                </>
              )
            }
          />
        )}
        {s.key === 'audit' && (
          <div id="audit" className="mt-3 grid gap-4">
            {!audit && (
              <>
                <div>
                  <div className="mb-1 flex justify-between text-sm">
                    <span className="text-soft">Audit ready</span>
                    <b>
                      {w.readiness.pct}% · {w.readiness.have} of {w.readiness.need} records
                    </b>
                  </div>
                  <div className="ad-progress">
                    <i style={{ width: `${w.readiness.pct}%` }} />
                  </div>
                </div>
                <div>
                  <p className="ad-group-title">What the auditor will ask for</p>
                  <ul className="ad-checklist">
                    {w.steps
                      .filter((s2) => s2.key !== 'audit' && s2.state !== 'skipped')
                      .map((s2) => {
                        const have = s2.records.filter((r) => r.done).length
                        const all = s2.records.length > 0 && have === s2.records.length
                        return (
                          <li key={s2.key}>
                            <span className={`ad-check-dot ${all ? 'on' : ''}`} aria-hidden="true">
                              {all ? '✓' : s2.n}
                            </span>
                            <span>
                              <a
                                href={`#${s2.key}`}
                                className="text-ink no-underline hover:underline"
                              >
                                {s2.title}
                              </a>
                            </span>
                            <span className="whitespace-nowrap text-xs text-soft">
                              {have} of {s2.records.length}
                            </span>
                          </li>
                        )
                      })}
                  </ul>
                </div>
              </>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {/* The final report (#187): the auditor's page, and the team's preview of it. */}
              <Link to={`/engagements/${c.id}/report`} className="ad-btn ad-btn-navy ad-btn-sm">
                {audit ? 'Open the final report' : "Preview the auditor's report"}
              </Link>
              <Button kind="primary" size="sm" onClick={downloadPackage} disabled={!!busy}>
                Download the audit package
              </Button>
              <span className="text-xs text-soft">
                One zip, laid out like the funder's own package: records by step, each month with
                its ledger and proof, a participant list, eligibility files for owners and auditors,
                a README and an index. Every download is logged.
              </span>
            </div>
            {packageParts && (
              <div className="grid gap-2">
                <p className="text-sm">
                  This package is too big for one zip, so it comes in {packageParts.length} parts.
                  Download each one; each opens on its own.
                </p>
                {packageParts.map((p) => (
                  <div key={p.n} className="flex flex-wrap items-center gap-3">
                    <span className="text-sm">
                      Part {p.n} of {packageParts.length}
                    </span>
                    <Button
                      size="sm"
                      onClick={() => downloadPackagePart(p.n, p.fileName)}
                      disabled={!!busy}
                    >
                      Download
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </StepRow>
      {s.key === 'submission' && (
        <OtherRecordsRow
          docs={others}
          canManage={c.canManage}
          busy={!!busy}
          onAdd={() => setAddingOther(true)}
          onOpen={(d) => openMenu(d, d.kind)}
        />
      )}
    </Fragment>
  ))
  const hand = (
    <HandCard
      lead={`Your next step: ${w.current.n} · ${w.current.title}`}
      more={{ label: 'What the auditor asks for', href: '#audit' }}
    >
      <p>{w.current.help}</p>
    </HandCard>
  )
  const thisMonth = (
    <ThisMonth
      c={c}
      onStart={c.canManage ? (period) => addMonth(period) : undefined}
      onUpload={c.canManage ? setUpload : undefined}
    />
  )

  return (
    <>
      <nav className="ad-crumbs" aria-label="Breadcrumb">
        <Link to="/workspaces">Workspace Manager</Link> /{' '}
        <Link to={`/workspaces/${c.workspaceId}`}>{c.workspaceName}</Link> / {c.name}
      </nav>

      <section className="ad-card mb-4">
        <div className="ad-card-body !pt-5">
          <div className="grid gap-6 md:grid-cols-[1fr_auto]">
            <div>
              <p className="ad-eyebrow flex flex-wrap items-center gap-2">
                <Chip tone="muted">{ENGAGEMENT_KIND_LABELS[c.kind]}</Chip>
                {c.workspaceName}
                {c.workspaceFeaturedDemo && <FullDemoChip />}
                {c.number && (
                  <>
                    {' '}
                    · <span className="ad-mono normal-case tracking-normal">{c.number}</span>
                  </>
                )}
              </p>
              <h1 className="ad-h1">{c.name}</h1>
              <p className="ad-sub">{facts.join(' · ')}</p>
              <CustomFieldPills fields={c.customFields} kind={c.kind} values={c.customValues} />
              {(c.ruleSets.length > 0 || terms.length > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  {c.ruleSets.map((id) => (
                    <Link
                      key={id}
                      to={`/rule-sets#${id}`}
                      title={ruleSetLabel(id)}
                      className="no-underline hover:opacity-80"
                    >
                      <Chip tone="info">{ruleSetShortLabel(id)}</Chip>
                    </Link>
                  ))}
                  {terms.length > 0 && (
                    <button
                      type="button"
                      className="ad-chip cursor-pointer normal-case tracking-normal hover:bg-[var(--surface-alt)]"
                      aria-expanded={termsOpen}
                      aria-controls="award-terms"
                      onClick={() => setTermsOpen(!termsOpen)}
                    >
                      {terms.length} award {terms.length === 1 ? 'term' : 'terms'}
                      <span aria-hidden="true">{termsOpen ? '▴' : '▾'}</span>
                    </button>
                  )}
                </div>
              )}
              {terms.length > 0 && (
                <ul
                  id="award-terms"
                  hidden={!termsOpen}
                  aria-label="Award terms"
                  className="mt-2 list-disc pl-5 text-sm text-soft"
                >
                  {terms.map((term, i) => (
                    <li key={i}>{term}</li>
                  ))}
                </ul>
              )}
              <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <Chip
                  tone={
                    c.status === 'lost'
                      ? 'muted'
                      : c.status === 'proposed'
                        ? 'warn'
                        : remaining < 0 && !audit
                          ? 'danger'
                          : 'ok'
                  }
                >
                  {c.status === 'lost' ? 'lost: not funded' : c.status}
                </Chip>
                {due && (
                  <span className="text-soft">
                    Next report: {periodLabel(due.period)}, due {shortDate(due.dueDate)}
                  </span>
                )}
                {c.canManage && (
                  <Button kind="ghost" size="sm" onClick={() => setEditing('all')}>
                    Edit details
                  </Button>
                )}
                {/* A proposal that was not funded (#89): marked lost by hand, and undone the same way. */}
                {c.canManage && (c.status === 'proposed' || c.status === 'lost') && (
                  <Button
                    kind="ghost"
                    size="sm"
                    disabled={!!busy}
                    onClick={() => {
                      const lost = c.status !== 'lost'
                      if (
                        lost &&
                        !confirm(
                          `Mark ${c.name} as lost (not funded)? Its records stay; no month can be started until you undo it.`
                        )
                      )
                        return
                      void run(
                        async () =>
                          setData(
                            await api.post<EngagementDetail>(`/engagements/${c.id}/lost`, { lost })
                          ),
                        lost ? 'Marked lost (not funded).' : 'No longer marked lost.'
                      )
                    }}
                  >
                    {c.status === 'lost' ? 'Undo lost' : 'Mark as lost (not funded)'}
                  </Button>
                )}
                {/* The final report at the top too (#214): what the auditor sees, a preview for the team. */}
                <Link to={`/engagements/${c.id}/report`} className="ad-btn ad-btn-navy ad-btn-sm">
                  Final report →
                </Link>
              </p>
              {/* The award's Accountant (#89): an owner names one; a bookkeeper sees who; an auditor sees neither. */}
              {!audit && (c.accountantOptions || c.accountant) && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-soft">
                  Accountant:
                  {c.accountantOptions ? (
                    <select
                      className="ad-input ad-select !w-auto min-w-[240px]"
                      aria-label="Accountant"
                      value={c.accountant?.id ?? ''}
                      disabled={!!busy}
                      onChange={(e) => {
                        const userId = e.target.value || null
                        void run(
                          async () =>
                            setData(
                              await api.patch<EngagementDetail>(`/engagements/${c.id}/accountant`, {
                                userId,
                              })
                            ),
                          'Accountant saved.'
                        )
                      }}
                    >
                      <option value="">Unassigned</option>
                      {c.accountantOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.email}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <b className="text-navy">{c.accountant?.email}</b>
                  )}
                </p>
              )}
            </div>
            <div className="ad-rule-v ad-figure md:min-w-[260px]">
              {c.awardAmount != null ? (
                <>
                  <p className="ad-eyebrow !mb-0 md:text-right">Award</p>
                  <p className="ad-tile-value md:text-right">{money(c.awardAmount)}</p>
                  <div className="ad-progress">
                    <i style={{ width: `${billedPct}%` }} />
                  </div>
                  <dl className="ad-figure-rows">
                    <dt>Billed</dt>
                    <dd>{money(c.cumulativeBilled)}</dd>
                    <dt>Remaining</dt>
                    {/* An auditor sees the figure, not a flag that it is over (#186). */}
                    <dd className={remaining < 0 && !audit ? 'text-danger' : ''}>
                      {money(remaining)}
                    </dd>
                  </dl>
                </>
              ) : (
                <>
                  <p className="ad-eyebrow !mb-0 md:text-right">Requested</p>
                  <p className="ad-tile-value md:text-right">
                    {c.requestedAmount != null ? money(c.requestedAmount) : '—'}
                  </p>
                  <dl className="ad-figure-rows">
                    <dt>Award</dt>
                    <dd>not received yet</dd>
                  </dl>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {notice && (
        <Notice tone={notice.tone} fade={notice.fade}>
          {notice.text}
        </Notice>
      )}

      {c.setupReview && c.canManage && (
        <SetupReview
          flags={c.setupReview}
          read={c.emailedRead}
          documents={c.documents}
          busy={!!busy}
          onUpload={setCopyOf}
          onReviewed={() =>
            run(
              async () =>
                setData(
                  await api.post<EngagementDetail>(`/engagements/${c.id}/reviewed`, {
                    // Only the flags on screen are cleared: one added since stays to be read.
                    seen: c.setupReview,
                  })
                ),
              'Marked the setup reviewed.'
            )
          }
        />
      )}
      {/* Reviewed: what the AI read stays, closed, as a record of where each value came from (#156). */}
      {!c.setupReview && c.emailedRead && (
        <section className="ad-card mb-4">
          <div className="ad-card-body !py-3">
            <EmailedRead values={c.emailedRead} documents={c.documents} />
          </div>
        </section>
      )}

      {!audit && (
        <section className="ad-card mb-4">
          <div className="ad-card-body flex flex-wrap items-center gap-x-6 gap-y-3 !py-4">
            <div>
              <p className="ad-eyebrow !mb-0">Your workflow</p>
              <p className="text-lg font-extrabold text-navy">
                {w.doneCount}{' '}
                <span className="text-sm font-semibold text-soft">of {w.total} steps complete</span>
              </p>
            </div>
            <div className="min-w-[200px] flex-1">
              <div className="ad-progress">
                <i style={{ width: `${(w.doneCount / w.total) * 100}%` }} />
              </div>
            </div>
            <Chip tone={readinessTone}>{w.readiness.pct}% audit ready</Chip>
            {w.nextUp && (
              <span className="text-sm">
                <span className="ad-eyebrow mr-2 inline">Next up</span>
                <Link to={w.nextUp.href} className="font-semibold">
                  {w.nextUp.label}
                </Link>
              </span>
            )}
          </div>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card
            eyebrow="From award to audit"
            title="Step by step"
            aside={<span>Keep each piece of the process in one place. Come back any time.</span>}
          >
            <ol className="ad-steps">{stepRows}</ol>
          </Card>
        </div>
        <div className="grid content-start gap-4 lg:sticky lg:top-4 lg:col-span-1 lg:self-start">
          {audit ? (
            <HandCard lead="What you see here.">
              <p>
                The engagement's own records, and each month the team has submitted to the funder
                with its expenses, payroll and proof. The audit package holds the same.
              </p>
            </HandCard>
          ) : (
            <>
              {hand}
              {thisMonth}
            </>
          )}
        </div>
      </div>

      <DangerZone
        engagementId={c.id}
        workspaceId={c.workspaceId}
        name={c.name}
        retention={c.retention}
        onDeleted={() => navigate('/overview')}
      />

      {menu && (
        <DocumentMenuModal
          doc={menu.doc}
          canManage={c.canManage}
          replaceWith={{
            workspaceId: c.workspaceId,
            engagementId: c.id,
            kind: menu.kind,
            period: menu.period,
          }}
          onClose={() => setMenu(null)}
          onChanged={({ added, removedId }) => {
            setMenu(null)
            changeDocuments(added, removedId)
          }}
        />
      )}
      {record && (
        <RecordModal
          title={record.title}
          kind={record.kind}
          workspaceId={c.workspaceId}
          engagementId={c.id}
          waivers={c.waivers}
          onClose={() => setRecord(null)}
          onDone={(change) => {
            setRecord(null)
            if ('engagement' in change) setData(change.engagement)
            // An upload here also ended any reason this kind was missing (clearsWaiver), as the server did.
            else
              setData((d) => {
                if (!d) return d
                const waivers = { ...d.waivers }
                delete waivers[change.added.kind]
                return { ...d, waivers, documents: [change.added, ...d.documents] }
              })
          }}
        />
      )}
      {upload && (
        <AttachModal
          title={upload.title}
          workspaceId={c.workspaceId}
          engagementId={c.id}
          period={upload.period}
          defaultKind={upload.kind}
          kinds={[upload.kind]}
          uploadOnly
          onClose={() => setUpload(null)}
          onPick={async (doc) => {
            setUpload(null)
            changeDocuments(doc)
          }}
        />
      )}
      {copyOf && (
        <AttachModal
          title={`Upload a copy of ${copyOf}`}
          workspaceId={c.workspaceId}
          engagementId={c.id}
          period={null}
          kinds={['award-letter', 'contract', 'proposal', 'budget-narrative', 'other']}
          uploadOnly
          onClose={() => setCopyOf(null)}
          onPick={async (doc) => {
            setCopyOf(null)
            changeDocuments(doc)
            setNotice({ tone: 'ok', text: `Uploaded ${doc.fileName}.`, fade: true })
          }}
        />
      )}
      {addingOther && (
        <AttachModal
          title="Add a document to this engagement"
          workspaceId={c.workspaceId}
          engagementId={c.id}
          period={null}
          defaultKind="other"
          kinds={OTHER_KINDS}
          uploadOnly
          onClose={() => setAddingOther(false)}
          onPick={async (doc) => {
            setAddingOther(false)
            changeDocuments(doc)
          }}
        />
      )}
      {addingParticipant && (
        <AddParticipantModal
          engagementId={c.id}
          tagTypes={c.tagTypes}
          onClose={() => setAddingParticipant(false)}
          onAdded={(p) => {
            setAddingParticipant(false)
            setData((d) => (d ? withParticipant(d, p) : d))
          }}
        />
      )}
      {importing && (
        <ImportTransactionsModal
          engagementId={c.id}
          onClose={() => setImporting(false)}
          onImported={(result) => setData(result.engagement)}
        />
      )}
      {managing && !budgetDialog && (
        <ManageBudgetModal
          engagement={c}
          onUpload={() => setBudgetDialog('upload')}
          onHistory={() => setBudgetDialog('history')}
          onDraft={() => setBudgetDialog('draft')}
          onModify={(draft) => setBudgetDialog({ modify: draft })}
          onClose={() => setManaging(false)}
        />
      )}
      {budgetDialog === 'draft' && (
        <BudgetDraft
          engagement={c}
          onClose={() => setBudgetDialog(null)}
          onSaved={(saved) => {
            setBudgetDialog(null)
            setManaging(false)
            setData(saved)
            const did = `Budget drafted from the document: ${saved.added} added, ${saved.changed} changed, ${saved.removed} removed.`
            const months = recheckNotice(saved)
            setNotice({
              tone: months ? 'danger' : 'ok',
              text: [did, months].filter(Boolean).join(' '),
            })
          }}
        />
      )}
      {budgetDialog === 'upload' && (
        <BudgetUploadModal
          engagement={c}
          onClose={() => setBudgetDialog(null)}
          onSaved={(saved) => {
            setBudgetDialog(null)
            setManaging(false)
            setData(saved)
            const did = `Budget uploaded: ${saved.added} added, ${saved.changed} changed, ${saved.removed} removed.`
            const months = recheckNotice(saved)
            setNotice({
              tone: months ? 'danger' : 'ok',
              text: [did, months].filter(Boolean).join(' '),
            })
          }}
        />
      )}
      {typeof budgetDialog === 'object' && budgetDialog && (
        <BudgetModificationModal
          engagement={c}
          draft={budgetDialog.modify}
          onClose={() => setBudgetDialog(null)}
          onDocument={(doc) => changeDocuments(doc)}
          onDraftSaved={() => {
            setBudgetDialog(null)
            setManaging(false)
            setNotice({ tone: 'ok', text: 'Draft saved: finish it from Manage Budget.' })
          }}
          onDiscarded={() => {
            setBudgetDialog(null)
            setManaging(false)
            setNotice({ tone: 'ok', text: 'Draft discarded.' })
          }}
          onSaved={(saved) => {
            setBudgetDialog(null)
            setManaging(false)
            setData(saved)
            const months = recheckNotice(saved)
            setNotice({
              tone: months ? 'danger' : 'ok',
              text: ['Budget modification saved: the current budget includes it.', months]
                .filter(Boolean)
                .join(' '),
            })
          }}
        />
      )}
      {budgetDialog === 'history' && (
        <BudgetHistoryModal engagement={c} onClose={() => setBudgetDialog(null)} />
      )}
      {editing && (
        <EditEngagementModal
          engagement={c}
          focus={editing === 'all' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null)
            setData(saved)
            setNotice({ tone: 'ok', text: 'Details saved.', fade: true })
          }}
        />
      )}
      {editingFunders && (
        <FundersModal
          engagement={c}
          onClose={() => setEditingFunders(false)}
          onSaved={(saved) => {
            setEditingFunders(false)
            setData(saved)
            setNotice({ tone: 'ok', text: 'Funders saved.', fade: true })
          }}
        />
      )}
      {participantsOpen && (
        <ParticipantsModal
          c={c}
          items={items}
          initialFileFor={participantsOpen.fileFor}
          onClose={() => setParticipantsOpen(null)}
          onAdd={() => setAddingParticipant(true)}
          onChanged={setData}
        />
      )}
      {monthsOpen && (
        <Modal
          title={w.steps.find((s) => s.key === monthsOpen)!.title}
          onClose={() => setMonthsOpen(null)}
          wide
        >
          <MonthsTable
            c={c}
            audit={audit}
            records={steps.find((s) => s.key === monthsOpen)!.records}
            kind={monthsOpen}
            onUpload={c.canManage ? setUpload : undefined}
            onOpen={(d, period) => openMenu(d, 'signed-report', period)}
            footer={
              monthsOpen === 'ledger' && canAddMonth ? (
                <Button size="sm" onClick={() => addMonth()} disabled={!!busy}>
                  + Start {periodLabel(next)}
                </Button>
              ) : null
            }
          />
        </Modal>
      )}
    </>
  )
}

/**
 * The engagement with a participant just added, as the server would load it: in the list by name, and in the counts
 * (complete when every required item is on file, as `EngagementsService.summary` counts it).
 */
function withParticipant(d: EngagementDetail, p: ParticipantDto): EngagementDetail {
  const have = new Set(p.documents.map((x) => x.purpose))
  const complete = d.eligibilityItems.filter((i) => i.required).every((i) => have.has(i.key))
  return {
    ...d,
    participants: [...d.participants, p].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    participantCount: d.participantCount + 1,
    participantsComplete: d.participantsComplete + (complete ? 1 : 0),
  }
}

/** Owners only: delete this engagement for good (the role comes from the workspace list; nothing for anyone else). */
function DangerZone({
  engagementId,
  workspaceId,
  name,
  retention,
  onDeleted,
}: {
  engagementId: string
  workspaceId: string
  name: string
  retention: EngagementRetention
  onDeleted: () => void
}) {
  const { data } = useLoad<WorkspaceDto[]>('/workspaces')
  const [open, setOpen] = useState(false)
  const owner = data?.find((w) => w.id === workspaceId)?.myRole === 'owner'
  // Reached from a retention reminder (#238): shown once the owner's role is known, so scroll to it then.
  useEffect(() => {
    if (owner && window.location.hash === '#danger-zone')
      document.getElementById('danger-zone')?.scrollIntoView({ behavior: 'smooth' })
  }, [owner])
  if (!owner) return null
  return (
    <div id="danger-zone" className="mt-8 scroll-mt-4">
      <Card eyebrow="Danger zone" title="Delete this engagement">
        {retention.ended && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Chip tone="warn" fill>
              🗂️ Retention period ended
            </Chip>
            <span>
              <b>{shortDate(retention.endsOn)}</b>, {retentionWords(retention.years)} after the
              award date. Export and delete it when you are ready.
            </span>
          </p>
        )}
        <p className="mb-3 text-sm text-soft">
          Deleting is permanent. You download a full export first, and every month, participant and
          document goes with it.
        </p>
        <Button kind="danger" onClick={() => setOpen(true)}>
          Delete this engagement…
        </Button>
      </Card>
      {open && (
        <DeleteModal
          target={{ kind: 'engagement', id: engagementId, name }}
          onClose={() => setOpen(false)}
          onDeleted={onDeleted}
        />
      )}
    </div>
  )
}

/** Between the signed reports and the audit package: anything that belongs to the engagement and to no step. */
function OtherRecordsRow({
  docs,
  canManage,
  busy,
  onAdd,
  onOpen,
}: {
  docs: DocumentDto[]
  canManage: boolean
  busy: boolean
  onAdd: () => void
  onOpen: (d: DocumentDto) => void
}) {
  return (
    <li id="other" className="ad-step ad-step-optional">
      <span className="ad-step-dot" aria-hidden="true">
        +
      </span>
      <div className="ad-step-body">
        <div className="ad-step-head">
          <span className="ad-step-n">Optional</span>
          <Chip tone="muted">{docs.length === 0 ? 'nothing yet' : `${docs.length} on file`}</Chip>
        </div>
        <h3 className="ad-step-title">Other records</h3>
        <p className="ad-step-blurb">
          A memorandum, a funder's notice, a note you want the auditor to see: anything that belongs
          to this engagement and to no single step. It goes in the audit package under Other
          records.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {docs.length > 0 && (
            <div className="ad-records !mt-0">
              {docs.map((d) => (
                <Chip key={d.id} tone="ok" title={`${d.fileName}: open, replace or remove`}>
                  <button type="button" onClick={() => onOpen(d)}>
                    ✓ {d.fileName}
                  </button>
                </Chip>
              ))}
            </div>
          )}
          {canManage && (
            <Button size="sm" onClick={onAdd} disabled={busy}>
              + Add a document
            </Button>
          )}
        </div>
      </div>
    </li>
  )
}

/** The rows a recurring step sums up: its records, with what blocks marked and where each gets fixed. */
function summaryRows(records: RecordItem[], go: (r: RecordItem) => void): SummaryRow[] {
  return records.map((r) => ({
    key: r.key,
    label: r.label,
    note: r.note,
    done: r.done,
    bad: !!r.note?.includes('blocking'),
    onClick: () => go(r),
  }))
}

function StepRow({
  step,
  audit,
  canManage,
  onRecord,
  onFact,
  onOpen,
  onUse,
  children,
}: {
  step: Step
  /** An auditor: no "you are here" or "to do", which are the team's progress (#186). */
  audit: boolean
  canManage: boolean
  onRecord: (kind: DocumentKind, title: string) => void
  onFact: (r: RecordItem) => void
  onOpen: (d: DocumentDto, kind: DocumentKind) => void
  onUse: () => void
  children?: React.ReactNode
}) {
  if (step.state === 'skipped')
    return (
      <li id={step.key} className="ad-step ad-step-skipped">
        <span className="ad-step-dot" aria-hidden="true">
          {step.n}
        </span>
        <div className="ad-step-body">
          <span className="ad-step-n">Step {step.n}</span>
          <b className="ad-step-title">{step.title}</b>
          <Chip tone="muted" title="Not kept for this engagement; the audit package says so">
            not used
          </Chip>
          {canManage && (
            <Button size="sm" kind="ghost" onClick={onUse}>
              Use this step
            </Button>
          )}
        </div>
      </li>
    )
  // These steps draw their own records below the blurb.
  const custom = step.key === 'ledger' || step.key === 'submission' || step.key === 'participants'
  const stateChip = audit ? null : step.state === 'done' ? (
    <Chip tone="ok">complete</Chip>
  ) : step.state === 'current' ? (
    <Chip tone="accent" fill>
      you are here
    </Chip>
  ) : step.state === 'later' ? (
    <Chip tone="muted">later</Chip>
  ) : (
    <Chip tone="warn">to do</Chip>
  )
  return (
    <li
      id={step.key}
      className={`ad-step ad-step-${audit && step.state !== 'done' ? 'later' : step.state}`}
    >
      <span className="ad-step-dot" aria-hidden="true">
        {step.state === 'done' ? '✓' : step.n}
      </span>
      <div className="ad-step-body">
        <div className="ad-step-head">
          <span className="ad-step-n">Step {step.n}</span>
          {stateChip}
        </div>
        <h3 className="ad-step-title">{step.title}</h3>
        <p className="ad-step-blurb">{step.blurb}</p>
        {!custom && (
          <div className="ad-records">
            {step.records.map((r) => (
              <RecordChip
                key={r.key}
                r={r}
                canManage={canManage}
                onRecord={onRecord}
                onFact={onFact}
                onOpen={onOpen}
              />
            ))}
          </div>
        )}
        {children}
      </div>
    </li>
  )
}

function RecordChip({
  r,
  canManage,
  onRecord,
  onFact,
  onOpen,
}: {
  r: RecordItem
  canManage: boolean
  onRecord: (kind: DocumentKind, title: string) => void
  onFact: (r: RecordItem) => void
  onOpen: (d: DocumentDto, kind: DocumentKind) => void
}) {
  if (r.waived)
    return (
      <Chip tone="muted" title={r.note}>
        {canManage && r.kind ? (
          <button type="button" onClick={() => onRecord(r.kind!, r.label)}>
            — {r.label}
          </button>
        ) : (
          <>— {r.label}</>
        )}
        {r.note && <span className="font-medium normal-case tracking-normal"> · {r.note}</span>}
      </Chip>
    )
  if (r.done)
    return (
      <Chip
        tone="ok"
        title={r.document ? `${r.document.fileName}: open, replace or remove` : undefined}
      >
        {r.document ? (
          <button type="button" onClick={() => onOpen(r.document!, r.kind ?? r.document!.kind)}>
            ✓ {r.label}
          </button>
        ) : (
          <>✓ {r.label}</>
        )}
        {r.note && <span className="font-medium normal-case tracking-normal"> · {r.note}</span>}
      </Chip>
    )
  if (r.kind && canManage)
    return (
      <button
        type="button"
        className="ad-chip ad-chip-missing"
        onClick={() => onRecord(r.kind!, r.label)}
      >
        + {r.label}
      </button>
    )
  if (r.field && canManage)
    return (
      <button type="button" className="ad-chip ad-chip-missing" onClick={() => onFact(r)}>
        + {r.label}
      </button>
    )
  // A record on this page: a plain anchor scrolls to its step; a Link would not.
  const hash = r.href?.includes('#') ? `#${r.href.split('#')[1]}` : null
  return (
    <Chip tone="warn">
      {hash ? <a href={hash}>{r.label}</a> : r.href ? <Link to={r.href}>{r.label}</Link> : r.label}
      {r.note && <span className="font-medium normal-case tracking-normal"> · {r.note}</span>}
    </Chip>
  )
}

/** The months of a recurring step: one row each, with where it stands and what to do. */
function MonthsTable({
  c,
  audit = false,
  records,
  kind,
  onUpload,
  onOpen,
  footer,
}: {
  c: EngagementDetail
  /** An auditor: every month listed is submitted, so none reads as still in progress (#186). */
  audit?: boolean
  records: RecordItem[]
  kind: 'ledger' | 'submission'
  onUpload?: (u: Upload) => void
  onOpen: (d: DocumentDto, period: string) => void
  footer: React.ReactNode
}) {
  const owed = new Set(records.map((r) => r.key.split(':')[1]))
  const ahead = c.reports.filter((r) => !owed.has(r.period))
  return (
    <div className="mt-2">
      {records.length === 0 && ahead.length === 0 && (
        <p className="text-sm text-soft">
          {c.periodStart
            ? 'No month has ended yet.'
            : 'Set the contract period (step 4) and the months appear here.'}
        </p>
      )}
      {(records.length > 0 || ahead.length > 0) && (
        <table className="ad-table">
          <tbody>
            {records.map((r) => {
              const period = r.key.split(':')[1]
              const report = c.reports.find((x) => x.period === period)
              return (
                <tr key={r.key}>
                  <td className="w-8">
                    <span className={`ad-check-dot ${r.done ? 'on' : 'bad'}`} aria-hidden="true">
                      {r.done ? '✓' : '!'}
                    </span>
                  </td>
                  <td className="font-semibold">
                    {report ? (
                      <Link
                        to={`/reports/${report.id}`}
                        className="text-navy no-underline hover:underline"
                      >
                        {r.label}
                      </Link>
                    ) : (
                      r.label
                    )}
                  </td>
                  <td>{report && <StatusChip status={report.status} />}</td>
                  <td className={r.done ? 'text-soft' : 'font-semibold text-danger'}>{r.note}</td>
                  <td className="ad-num">
                    {kind === 'submission' && report && !r.document && onUpload && (
                      <button
                        type="button"
                        className="ad-chip ad-chip-missing"
                        onClick={() =>
                          onUpload({
                            kind: 'signed-report',
                            period,
                            title: `Signed report for ${r.label}`,
                          })
                        }
                      >
                        + signed copy
                      </button>
                    )}
                    {kind === 'submission' && r.document && (
                      <Chip tone="ok" title={`${r.document.fileName}: open, replace or remove`}>
                        <button type="button" onClick={() => onOpen(r.document!, period)}>
                          ✓ signed copy
                        </button>
                      </Chip>
                    )}
                  </td>
                </tr>
              )
            })}
            {ahead.map((r) => (
              <tr key={r.id}>
                <td className="w-8">
                  <span className="ad-check-dot" aria-hidden="true" />
                </td>
                <td className="font-semibold">
                  <Link to={`/reports/${r.id}`} className="text-navy no-underline hover:underline">
                    {periodLabel(r.period)}
                  </Link>
                </td>
                <td>
                  <StatusChip status={r.status} />
                </td>
                <td className="text-soft">
                  {audit
                    ? `submitted ${shortDate(r.submittedAt)}`
                    : `in progress · due ${shortDate(r.dueDate)}`}
                </td>
                <td></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {footer && <div className="mt-3">{footer}</div>}
    </div>
  )
}

/** The month that needs you now, as a checklist. */
function ThisMonth({
  c,
  onStart,
  onUpload,
}: {
  c: EngagementDetail
  /** Starts the month the card names (not always the one after the latest: an earlier month may be missing). */
  onStart?: (period: string) => void
  onUpload?: (u: Upload) => void
}) {
  const today = new Date()
  const due = nextDue(c, today)
  if (!due) return null
  const r = due.report
  const signed = signedCopyOf(c.documents, due.period, r?.lastReopenedAt)
  const days = daysUntil(due.dueDate, today)
  const items: { label: string; done: boolean; bad?: boolean; note?: string }[] = [
    { label: 'Month started', done: !!r },
    {
      label: 'Expenses recorded',
      done: !!r && r.expenseCount > 0,
      note: r ? `${r.expenseCount} so far` : undefined,
    },
    {
      label: 'Proof complete, nothing blocking',
      done: !!r && r.expenseCount > 0 && r.openBlockers === 0,
      bad: !!r && r.openBlockers > 0,
      note: r && r.openBlockers > 0 ? `${r.openBlockers} blocking` : undefined,
    },
    { label: 'Month-end closing approved', done: !!r && r.status !== 'draft' },
    { label: 'Signed report on file', done: !!signed },
    { label: `Submitted to ${c.funder ?? 'the funder'}`, done: !!r && r.status === 'submitted' },
  ]
  const ready = items.filter((i) => i.done).length
  return (
    <Card
      title={`${periodLabel(due.period)} financials`}
      aside={
        <Chip tone={days < 0 ? 'danger' : days <= 7 ? 'warn' : 'muted'} fill={days < 0}>
          due {shortDate(due.dueDate)}
        </Chip>
      }
    >
      <div className="mb-1 flex justify-between text-sm">
        <span className="text-soft">Report checklist</span>
        <b>
          {ready} of {items.length} ready
        </b>
      </div>
      <div className="ad-progress mb-3">
        <i style={{ width: `${(ready / items.length) * 100}%` }} />
      </div>
      <ul className="ad-checklist">
        {items.map((i) => (
          <li key={i.label}>
            <span
              className={`ad-check-dot ${i.done ? 'on' : i.bad ? 'bad' : ''}`}
              aria-hidden="true"
            >
              {i.done ? '✓' : i.bad ? '!' : ''}
            </span>
            <span>
              {i.label}
              {i.note && <span className="ad-table-sub">{i.note}</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        {r ? (
          <Link to={`/reports/${r.id}`} className="ad-btn ad-btn-sm">
            Open {periodLabel(due.period)}
          </Link>
        ) : onStart ? (
          <Button kind="primary" size="sm" onClick={() => onStart(due.period)}>
            Start {periodLabel(due.period)}
          </Button>
        ) : null}
        {r && !signed && onUpload && (
          <Button
            size="sm"
            onClick={() =>
              onUpload({
                kind: 'signed-report',
                period: due.period,
                title: `Signed report for ${periodLabel(due.period)}`,
              })
            }
          >
            Attach signed copy
          </Button>
        )}
      </div>
      <p className="mt-3 text-xs text-soft">
        Reports are due on the {c.reportDueDay}th unless another date was agreed by email.
      </p>
    </Card>
  )
}
