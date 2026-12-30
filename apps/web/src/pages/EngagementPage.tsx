import { useEffect, useState, type ReactNode } from 'react'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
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
  type EngagementRetention,
  type WorkspaceDetail,
  retentionWords,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { awardDatesWords } from '@/components/AwardWindowNote'
import { money, periodLabel, shortDate } from '@/lib/format'
import { nextDue, workflow, type RecordItem, type Step, type StepKey } from '@/lib/workflow'
import { Button, Card, Chip, Empty, ErrorNote, FullDemoChip, Notice } from '@/components/ui'
import { ActionRow, DangerZone } from '@/components/DangerZone'
import { DeleteModal } from '@/components/DeleteModal'
import { AttachModal } from '@/components/AttachModal'
import { AddParticipantModal } from '@/components/AddParticipantModal'
import { BudgetHistoryModal } from '@/components/BudgetHistoryModal'
import { BudgetModificationModal } from '@/components/BudgetModificationModal'
import { BudgetSummary, ManageBudgetModal } from '@/components/BudgetSummary'
import { BudgetUploadModal } from '@/components/BudgetUploadModal'
import { BudgetDraft } from '@/components/BudgetDraft'
import { recheckNotice } from '@/lib/budget-recheck'
import { DocumentMenuModal } from '@/components/DocumentMenuModal'
import { EditEngagementModal } from '@/components/EditEngagementModal'
import { EngagementRuleSetsModal } from '@/components/EngagementRuleSetsModal'
import { FundersModal } from '@/components/FundersModal'
import { Participants } from '@/components/Participants'
import { Placeholder } from '@/components/Placeholder'
import { EmailInBox, ReceiptsInbox } from '@/components/ReceiptsInbox'
import { EmailedRead, SetupReview } from '@/components/SetupReview'
import { RecordModal } from '@/components/RecordModal'
import { FundersSummary } from '@/components/Funders'
import { CustomFieldPills } from '@/components/CustomFields'
import { useMemberships } from '@/auth/memberships'
import { roleIn } from '@/lib/auditor'
import { useChangedOver } from '@/hooks/useChanged'
import { useEngagementsOf, useNav } from '@/nav/NavData'
import { currentMonth, monthPath } from '@/nav/places'
import { EngagementFiles } from '@/pages/EngagementFiles'
import { AwardForecast } from '@/pages/forecast/AwardForecast'
import { SpendPlanPage } from '@/pages/forecast/SpendPlanPage'
import { MonthToStart } from '@/pages/report-layouts/MonthFrame'
import { awardTermsSummary, ruleSetLabel, ruleSetShortLabel } from '@/components/RuleSetsField'
import './engagement-page.css'

type Tab = 'ready' | 'files' | 'budget' | 'participants'
const TAB_TITLES: Record<Tab, string> = {
  ready: 'Audit readiness',
  files: 'Files',
  budget: 'Budget',
  participants: 'Participants',
}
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

/**
 * One engagement, on the tabs the header shows in the order of its steps: Audit readiness (all eight steps, each
 * leading to where it is kept), Files, Budget and Participants. Loaded once for all four.
 */
export function EngagementPage() {
  const { id, tab: at } = useParams()
  const tab: Tab = at && at in TAB_TITLES ? (at as Tab) : 'ready'
  const { hash } = useLocation()
  const [query] = useSearchParams()
  const navigate = useNavigate()
  const api = useApi()
  // Opening the page is the one read the access log records. After an action here, the page shows what that action
  // returned (setData) and does not fetch the engagement again.
  const { data: c, error, setData } = useLoad<EngagementDetail>(id ? `/engagements/${id}` : null)
  // Workspace Settings opens over the page, and a tag or a custom field changed there is offered here.
  const again = () =>
    void api
      .get<EngagementDetail>(`/engagements/${id}?again=1`)
      .then(setData)
      .catch(() => undefined)
  useChangedOver(query.has('settings'), again)
  const memberships = useMemberships()
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{
    tone: 'ok' | 'danger'
    text: string
    fade?: boolean
  } | null>(null)
  const [record, setRecord] = useState<{ kind: DocumentKind; title: string } | null>(null)
  const [editing, setEditing] = useState<Focus | 'all' | null>(null)
  const [editingRuleSets, setEditingRuleSets] = useState(false)
  const [editingFunders, setEditingFunders] = useState(false)
  const [addingOther, setAddingOther] = useState(false)
  // "Upload a copy" of a file an email could not read or save (#156): its name, for the dialog's title.
  const [copyOf, setCopyOf] = useState<string | null>(null)
  // Set when the audit package is too big for one zip: the parts to download one by one.
  const [packageParts, setPackageParts] = useState<AuditPackagePartsDto['parts'] | null>(null)
  const [addingParticipant, setAddingParticipant] = useState(false)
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
  // A message is about the tab it was made on.
  useEffect(() => setNotice(null), [tab])
  // A link to one step's files, the audit package or the delete card, once the page is there.
  const loaded = !!c
  useEffect(() => {
    if (loaded && hash.length > 1) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [loaded, hash, tab])

  if (error) return <ErrorNote message={error} />
  if (!c) return <Placeholder cards={2} />

  // An auditor's one page is the final report (#214): these addresses open it.
  const role = roleIn(memberships, c.workspaceId)
  if (role === 'auditor') return <Navigate to={`/engagements/${c.id}/report`} replace />
  const w = workflow(c, c.participants, new Date(), c.eligibilityItems)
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
  const editFor = (key: StepKey): Focus =>
    key === 'proposal' ? 'proposal' : key === 'award-letter' ? 'award-letter' : 'contract'
  const others = c.documents.filter(
    (d) => !d.period && !STEP_KINDS.includes(d.kind) && d.sensitivity !== 'personal'
  )

  const download = (
    <div id="audit" className="scroll-mt-28">
      <ActionRow
        title="Download everything"
        action={
          <Button kind="navy" size="sm" onClick={downloadPackage} disabled={!!busy}>
            Download
          </Button>
        }
      >
        The audit package so far: every record, month and proof, in one zip. Every download is
        logged.
      </ActionRow>
      {packageParts && (
        <div className="mb-3 grid gap-2">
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
  )
  const ready = (
    <>
      <Details
        c={c}
        onEdit={() => setEditing('all')}
        onEditRuleSets={() => setEditingRuleSets(true)}
        busy={!!busy}
        onLost={(lost) =>
          void run(
            async () =>
              setData(await api.post<EngagementDetail>(`/engagements/${c.id}/lost`, { lost })),
            lost ? 'Marked lost (not funded).' : 'No longer marked lost.'
          )
        }
      />
      <section className="ad-card mt-4">
        <header className="ad-card-head">
          <h2 className="ad-card-title">The path to Audit readiness</h2>
          <span className="eg-at">
            <b>Step {w.current.n} of 8</b> · {w.readiness.have} of {w.readiness.need} records on
            file
          </span>
        </header>
        <ol className="eg-steps">
          {w.steps.map((s) => (
            <ReadyRow
              key={s.key}
              c={c}
              step={s}
              onUse={() => keep(s.key as EngagementTrack)}
              canManage={c.canManage}
            />
          ))}
        </ol>
      </section>
      {role === 'owner' ? (
        <DangerZone>
          {download}
          <DeleteRow
            engagementId={c.id}
            name={c.name}
            retention={c.retention}
            onDeleted={() => navigate(`/workspaces/${c.workspaceId}`)}
          />
        </DangerZone>
      ) : (
        <section className="ad-card mt-4 px-6 py-1">{download}</section>
      )}
    </>
  )

  const files = (
    <FilesTab
      c={c}
      onFiled={again}
      role={role}
      onAdd={(what, title) =>
        what === 'other' ? setAddingOther(true) : setRecord({ kind: what, title })
      }
      onChange={(d) => setMenu({ doc: d, kind: d.kind, period: null })}
    >
      <Card title="Award files">
        <ol className="ad-steps eg-award">
          {w.steps.slice(0, 4).map((s) => (
            <StepRow
              key={s.key}
              step={s}
              canManage={c.canManage}
              onRecord={(kind, title) => setRecord({ kind, title })}
              onFact={(r) =>
                // The budget is entered line by line on its own tab, not in the details.
                r.key !== 'contract:budget' ? setEditing(editFor(s.key)) : setManaging(true)
              }
              onOpen={(d, kind) => setMenu({ doc: d, kind, period: null })}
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
                    <button type="button" className="ad-linkbtn" onClick={() => keep('contract')}>
                      Keep it
                    </button>
                  )}
                </p>
              )}
            </StepRow>
          ))}
          <OtherRecordsRow
            docs={others}
            canManage={c.canManage}
            busy={!!busy}
            onAdd={() => setAddingOther(true)}
            onOpen={(d) => setMenu({ doc: d, kind: d.kind, period: null })}
          />
        </ol>
      </Card>
    </FilesTab>
  )

  const budget = (
    <>
      <section className="ad-card mb-4">
        <div className="ad-card-body !pt-4">
          <BudgetSummary lines={c.budgetLines} onManage={() => setManaging(true)} />
        </div>
      </section>
      {c.budgetLines.length > 0 && (
        <AwardForecast
          key={`${c.id}:${query.get('month') ?? ''}`}
          id={c.id}
          month={query.get('month')}
        />
      )}
    </>
  )

  // A budget line's spend plan (#233): its own page over the Budget tab.
  const planLine = tab === 'budget' ? query.get('plan') : null
  if (planLine) return <SpendPlanPage engagementId={c.id} lineId={planLine} />

  return (
    <>
      <div className="ad-head">
        <div className="min-w-0">
          <h1 className="ad-h1">{TAB_TITLES[tab]}</h1>
          <p className="ad-sub">
            {c.name} · {ENGAGEMENT_KIND_LABELS[c.kind]}
            {c.number && ` · ${c.number}`} {c.workspaceFeaturedDemo && <FullDemoChip />}
          </p>
        </div>
      </div>

      {notice && (
        <Notice tone={notice.tone} fade={notice.fade}>
          {notice.text}
        </Notice>
      )}

      {tab === 'ready' && (
        <>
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
        </>
      )}

      {tab === 'ready' && ready}
      {tab === 'files' && files}
      {tab === 'budget' && budget}
      {tab === 'participants' && (
        <Participants
          key={query.get('file') ?? ''}
          c={c}
          items={c.eligibilityItems}
          initialFileFor={query.get('file') ?? undefined}
          onAdd={() => setAddingParticipant(true)}
          onChanged={setData}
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
      {editingRuleSets && (
        <EngagementRuleSetsModal
          engagement={c}
          onClose={() => setEditingRuleSets(false)}
          onSaved={(saved) => {
            setEditingRuleSets(false)
            setData(saved)
            setNotice({
              tone: 'ok',
              text: 'Rule sets saved. Its months were checked again.',
              fade: true,
            })
          }}
        />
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
    </>
  )
}

/**
 * An engagement's Monthly Monitoring: the month that is open, or the one its address names. A started month has its own
 * page; one nobody started shows when its report is due, and Start.
 */
export function EngagementMonthsPage() {
  const { id } = useParams()
  const [query] = useSearchParams()
  const { engagements, error } = useNav()
  const memberships = useMemberships()
  if (error) return <ErrorNote message={error} />
  if (!engagements) return <Placeholder cards={2} />
  const c = engagements.find((e) => e.id === id)
  if (!c) return <Empty>Not found.</Empty>
  if (roleIn(memberships, c.workspaceId) === 'auditor')
    return <Navigate to={`/engagements/${c.id}/report`} replace />
  const named = query.get('period')
  const period = named && /^\d{4}-(0[1-9]|1[0-2])$/.test(named) ? named : currentMonth(c)
  if (!period || c.status === 'lost')
    return (
      <Empty>
        {c.status === 'lost' ? (
          'This proposal was not funded, so it has no months.'
        ) : (
          <>
            Set the contract period and the months appear here.{' '}
            <Link to={`/engagements/${c.id}/files#contract`}>Open the contract</Link>
          </>
        )}
      </Empty>
    )
  if (c.reports.some((r) => r.period === period))
    return <Navigate to={monthPath(c, period)} replace />
  return <MonthToStart key={period} c={c} period={period} />
}

/** Where each step is kept, as the tab's own name says it. */
const LEADS: Record<StepKey, { to: string; words: string }> = {
  proposal: { to: '/files#proposal', words: 'Files' },
  'award-letter': { to: '/files#award-letter', words: 'Files' },
  'budget-narrative': { to: '/files#budget-narrative', words: 'Files' },
  contract: { to: '/files#contract', words: 'Files' },
  participants: { to: '/participants', words: 'Participants' },
  ledger: { to: '/months', words: 'Monthly Monitoring' },
  submission: { to: '/months', words: 'Monthly Monitoring' },
  audit: { to: '/report', words: 'Final report' },
}

/** One step on Audit readiness: what it is, how it stands in a few words, and the tab it is kept on. */
function ReadyRow({
  c,
  step: s,
  canManage,
  onUse,
}: {
  c: EngagementDetail
  step: Step
  canManage: boolean
  onUse: () => void
}) {
  const mark = (
    <span className="eg-mark" aria-hidden="true">
      {s.state === 'skipped' ? '–' : s.state === 'done' ? '✓' : s.n}
    </span>
  )
  if (s.state === 'skipped')
    return (
      <li className="is-off">
        <div className="eg-step">
          {mark}
          <span className="eg-what">
            <b>{s.title}</b>
            <span className="eg-note">Not kept for this engagement</span>
          </span>
          <span className="eg-state">Not used</span>
          <span className="eg-to">
            {canManage && (
              <button type="button" className="ad-linkbtn" onClick={onUse}>
                Use this step
              </button>
            )}
          </span>
        </div>
      </li>
    )
  const waived = s.records.find((r) => r.waived)
  const left = s.records.filter((r) => !r.done)
  const have = s.records.length - left.length
  const unit = {
    participants: 'files complete',
    ledger: 'months complete',
    submission: 'submitted',
  }
  const words =
    s.key === 'audit'
      ? s.state === 'later'
        ? 'When the program ends'
        : s.state === 'done'
          ? 'Complete'
          : 'Ready to download'
      : s.state === 'later'
        ? 'Not started yet'
        : s.key in unit && s.records.length
          ? `${have} of ${s.records.length} ${unit[s.key as keyof typeof unit]}`
          : left[0]
            ? `Missing: ${left.map((r) => r.label.toLowerCase()).join(', ')}`
            : waived
              ? 'Never issued by the funder'
              : 'On file'
  // The approved budget is on its own tab: with the contract filed, that is where step 4 leads.
  const lead =
    s.key === 'contract' && !left.some((r) => r.key !== 'contract:budget')
      ? { to: '/budget', words: 'Budget' }
      : LEADS[s.key]
  return (
    <li className={`is-${s.state}`}>
      <Link to={`/engagements/${c.id}${lead.to}`} className="eg-step">
        {mark}
        <span className="eg-what">
          <b>{s.title}</b>
          {waived?.note && <span className="eg-note">{waived.note}</span>}
          {s.state === 'current' && !waived && <small>{s.blurb}</small>}
        </span>
        <span className={`eg-state ${left.length && s.state === 'current' ? 'is-left' : ''}`}>
          {words}
        </span>
        <span className="eg-to">{lead.words} →</span>
      </Link>
    </li>
  )
}

/** One fact about the engagement: what it is, its value, and a second line under it. */
function Fact({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={children ? '' : 'is-empty'}>
        {children || 'Not set'}
        {note && <small>{note}</small>}
      </dd>
    </div>
  )
}

/** The engagement itself, at the top of its page: who funds it, its dates and money, its next report; the rest opens. */
function Details({
  c,
  onEdit,
  onEditRuleSets,
  busy,
  onLost,
}: {
  c: EngagementDetail
  onEdit: () => void
  onEditRuleSets: () => void
  busy: boolean
  onLost: (lost: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  // What is charged to its budget lines, as its Budget tab and the Engagements list count it.
  const spent = c.budgetLines.length
    ? Math.round(c.budgetLines.reduce((t, l) => t + l.spent * 100, 0)) / 100
    : c.cumulativeBilled
  const left = (c.awardAmount ?? 0) - spent
  const spentPct = c.awardAmount ? Math.min(100, (spent / c.awardAmount) * 100) : 0
  const [dates, ...dateNotes] = (awardDatesWords(c) ?? '').split(' · ')
  const due = nextDue(c)
  const terms = awardTermsSummary(c.awardTerms)
  const date = (d: string | null) => d && shortDate(d)
  return (
    <section className="ad-card">
      <header className="ad-card-head">
        <h2 className="ad-card-title flex flex-wrap items-center gap-3">
          Engagement details
          <Chip tone={c.status === 'lost' ? 'muted' : c.status === 'proposed' ? 'warn' : 'ok'}>
            {c.status === 'lost' ? 'lost: not funded' : c.status}
          </Chip>
        </h2>
        <span className="flex flex-wrap items-center gap-4">
          {/* A proposal that was not funded (#89): marked lost by hand, and undone the same way. */}
          {c.canManage && (c.status === 'proposed' || c.status === 'lost') && (
            <button
              type="button"
              className="ad-linkbtn"
              disabled={busy}
              onClick={() => {
                const lost = c.status !== 'lost'
                if (
                  !lost ||
                  confirm(
                    `Mark ${c.name} as lost (not funded)? Its records stay; no month can be started until you undo it.`
                  )
                )
                  onLost(lost)
              }}
            >
              {c.status === 'lost' ? 'Undo lost' : 'Mark as lost (not funded)'}
            </button>
          )}
          {c.canManage && (
            <button type="button" className="ad-linkbtn" onClick={onEdit}>
              Edit details
            </button>
          )}
        </span>
      </header>
      <div className="ad-card-body">
        <div className="eg-details">
          <dl className="eg-facts">
            <Fact label="Funder" note={c.funderContact}>
              {c.funder}
            </Fact>
            <Fact label="Contract number">{c.number}</Fact>
            <Fact label="Dates" note={dateNotes.join(' · ')}>
              {dates}
            </Fact>
            <Fact label="Source of funds">
              {c.tags.map((t) => tagValueLabel(c.tagTypes, t)).join(', ')}
            </Fact>
            <Fact label="Next report" note={due && `due ${shortDate(due.dueDate)}`}>
              {due ? periodLabel(due.period) : 'None due'}
            </Fact>
            <Fact label="Submitted to">{c.reportTo}</Fact>
            <Fact label="Prepared by">{c.preparerName}</Fact>
            <Fact label="Authorized by">{c.authorizerName}</Fact>
          </dl>
          <div className="eg-money">
            {c.awardAmount != null ? (
              <>
                <span>Award</span>
                <b>{money(c.awardAmount)}</b>
                <div className="ad-progress">
                  <i
                    style={{
                      width: `${spentPct}%`,
                      ...(left < 0 && { background: 'var(--danger)' }),
                    }}
                  />
                </div>
                <dl className="ad-figure-rows">
                  <dt>Spent</dt>
                  <dd>{money(spent)}</dd>
                  <dt>{left < 0 ? 'Over' : 'Left'}</dt>
                  <dd style={left < 0 ? { color: 'var(--danger)' } : undefined}>
                    {money(Math.abs(left))}
                  </dd>
                </dl>
              </>
            ) : (
              <>
                <span>Requested</span>
                <b>{c.requestedAmount != null ? money(c.requestedAmount) : '—'}</b>
                <dl className="ad-figure-rows">
                  <dt>Award</dt>
                  <dd>not received yet</dd>
                </dl>
              </>
            )}
          </div>
        </div>
        <CustomFieldPills fields={c.customFields} kind={c.kind} values={c.customValues} />
        {/* Which rule sets apply, and its own dialog to change them (owner's feedback on #245). */}
        {(c.ruleSets.length > 0 || c.canManage) && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 text-sm font-semibold text-navy">Rule sets</span>
            {c.ruleSets.length === 0 && <span className="text-soft">None</span>}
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
            <span className="ml-1 text-soft">
              {c.ownRuleSets ? "Its own, not the workspace's defaults" : "The workspace's defaults"}
            </span>
            {c.canManage && (
              <>
                <span aria-hidden="true" className="text-soft">
                  ·
                </span>
                <button type="button" className="ad-linkbtn text-xs" onClick={onEditRuleSets}>
                  Edit rule sets
                </button>
              </>
            )}
          </div>
        )}
        <div className="eg-more">
          <button
            type="button"
            className="ad-linkbtn"
            aria-expanded={open}
            aria-controls="all-details"
            onClick={() => setOpen(!open)}
          >
            {open ? 'Show fewer details' : 'Show all details'}{' '}
            <span aria-hidden="true">{open ? '▴' : '▾'}</span>
          </button>
          <div id="all-details" hidden={!open}>
            <dl className="eg-facts">
              <Fact label="Proposal name">{c.solicitation}</Fact>
              <Fact label="Amount requested">
                {c.requestedAmount != null && money(c.requestedAmount)}
              </Fact>
              <Fact label="Proposal submitted on">{date(c.proposalSubmittedOn)}</Fact>
              <Fact label="Award letter dated">{date(c.awardedOn)}</Fact>
              <Fact label="Monthly report due on day">{c.reportDueDay}</Fact>
              <Fact label="How it is submitted">{c.submissionMethod}</Fact>
              <Fact label="Preparer organization">{c.preparerOrganization}</Fact>
              <Fact label="Authorizer organization">{c.authorizerOrganization}</Fact>
              <Fact label="Indirect cost terms">{c.indirectTerms}</Fact>
              <Fact label="Engagement code" note={c.code && 'for emailing documents in'}>
                {c.code}
              </Fact>
            </dl>
            {terms.length > 0 && (
              <>
                <p className="mt-4 text-sm font-semibold text-navy">The award&apos;s own terms</p>
                <ul className="list-disc pl-5 text-sm text-soft">
                  {terms.map((term, i) => (
                    <li key={i}>{term}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

/** How to email documents in, and the emailed ones that name this engagement. */
function FilesTab({
  c,
  role,
  onAdd,
  onChange,
  onFiled,
  children,
}: Omit<Parameters<typeof EngagementFiles>[0], 'w'> & {
  /** An emailed document was filed here: the engagement's files are read again. */
  onFiled: () => void
  children: ReactNode
}) {
  const { data: w, error: failed } = useLoad<WorkspaceDetail>(`/workspaces/${c.workspaceId}`)
  const { error: listFailed } = useNav()
  const engagements = useEngagementsOf(c.workspaceId)
  const { hash } = useLocation()
  const ready = !!w && !!engagements
  // The award's own files still show when what goes around them can't be read.
  const error = failed ?? (engagements ? null : listFailed)
  // A link to one step's files, once the cards above it are there.
  useEffect(() => {
    if (ready && hash.length > 1) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [ready, hash])
  if (error)
    return (
      <>
        <ErrorNote message={error} />
        {children}
      </>
    )
  if (!w || !engagements) return <Placeholder cards={2} />
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <ReceiptsInbox
        workspaceId={c.workspaceId}
        address={w.receiptsEmail}
        engagements={engagements}
        engagementId={c.id}
        onChange={onFiled}
      />
      <EngagementFiles c={c} w={w} role={role} onAdd={onAdd} onChange={onChange} />
      {children}
      <EmailInBox address={w.receiptsEmail} steps />
    </div>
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

/** Owners only: delete this engagement for good. */
function DeleteRow({
  engagementId,
  name,
  retention,
  onDeleted,
}: {
  engagementId: string
  name: string
  retention: EngagementRetention
  onDeleted: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <ActionRow
        title="Delete this engagement"
        action={
          <Button kind="danger" size="sm" onClick={() => setOpen(true)}>
            Delete this engagement…
          </Button>
        }
      >
        Permanent. You download a full export first, then every month, participant and document goes
        with it.
        {retention.ended && (
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <Chip tone="warn" fill>
              🗂️ Retention period ended
            </Chip>
            <span>
              <b>{shortDate(retention.endsOn)}</b>, {retentionWords(retention.years)} after the
              award date. Export and delete it when you are ready.
            </span>
          </span>
        )}
      </ActionRow>
      {open && (
        <DeleteModal
          target={{ kind: 'engagement', id: engagementId, name }}
          onClose={() => setOpen(false)}
          onDeleted={onDeleted}
        />
      )}
    </>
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

/** One of steps 1 to 4 on the Files tab: its records, each filed or filled in from its chip. */
function StepRow({
  step,
  canManage,
  onRecord,
  onFact,
  onOpen,
  onUse,
  children,
}: {
  step: Step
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
  const stateChip =
    step.state === 'done' ? (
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
    <li id={step.key} className={`ad-step ad-step-${step.state}`}>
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
  return (
    <Chip tone="warn">
      {r.href ? <Link to={r.href}>{r.label}</Link> : r.label}
      {r.note && <span className="font-medium normal-case tracking-normal"> · {r.note}</span>}
    </Chip>
  )
}
