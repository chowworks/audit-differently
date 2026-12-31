import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { AllMonths } from '@/nav/Header'
import { WorkspaceBurnRate } from '@/pages/forecast/WorkspaceBurnRate'
import {
  MAX_WORKSPACE_PAYROLL_FILES,
  PAYROLL_SLOT_KIND,
  REPORT_LINE_LABELS,
  REPORT_STATUS_LABELS,
  type PayLineDto,
  type PayLineKind,
  type PayrollCandidate,
  type PayrollMatchProgress,
  type EngagementPayrollCardDto,
  type PayrollReconciliationDto,
  type PayrollSlot,
  type ReportLine,
  type StaffListDto,
  type StubPayDto,
  type TagType,
  type StatementMark,
  type WorkspaceDetail,
  type WorkspacePayrollFileDto,
  type WorkspacePayrollFilesDto,
  type WorkspacePayrollItemDto,
  type WorkspacePayrollMonthDto,
  type WorkspacePayrollPeriodDto,
  type WorkspacePayrollRunDto,
  type WorkspaceExpensesDto,
  type BooksReceiptDto,
  type ProgramNamesDto,
  type ReportDetail,
  type FileManagementChangeDto,
  engagementsWithoutProgram,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { useFunds } from '@/hooks/useFunds'
import { WorkspaceRetention } from '@/components/Retention'
import { useChangedOver } from '@/hooks/useChanged'
import { ApiError } from '@/services/api'
import {
  StaffReview,
  OnNoList,
  type ReviewRow,
  type ReviewSlot,
} from '@/components/payroll-match/StaffReview'
import { money, periodLabel, shortDate } from '@/lib/format'
import { HandCard } from '@/components/HandCard'
import { AddParticipantModal } from '@/components/AddParticipantModal'
import { AddStaffFoundModal } from '@/pages/WorkspacePayrollAddStaff'
import {
  HoursModal,
  allocationSlot,
  hoursRows,
  type HoursPerson,
} from '@/pages/WorkspacePayrollHours'
import {
  AiReadBox,
  AiReadingNote,
  useAiAfterUpload,
  usePayrollAi,
} from '@/components/payroll-match/AiReadBox'
import { OwnersOnly } from '@/pages/OwnersOnly'
import { ApproveClosings } from '@/pages/ApproveClosings'
import { useWatch } from '@/pages/OwnerHome'
import { useMonthModal } from '@/pages/MonthModal'
import { EmailInBox, ReceiptsInbox } from '@/components/ReceiptsInbox'
import { Placeholder } from '@/components/Placeholder'
import { useMonths } from '@/hooks/useMonths'
import { useEngagementsOf, useNav } from '@/nav/NavData'
import { closingMonth, dueOf, inMonth } from '@/nav/places'
import { useRowEditing, type RowEditing } from '@/pages/report-layouts/row-editing'
import { WorkspaceExpenses } from '@/pages/WorkspaceExpenses'
import { MonthSummary } from '@/pages/MonthSummary'
import { payrollSummary } from '@/pages/month-summary'
import { unmatchedPayments, WorkspaceUnmatchedPayments } from '@/pages/WorkspaceUnmatchedPayments'
import { expenseActions, expenseSummary } from '@/pages/workspace-expenses'
import {
  MAPPING_MAX_BYTES,
  RECEIPT_MAX_BYTES,
  UploadPanel,
  mb,
  oversizeExpenseFiles,
} from '@/components/PayrollProof'
import { ACCOUNT_MAPPING_FOLDER, RECEIPTS_FOLDER, ZIP_FOLDERS } from '@/lib/zip-files'
import {
  AllMonthsTracking,
  BudgetTracking,
  ExpensesGrid,
  PayrollActions,
  PayrollGrid,
  ReconcileTiles,
  colorsOf,
  useCards,
  type Grid,
  type GridOnly,
  type GridShow,
} from '@/pages/WorkspacePayrollSummary'
import {
  expenseRows,
  payrollRows,
  toneCounts,
  type ExpenseRow,
  type PayRow,
  type Tone,
} from '@/pages/workspace-reconcile'
import {
  PayrollFilesCard,
  type FileChanges,
  type MonthReceipts,
  type PayrollUpload,
} from '@/pages/WorkspacePayrollFiles'
import { WorkspaceEngagementFiles } from '@/pages/EngagementFiles'
import { PlanWords } from '@/pages/WorkspacePayrollReview'
import {
  LineCapNotes,
  MatchFooter,
  ProofFoot,
  ProvedCount,
  CancelButton,
  failedWords,
} from '@/components/payroll-match/MatchParts'
import { SLOT_LABEL } from '@/components/payroll-match/why'
import {
  isStaffLine,
  missingAfterSave,
  paidWords,
  proofList,
  provedRows,
  slotSource,
  staffMissingWhy,
} from '@/pages/workspace-payroll-plan'
import {
  autoPick,
  distinctFileCount,
  keyOf,
  lacksLine,
  ownLinks,
  slotKey,
  slotsOf,
  type Picks,
} from '@/pages/workspace-payroll'
import '@/components/match-pairs.css'
import '@/pages/report-layouts/month-view.css'
import {
  Analyzing,
  DESIGN_STEPS,
  type DesignStep,
  SaveCapture,
  type CaptureRow,
  StepHead,
  StepRail,
  railSteps,
} from '@/components/payroll-match/StepperDesign'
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

import { DocumentViewer } from '@/components/DocumentViewer'

/** The proof each person-pay is, on an item: a register its register, a pay stub a participant's pay, a bank line a staff line's. */
const PAY_SLOT: Record<PayLineKind, PayrollSlot> = {
  'payroll-register': 'register',
  paystub: 'stub',
  'bank-statement': 'bank',
}
/** The item's second line: a staff line's report line in words, a participant's id. */
const subOf = (i: WorkspacePayrollItemDto) =>
  i.kind === 'staff' ? (REPORT_LINE_LABELS[i.sub as ReportLine] ?? i.sub) : i.sub
const many = (n: number, one: string, more = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`
/** Files go up to the run 20 at a time, the server's limit for one request. */
const BATCH = 20
/** Receipts sent at once (the server's limit for one request). */
const RECEIPTS_AT_ONCE = 20
/** The progress poll gives up after this long with no file read. */
const STALL_MS = 10 * 60_000
const STALLED = 'No file was read in 10 minutes.'
const GONE = 'This upload is no longer here: it was discarded, or left for over a day.'
const isWaiting = (r: WorkspacePayrollRunDto) =>
  r.files.some((f) => f.status === 'waiting' || f.status === 'reading')

/** The month's three pages, one for each tab of the workspace (nav/places.ts). */
export type MonthEndPart = 'close' | 'budgets' | 'files'
const PART_TITLE: Record<MonthEndPart, string> = {
  close: 'Month End Close',
  budgets: 'Budgets',
  files: 'File Management',
}
const PART_LINE: Record<MonthEndPart, string> = {
  close:
    'One set of files for the month: payroll and expenses, matched to every engagement and proved.',
  budgets: "Every engagement's spending against its approved budget, then line by line.",
  files:
    "Emailed documents to file, every engagement's files, then the month's files they all share.",
}

/**
 * An owner's month for the whole workspace (GitHub issue #22, split over three tabs in #216): Month End Close (what to
 * do, the closings to approve and the reconciliation), Budgets, and Files (emailed documents and File Management).
 * "Match payroll & timecards" and the steps after it open over the tab they were started from. Each month has one set
 * of payroll files (owner's decision, 2026-10-18).
 */
export function WorkspacePayrollPage({ part }: { part: MonthEndPart }) {
  const { id = '' } = useParams()
  const api = useApi()
  const [params, setParams] = useSearchParams()
  const {
    data: w,
    error: wError,
    status: wStatus,
    setData: setW,
  } = useLoad<WorkspaceDetail>(`/workspaces/${id}`)
  const {
    data: periods,
    error,
    status,
  } = useLoad<WorkspacePayrollPeriodDto[]>(`/workspaces/${id}/payroll`)
  const engagements = useEngagementsOf(id)
  const { error: listError } = useNav()
  // The month in the header: the one asked for, else the one the workspace is closing.
  const asked = params.get('period') ?? (engagements ? closingMonth(engagements) : null)
  /** Whether any engagement has started it: there is nothing but files to read before. */
  const started =
    !!periods?.some((p) => p.period === asked) ||
    !!engagements?.some((c) => c.reports.some((r) => r.period === asked))
  // Files are filed on a month before any engagement starts it, by email for one, so that tab opens it all the same.
  const period = started || part === 'files' ? asked : null
  const recon = useLoad<PayrollReconciliationDto>(
    period ? `/workspaces/${id}/payroll/${period}/reconciliation` : null
  )
  // Owners only (owner's decision, 2026-11-14: it is their working page, auditors included don't see it): to anyone
  // else, a bookkeeper or auditor who types the address, the page is not there.
  const reader = w?.myRole === 'owner'
  const files = useLoad<WorkspacePayrollFilesDto>(
    period && reader ? `/workspaces/${id}/payroll/${period}/files` : null
  )
  // The month's expenses from the books: their to-dos on Actions and their receipts in File Management (owner's
  // decision, 2026-11-13).
  const expenses = useLoad<WorkspaceExpensesDto>(
    period && reader ? `/workspaces/${id}/expenses/${period}` : null
  )
  // Each engagement's month as its month page has it: Expenses & Proof and Payroll & Proof show its rows (owner's
  // decision, 2026-11-14).
  const months = useMonths(id, reader && part === 'close' ? period : null)
  const [receiptBusy, setReceiptBusy] = useState(false)
  const [receiptError, setReceiptError] = useState<string | null>(null)
  // The staff list's engagements give each engagement card its colour, as on the staffing page.
  const staffList = useLoad<StaffListDto>(reader ? `/workspaces/${id}/staff` : null)
  // The engagements with no program name: an action, since a timesheet's project then proves nothing of theirs.
  const programNames = useLoad<ProgramNamesDto>(reader ? `/workspaces/${id}/program-names` : null)
  /** Changes on each save and each reconciliation change, so the engagement cards are read again. */
  const [cardsVersion, setCardsVersion] = useState(0)
  /** A match was saved just now, before its files are read again; any other change moves only `cardsVersion`. */
  const [savedNow, setSavedNow] = useState(false)
  // A row's edit, attach and remove, as on its month page (owner's decision, 2026-11-14). Its month comes back as it
  // now stands; File Management, the receipts and the reconciliation are read again, since an attached proof is filed
  // there (a payroll proof in the payroll folders, an invoice in Receipts).
  const [rowNotice, setRowNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null)
  const rowChanged = (m: ReportDetail) => {
    // Into the rows as they are now: a save can finish after the person left this month and came back.
    months.setData((now) => now && now.map((x) => (x.id === m.id ? m : x)))
    setCardsVersion((n) => n + 1)
    void files.reload()
    void expenses.reload()
    void recon.reload()
  }
  const rowEditing = useRowEditing({
    onChange: rowChanged,
    onNotice: setRowNotice,
    run: (fn, ok) => {
      setRowNotice(null)
      fn().then(
        (m) => {
          rowChanged(m)
          setRowNotice({ tone: 'ok', text: ok })
        },
        (e: Error) => setRowNotice({ tone: 'danger', text: e.message })
      )
    },
    atWorkspace: true,
  })
  /**
   * What is open over the month, in the address (`view`), so the browser's Back closes it and stays on the month
   * instead of leaving for the month chosen before: the match on its own (opened from Actions, or a match started from
   * the files card), or the steps after payroll (owner's decision, 2026-11-13): Expense matching, opened by payroll's
   * Save or from the month's page, then Summary, opened by the expenses' Save.
   */
  const view = params.get('view')
  const focus = view === 'match'
  const flow =
    view === 'payments' || view === 'expenses' || view === 'summary' || view === 'finish'
      ? view
      : null
  /** Opening one from the month adds a step to the browser's history; moving between them or closing replaces it. */
  const show = (next: 'match' | 'payments' | 'expenses' | 'summary' | 'finish' | null) => {
    if (!period || next === view) return
    setParams(next ? { period, view: next } : { period }, { replace: !!view })
  }
  // A card's Match again: the match below starts it.
  const [again, setAgain] = useState(0)
  /** The stepper's Back from Find missing bank lines: the match opens again at participant pay. */
  const [reviewBack, setReviewBack] = useState(false)
  const [matchStep, setMatchStep] = useState<'Upload' | 'Match'>('Upload')
  /** Starts the match card afresh when the owner goes back to the summary. */
  const [matchKey, setMatchKey] = useState(0)
  /** What Save did, said once over the summary it returns to. */
  const [savedNote, setSavedNote] = useState<string | null>(null)
  const [resolve, setResolve] = useState<Tone | null>(null)
  /** The rows an action asked for, and which of the two grids is open. */
  const [only, setOnly] = useState<GridOnly | null>(null)
  const [grid, setGrid] = useState<Grid>('expenses')
  const showRows = (o: GridShow) => {
    setResolve(o.tone ?? null)
    setOnly(o.only ?? null)
    setGrid(o.grid)
    document.getElementById('wpd-tabs')?.scrollIntoView({ behavior: 'smooth' })
  }
  const { openMonth, monthModal } = useMonthModal()
  // A change made in the month's popup or in Workspace Settings moves the actions, the cards and the files here, as one
  // made in the grids does.
  useChangedOver(params.has('open') || params.has('settings'), () => {
    void programNames.reload()
    setCardsVersion((n) => n + 1)
    void files.reload()
    void expenses.reload()
    void recon.reload()
  })
  // Another month starts afresh: no note, filter or "saved just now" carried over from the last one.
  const [shownPeriod, setShownPeriod] = useState(period)
  if (shownPeriod !== period) {
    setShownPeriod(period)
    setCardsVersion(0)
    setSavedNow(false)
    setSavedNote(null)
    setResolve(null)
    setOnly(null)
  }
  const funds = useFunds(part === 'budgets' && reader ? id : null)
  const watch = useWatch(part === 'budgets' && reader ? id : null)
  const d = useCards(id, period ?? '', period ? cardsVersion : 0, !!period)
  // Save and finish: its lines land first, then each is stamped saved.
  const [stamped, setStamped] = useState(false)
  // Stamped once the lines have all landed, counted from when both the payroll and the expenses are read.
  const finishReady = view === 'finish' && !!recon.data && !!expenses.data
  useEffect(() => {
    if (!finishReady) return setStamped(false)
    const t = setTimeout(() => setStamped(true), 1600)
    return () => clearTimeout(t)
  }, [finishReady])
  if (wStatus === 404 || status === 404 || (w && !reader))
    return <OwnersOnly what={PART_TITLE[part]} />
  const failed = wError ?? error ?? (engagements ? null : listError)
  if (failed) return <ErrorNote message={failed} />
  if (!w || !periods || !engagements || !asked) return <Placeholder />
  const owner = w.myRole === 'owner'
  const shownRecon = recon.data
  const shownFiles = files.data
  const shownExpenses = expenses.data
  /**
   * Receipts added from Actions or File Management: filed, read and matched to the month's bills as the zip's are, then
   * the wizard opens at Expense matching to check them (owner's decision, 2026-11-14: an added file always opens it).
   */
  const addReceipts = async (list: File[]) => {
    if (!period || !list.length) return
    setReceiptError(null)
    const big = list.filter((f) => f.size > RECEIPT_MAX_BYTES)
    const fit = list.filter((f) => f.size <= RECEIPT_MAX_BYTES)
    if (big.length)
      setReceiptError(
        `Over ${mb(RECEIPT_MAX_BYTES)}, left out: ${big.map((f) => f.name).join(', ')}.`
      )
    if (!fit.length) return
    setReceiptBusy(true)
    try {
      for (let at = 0; at < fit.length; at += RECEIPTS_AT_ONCE) {
        const form = new FormData()
        for (const f of fit.slice(at, at + RECEIPTS_AT_ONCE)) form.append('files', f)
        expenses.setData(
          await api.upload<WorkspaceExpensesDto>(
            `/workspaces/${id}/expenses/${period}/receipts`,
            form
          )
        )
      }
      setSavedNote(`Added ${fit.length === 1 ? fit[0]!.name : `${fit.length} receipts`}.`)
      show('expenses')
      window.scrollTo({ top: 0 })
    } catch (e) {
      setReceiptError((e as Error).message)
    } finally {
      setReceiptBusy(false)
    }
  }
  /** A receipt removed from File Management: deleted for good, by the owner's choice (2026-11-14). */
  const removeReceipt = async (r: BooksReceiptDto) => {
    if (!period) return
    expenses.setData(
      await api.del<WorkspaceExpensesDto>(
        `/workspaces/${id}/expenses/${period}/receipts/${r.documentId}`
      )
    )
    setSavedNote(`Removed ${r.fileName}.`)
  }
  /** A file moved or renamed in File Management (issue #82): its files and receipts as they now are, and a line. */
  const fileChanged = (r: FileManagementChangeDto) => {
    files.setData(r.files)
    expenses.setData(r.expenses)
    setCardsVersion((n) => n + 1)
    return r.note
  }
  const manage: FileChanges | undefined =
    owner && period
      ? {
          onMove: async (documentId, to) =>
            fileChanged(
              await api.post<FileManagementChangeDto>(
                `/workspaces/${id}/payroll/${period}/files/${documentId}/move`,
                { to }
              )
            ),
          onRename: async (documentId, name) =>
            fileChanged(
              await api.post<FileManagementChangeDto>(
                `/workspaces/${id}/payroll/${period}/files/${documentId}/rename`,
                { name }
              )
            ),
        }
      : undefined
  const monthReceipts: MonthReceipts | undefined =
    period && shownExpenses
      ? {
          workspaceId: w.id,
          period,
          // A receipt filed on another month for its grace-period date (#92) is that month's file.
          list: shownExpenses.receipts.filter((r) => !r.filedOn),
          busy: receiptBusy,
          // Adding opens the expense match, which needs the month's transactions.
          onAdd: owner && shownExpenses.file ? (list: File[]) => void addReceipts(list) : undefined,
          onRemove: owner ? removeReceipt : undefined,
        }
      : undefined
  // The month has payroll files (or one was saved just now): the engagement cards show.
  const saved = !!shownFiles?.files.length || !!shownRecon?.pays.length || savedNow
  const filesError = files.loading ? null : files.error
  // Until the month is read (or could not be), nothing is said about it: no "no payroll files" that isn't so.
  const reads = [recon, files, expenses, { data: d.cards, error: d.error }]
  const unread = reads.find((x) => !x.data && x.error)?.error ?? null
  const reading = !unread && reads.some((x) => !x.data)
  // The steps after payroll's Save, with the rail beside them.
  const left = shownRecon ? unmatchedPayments(shownRecon).length : 0
  const pSum = shownRecon ? payrollSummary(shownRecon) : null
  const eSum = shownExpenses ? expenseSummary(shownExpenses) : null
  const finishRows: CaptureRow[] = [
    // Plain words, one unit per row (owner's ask, 2026-11-15): files are files, pays are pays.
    ...(shownFiles ? [{ label: 'Files saved from your zip', value: shownFiles.files.length }] : []),
    ...(pSum
      ? [
          {
            label: 'Pays (staff and participants) with all their proof',
            value: `${pSum.proved} of ${pSum.items}`,
            warn: pSum.proved < pSum.items,
          },
          { label: 'Pays found on the bank statements', value: pSum.bankPaid },
        ]
      : []),
    ...(eSum
      ? [
          { label: 'Expenses from the books', value: `${eSum.billed} · ${money(eSum.total)}` },
          {
            label: 'Expenses with their receipt',
            value: `${eSum.withReceipt} of ${eSum.bills}`,
            warn: eSum.withReceipt < eSum.bills,
          },
          {
            label: 'Expenses found paid on a statement',
            value: `${eSum.paid} of ${eSum.bills}`,
            warn: eSum.paid < eSum.bills,
          },
          ...(eSum.notes
            ? [{ label: 'Shared costs with their split noted', value: eSum.notes }]
            : []),
        ]
      : []),
    ...(pSum && pSum.items > pSum.proved
      ? [{ label: 'Still to do: pays missing proof', value: pSum.items - pSum.proved, warn: true }]
      : []),
    ...(eSum && eSum.bills > eSum.withReceipt
      ? [
          {
            label: 'Still to do: expenses missing a receipt',
            value: eSum.bills - eSum.withReceipt,
            warn: true,
          },
        ]
      : []),
  ]
  const flowRail = (current: DesignStep, node: ReactNode) => (
    <StepRail
      steps={railSteps(DESIGN_STEPS, current, {
        'Analyzing and reconciling': { note: 'Done' },
        'Review staff payroll': { note: 'Done' },
        'Review participant pay': { note: 'Done' },
        'Find missing bank lines': left
          ? { note: `${many(left, 'pay')} with no bank line`, tone: 'danger' }
          : { note: 'All found' },
        ...(current === 'Save and finish' || current === 'Summary'
          ? { 'Review expenses': { note: 'Done' } }
          : {}),
        ...(current === 'Summary' ? { 'Save and finish': { note: 'Saved' } } : {}),
      })}
    >
      {node}
    </StepRail>
  )
  const mine = inMonth(engagements, asked)
  const due = mine.map((c) => dueOf(c, asked)).sort()[0]
  const today = new Date().toISOString().slice(0, 10)
  const allIn = mine.every((c) =>
    c.reports.some((x) => x.period === asked && x.status === 'submitted')
  )
  const colors = colorsOf(
    (staffList.data?.engagements ?? []).map((e) => e.id),
    [...new Set([...(d.cards ?? []), ...(watch ?? [])].map((c) => c.engagementId))]
  )
  /** Matches the month's same files again, in the match opened over this page. */
  const matchAgain = () => {
    show('match')
    setAgain((n) => n + 1)
    window.scrollTo({ top: 0 })
  }
  // Budgets is about the whole of each award: its tracking opens on every month, and one is chosen there, not in the
  // header (owner's decision, 2026-12-29).
  const allMonths = part === 'budgets' && !params.get('period')
  const pickMonth = (
    <AllMonths
      list={engagements}
      month={params.get('period')}
      onPick={(p) => setParams(p ? { period: p } : {})}
    />
  )
  const emailed = part === 'files' && !view && (
    <>
      <ReceiptsInbox
        workspaceId={w.id}
        address={w.receiptsEmail}
        engagements={engagements}
        onChange={() => {
          void files.reload()
          void expenses.reload()
        }}
      />
    </>
  )
  // Every engagement's files, over the month's own; how long documents are kept (#238) is the owners' setting on top.
  const byEngagement = part === 'files' && !view && (
    <WorkspaceEngagementFiles
      w={w}
      engagements={engagements}
      retention={w.canManage && <WorkspaceRetention workspace={w} onSaved={setW} />}
    />
  )
  return (
    <>
      <div className="aud-head">
        <div>
          <h1 className="aud-h1">
            {PART_TITLE[part]}
            {part !== 'budgets' && ` · ${periodLabel(asked)}`}
          </h1>
          <p className="aud-sub">
            {part === 'close' && due && !allIn && (
              <>
                {due < today ? (
                  <b className="text-danger">Overdue since {shortDate(due)}.</b>
                ) : (
                  `Reports due ${shortDate(due)}.`
                )}{' '}
              </>
            )}
            {PART_LINE[part]}
          </p>
        </div>
      </div>
      {period && flow ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {savedNote && (flow === 'expenses' || flow === 'payments') && (
            <Notice tone="ok" fade>
              {savedNote}
            </Notice>
          )}
          {flow === 'payments'
            ? flowRail(
                'Find missing bank lines',
                <WorkspaceUnmatchedPayments
                  recon={shownRecon}
                  stepper={
                    <StepHead
                      n={5}
                      of={DESIGN_STEPS.length}
                      title="Find missing bank lines"
                      did="Every pay has to show up as money leaving your bank. Your bank shows each pay run as one direct-deposit debit, so we looked for that debit on the statement."
                    />
                  }
                  onFound={(text) => {
                    setSavedNote(text)
                    setCardsVersion((n) => n + 1)
                    setSavedNow(true)
                    void recon.reload()
                  }}
                  backLabel="Back: participant pay"
                  nextLabel="Next: review expenses →"
                  onBack={() => {
                    setSavedNote(null)
                    // The stepper's Back: the saved files are matched again, opening at participant pay.
                    setReviewBack(true)
                    show('match')
                    window.scrollTo({ top: 0 })
                  }}
                  onNext={() => {
                    setSavedNote(null)
                    show('expenses')
                    window.scrollTo({ top: 0 })
                  }}
                />
              )
            : flow === 'expenses'
              ? flowRail(
                  'Review expenses',
                  <WorkspaceExpenses
                    workspaceId={w.id}
                    period={period}
                    stepper={
                      <StepHead
                        n={6}
                        of={DESIGN_STEPS.length}
                        title="Review expenses"
                        did="For each expense the books bill to an engagement, we looked for its receipt, the books' split when the cost is shared, and its bank or card line."
                      />
                    }
                    onDone={() => {
                      show(null)
                      setSavedNote(null)
                      // An answer given there (a possible duplicate kept) shows on Actions and the grids.
                      void expenses.reload()
                      window.scrollTo({ top: 0 })
                    }}
                    onBack={() => {
                      setSavedNote(null)
                      // Find missing bank lines is skipped when every bank line was found.
                      if (!unmatchedPayments(shownRecon).length) setReviewBack(true)
                      show(unmatchedPayments(shownRecon).length ? 'payments' : 'match')
                      window.scrollTo({ top: 0 })
                    }}
                    backLabel={
                      unmatchedPayments(shownRecon).length
                        ? 'Back: find missing bank lines'
                        : 'Back: participant pay'
                    }
                    nextLabel="Next: save and finish →"
                    onSaved={(_, note) => {
                      show('finish')
                      void expenses.reload()
                      setSavedNote(note)
                      setCardsVersion((n) => n + 1)
                      setSavedNow(true)
                      void recon.reload()
                      window.scrollTo({ top: 0 })
                    }}
                  />
                )
              : flow === 'finish'
                ? flowRail(
                    'Save and finish',
                    <Card title={`Save and finish: ${periodLabel(period)}`}>
                      <div className="grid gap-4">
                        <StepHead
                          n={DESIGN_STEPS.indexOf('Save and finish') + 1}
                          of={DESIGN_STEPS.length}
                          title="Save and finish"
                          did={
                            stamped
                              ? `Saved. Here is what we saved for ${periodLabel(period)}. Anything still to do stays on Month End Close.`
                              : `Saving ${periodLabel(period)}…`
                          }
                        />
                        <SaveCapture
                          key={finishReady ? 'ready' : 'loading'}
                          period={periodLabel(period)}
                          what="month end"
                          saved={stamped}
                          rows={finishRows}
                          footer={
                            <div className="aud-actions justify-between">
                              <Button kind="ghost" onClick={() => show('expenses')}>
                                Back: review expenses
                              </Button>
                              <Button
                                kind="navy"
                                disabled={!stamped}
                                onClick={() => {
                                  show('summary')
                                  window.scrollTo({ top: 0 })
                                }}
                              >
                                Next: summary →
                              </Button>
                            </div>
                          }
                        />
                      </div>
                    </Card>
                  )
                : flowRail(
                    'Summary',
                    <MonthSummary
                      workspaceId={w.id}
                      period={period}
                      recon={shownRecon}
                      cards={d.cards}
                      files={shownFiles ? shownFiles.files.length : null}
                      onFix={(step) => {
                        show(step === 'expenses' ? 'expenses' : 'match')
                        setSavedNote(null)
                        window.scrollTo({ top: 0 })
                      }}
                      onDone={() => {
                        show(null)
                        window.scrollTo({ top: 0 })
                      }}
                    />
                  )}
        </div>
      ) : !period ? (
        <div className="grid gap-6">
          {emailed}
          {part === 'close' ? (
            <>
              <p className="text-sm">
                Start an engagement's month below, then match {periodLabel(asked)}'s payroll and
                expenses here.
              </p>
              <ApproveClosings
                engagements={engagements}
                period={asked}
                months={null}
                onOpen={openMonth}
              />
            </>
          ) : (
            <>
              <WorkspaceBurnRate funds={funds} />
              {allMonths ? (
                <AllMonthsTracking funds={funds} pick={pickMonth} colors={colors} />
              ) : (
                <BudgetTracking
                  pick={pickMonth}
                  cards={[]}
                  error={null}
                  watch={watch}
                  colors={colors}
                />
              )}
            </>
          )}
        </div>
      ) : (
        // minmax(0, 1fr): the column is the page's width, never the widest thing in it, so the page never scrolls sideways.
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          {!focus && savedNote && (
            <Notice tone="ok" fade>
              {savedNote}
            </Notice>
          )}
          {emailed}
          {byEngagement}
          {!focus && part === 'close' && (
            <>
              {unread ? (
                <ErrorNote message={unread} />
              ) : reading ? (
                <Placeholder cards={1} title={false} />
              ) : (
                <PayrollActions
                  programs={
                    programNames.data
                      ? {
                          engagements: engagementsWithoutProgram(
                            programNames.data.programs,
                            programNames.data.engagements.filter((e) =>
                              (d.cards ?? []).some((c) => c.engagementId === e.id)
                            )
                          ).map((e) => e.name),
                        }
                      : null
                  }
                  period={period}
                  matched={
                    !!shownRecon?.pays.length ||
                    (shownFiles?.files ?? []).some((f) => !f.notMatchedYet) ||
                    savedNow
                  }
                  added={
                    owner
                      ? {
                          count: (shownFiles?.files ?? []).filter((f) => f.notMatchedYet).length,
                          onMatch: matchAgain,
                        }
                      : null
                  }
                  cards={d.cards}
                  recon={shownRecon}
                  colors={colors}
                  onMatch={
                    owner
                      ? () => {
                          show('match')
                          window.scrollTo({ top: 0 })
                        }
                      : undefined
                  }
                  onShow={showRows}
                  onMonth={openMonth}
                  expenses={
                    shownExpenses
                      ? {
                          rows: expenseActions(shownExpenses),
                          onOpen: () => {
                            setSavedNote(null)
                            show('expenses')
                            window.scrollTo({ top: 0 })
                          },
                          onUpload: owner ? (list) => void addReceipts(list) : undefined,
                          busy: receiptBusy,
                          error: receiptError,
                        }
                      : undefined
                  }
                />
              )}
              <ApproveClosings
                engagements={engagements}
                period={period}
                months={months.data}
                onOpen={openMonth}
                onShow={saved ? showRows : undefined}
              />
            </>
          )}
          {!focus && part === 'budgets' && <WorkspaceBurnRate funds={funds} />}
          {!focus && allMonths && (
            <AllMonthsTracking funds={funds} pick={pickMonth} colors={colors} />
          )}
          {!focus && part === 'budgets' && !allMonths && (
            <BudgetTracking
              pick={pickMonth}
              cards={d.cards}
              error={d.error}
              watch={watch}
              onMatchAgain={shownFiles?.files.length ? matchAgain : undefined}
              colors={colors}
            />
          )}
          {reading && !focus && part === 'close' && <Placeholder title={false} />}
          {saved && !reading && !focus && part === 'close' && (
            <>
              <Reconciliation
                key={`rd-${period}`}
                workspaceId={w.id}
                data={shownRecon}
                error={recon.loading ? null : recon.error}
                onChange={(r) => {
                  recon.setData(r)
                  setCardsVersion((n) => n + 1)
                }}
                d={{
                  filter: resolve,
                  only,
                  grid,
                  onGrid: setGrid,
                  onFilter: (t) => {
                    setResolve(t)
                    setOnly(null)
                  },
                  cards: d.cards,
                  expenses: shownExpenses,
                  months: months.data,
                  edit: rowEditing.forMonth,
                  rowNotice,
                  onExpenses: owner ? (x) => expenses.setData(x) : undefined,
                  onOpenExpenses: owner
                    ? () => {
                        setSavedNote(null)
                        show('expenses')
                        window.scrollTo({ top: 0 })
                      }
                    : undefined,
                  colors,
                }}
              />
              {rowEditing.modals}
            </>
          )}
          {part === 'files' && !focus && (!saved || shownFiles?.files.length === 0) && (
            // With no payroll files yet the match shows no files card: its folders show all the same, empty, with the
            // month's receipts.
            <PayrollFilesCard
              period={period}
              files={shownFiles}
              error={filesError}
              receipts={monthReceipts}
              manage={manage}
              title={`Shared by every engagement: ${periodLabel(period)} payroll files and receipts`}
              note={
                <>
                  <SharedFilesNote />
                  {shownFiles && (
                    <p className="text-sm text-soft">
                      {periodLabel(period)}&apos;s payroll files arrive with its payroll match.{' '}
                      <Link
                        to={`/workspaces/${w.id}/close?period=${period}`}
                        className="aud-linkbtn"
                      >
                        Go to Month End Close
                      </Link>
                    </p>
                  )}
                </>
              }
            />
          )}
          {/* The files card on Files once the month is matched; opened from Actions, the match on its own. */}
          <div hidden={!focus && (part !== 'files' || !saved)}>
            <WorkspaceMatch
              key={`${period}-${matchKey}`}
              compact={saved && !focus}
              alone={focus}
              again={again}
              resumeReview={reviewBack}
              onCancel={() => {
                show(null)
                setMatchKey((n) => n + 1)
                window.scrollTo({ top: 0 })
              }}
              receipts={monthReceipts}
              manage={manage}
              onOpen={() => {
                show('match')
                window.scrollTo({ top: 0 })
              }}
              onStep={(st) => {
                // Called on every render: only a step that changed opens the match, so the browser's Back closes it.
                if (st === matchStep) return
                setMatchStep(st)
                if (st !== 'Upload' && (part !== 'budgets' || focus)) show('match')
              }}
              workspaceId={w.id}
              period={period}
              files={shownFiles}
              filesError={filesError}
              staff={staffList.data}
              tagTypes={w.tagTypes}
              onStaffChanged={staffList.setData}
              onSaved={(r) => {
                recon.setData(r)
                setCardsVersion((n) => n + 1)
                setSavedNow(true)
                void files.reload()
                // Save goes on to Unmatched payments when a staff line has no bank line, else to the expenses
                // step; from there, back to the month's summary.
                setMatchKey((n) => n + 1)
                setSavedNote(`Saved the payroll for ${periodLabel(period)}.`)
                setReviewBack(false)
                // Find missing bank lines only when a staff line has no bank line (owner's decision, 2026-11-15).
                show(unmatchedPayments(r).length ? 'payments' : 'expenses')
                window.scrollTo({ top: 0 })
              }}
            />
          </div>
          {part === 'files' && !view && <EmailInBox address={w.receiptsEmail} steps />}
        </div>
      )}
      {monthModal}
    </>
  )
}

/** Why the month's files are not in an engagement's folder: one file can prove pay on several of them. */
const SharedFilesNote = () => (
  <p className="wpc-shared">
    <b>One set for the whole workspace.</b> A payroll register, timesheet or bank statement can
    cover people on several engagements, so it is kept once, here, and used as proof on each
    engagement it covers.
  </p>
)

/**
 * The month's payroll files and the change to them: Re-match with new files, Add files, Remove a file or Re-match with
 * same files, each a run
 * that is read, checked and saved. Owners only.
 */
function WorkspaceMatch({
  workspaceId,
  period,
  files,
  filesError,
  staff,
  tagTypes,
  onStaffChanged,
  onSaved,
  compact = false,
  onStep,
  onOpen,
  alone = false,
  again = 0,
  receipts,
  manage,
  resumeReview = false,
  onCancel,
}: {
  /** Move and rename in File Management: owners only. */
  manage?: FileChanges
  /** Cancel dropped the upload: the page closes the wizard. */
  onCancel?: () => void
  /** Opened by the stepper's Back from Find missing bank lines: match the saved files again, at participant pay. */
  resumeReview?: boolean
  /** The month's receipts, a folder of File Management. */
  receipts?: MonthReceipts
  workspaceId: string
  period: string
  /** Raised by the page (a month not matched yet): Match again starts here, as its own button does. */
  again?: number
  /** The month's set, once loaded. */
  files: WorkspacePayrollFilesDto | null
  filesError: string | null
  /** The staff list, for adding someone the files name from the match screen. */
  staff: StaffListDto | null
  tagTypes: TagType[]
  onStaffChanged: (list: StaffListDto) => void
  onSaved: (r: PayrollReconciliationDto) => void
  /** With the month matched, one small card at the page's end until a match is started. */
  compact?: boolean
  /** The page shows the match on its own while it runs. */
  onStep?: (step: 'Upload' | 'Match') => void
  /** Re-match with new files on the files card opens the match on its own. */
  onOpen?: () => void
  /** The match open on its own, with nothing else on the page (no files card above it). */
  alone?: boolean
}) {
  const [step, setStep] = useState<'Upload' | 'Match'>('Upload')
  useEffect(() => onStep?.(step), [step, onStep])
  // The match split into its steps, after an animated "Analyzing" step.
  const [analyzed, setAnalyzed] = useState(false)
  /** The analysis has played once for this run: Back shows it finished. */
  const [played, setPlayed] = useState(false)
  /** Its last stage has run: the rail's step 2 stops spinning. */
  const [analysisDone, setAnalysisDone] = useState(false)
  const [part, setPart] = useState<'staff' | 'participant'>('staff')
  useEffect(() => {
    if (step === 'Upload') {
      setAnalyzed(false)
      setPlayed(false)
      setPart('staff')
    }
  }, [step])
  /** "Read the files with AI", ticked on the Upload step: unticked each time the page opens (#22). */
  const [withAi, setWithAi] = useState(false)
  /** "Re-match with new files" opened the match: its upload starts with "Replace them" ticked. */
  const [replaceFirst, setReplaceFirst] = useState(false)
  const payrollAi = usePayrollAi()
  const [run, setRun] = useState<WorkspacePayrollRunDto | null>(null)
  const [progress, setProgress] = useState<PayrollMatchProgress | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  /** A refusal of a change started from the files card, shown there. */
  const [fileError, setFileError] = useState<string | null>(null)
  /** Expense files (account mappings, receipts) the last upload left out, by name: the payroll files went up anyway. */
  const [expenseWarning, setExpenseWarning] = useState<string | null>(null)
  const [pollError, setPollError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** The upload can't go on as it is (half sent, gone, a file removed): the screen offers Start again. */
  const [stuck, setStuck] = useState(false)
  const [picks, setPicks] = useState<Picks>({})
  /** Guesses the owner confirmed (`slotKey`): sent with Save, as the owner's own decisions. */
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const [reopening, setReopening] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  /** Someone the files name who is on no list, being added from the match screen. */
  const [addingStaff, setAddingStaff] = useState<string | null>(null)
  const [addingStub, setAddingStub] = useState<StubPayDto | null>(null)
  /** What the last add from the match screen did. */
  const [addedNote, setAddedNote] = useState<string | null>(null)
  const [typingHours, setTypingHours] = useState<HoursPerson | null>(null)
  const [viewing, setViewing] = useState<{
    title: string
    src: string
    page: number
    personal: boolean
    /** The file's own name, for Download. */
    fileName?: string
    /** The line found, highlighted on the file (a staff member's or a participant's proof). */
    mark?: StatementMark | null
  } | null>(null)
  const api = useApi()
  const apiRef = useRef(api)
  apiRef.current = api

  // An unsaved run of the month picks up where it was (the job keeps reading while the page is closed).
  useEffect(() => {
    let gone = false
    void apiRef.current
      .get<WorkspacePayrollRunDto | null>(`/workspaces/${workspaceId}/payroll/${period}/match`)
      .then((open) => {
        if (gone || !open) return
        setRun(open)
        setStep('Match')
      })
      .catch((e: Error) => !gone && setRunError(e.message))
    return () => {
      gone = true
    }
  }, [workspaceId, period])

  const runId = run?.id
  const waiting = !pollError && !!run && isWaiting(run)
  // Once the server has read the files, AI reads them when ticked, then the match is shown.
  const ai = useAiAfterUpload({
    run,
    ready: !!run && !waiting && !pollError,
    on: withAi,
    read: (id, fileIds) =>
      api.post<WorkspacePayrollRunDto>(`/workspace-payroll-match/${id}/ai-read`, { fileIds }),
    onRun: setRun,
  })
  const aiBox = payrollAi && (
    <AiReadBox
      available={payrollAi.available}
      beta={payrollAi.beta}
      checked={withAi}
      onChange={setWithAi}
    />
  )
  useEffect(() => {
    if (!runId || !waiting) return
    let gone = false
    void (async () => {
      let failures = 0
      let last = -1
      let movedAt = Date.now()
      while (!gone) {
        await new Promise((ok) => setTimeout(ok, 1500))
        if (gone) return
        if (Date.now() - movedAt > STALL_MS) return setPollError(STALLED)
        try {
          const p = await apiRef.current.get<PayrollMatchProgress>(
            `/workspace-payroll-match/${runId}/progress`
          )
          if (gone) return
          if (p.read + p.failed !== last) {
            last = p.read + p.failed
            movedAt = Date.now()
          }
          setProgress(p)
          if (p.read + p.failed >= p.total) {
            // The final read of the run counts toward the stop like any other: a failure here is not a success.
            const all = await apiRef.current.get<WorkspacePayrollRunDto>(
              `/workspace-payroll-match/${runId}`
            )
            if (gone) return
            setRun(all)
            // A file still waiting after all (the count ran ahead of the run): keep polling, never freeze on "N of N".
            if (!isWaiting(all)) return
          }
          failures = 0
        } catch (e) {
          if (gone) return
          const refused = e instanceof ApiError && e.status >= 400 && e.status < 500
          if (e instanceof ApiError && e.status === 404) return setPollError(GONE)
          if (refused || ++failures >= 5) return setPollError((e as Error).message)
        }
      }
    })()
    return () => {
      gone = true
    }
  }, [runId, waiting])

  /** Removes a run on the server; one already gone counts as removed. */
  const remove = async (runId: string) => {
    try {
      await api.del(`/workspace-payroll-match/${runId}`)
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e
    }
  }

  /** A new run is on screen: its matches start from Auto-Match's picks. */
  const opened = (r: WorkspacePayrollRunDto) => {
    setRun(r)
    setPicks({})
    setConfirmed(new Set())
    setStep('Match')
  }
  const clearErrors = () => {
    setRunError(null)
    setFileError(null)
    setPollError(null)
    setSaveError(null)
    setStuck(false)
    setProgress(null)
  }

  /**
   * Replace all (a zip: it becomes the month's set) or Add files. Replace all tells the server how many different files
   * the zip holds, so Save waits until all of them are there. An upload of the same change that stopped halfway carries
   * on: the server answers it as it stands and skips each file it already has.
   */
  const upload = async (
    mode: 'replace' | 'add',
    list: PayrollUpload,
    where: 'files' | 'match',
    /** The zip's "Program names" files: merged into the workspace's program names first, so the match reads by them. */
    names: File[] = [],
    /** The zip's "Account mapping" files: merged into the QuickBooks names list. */
    mappings: File[] = [],
    /** The zip's "Receipts" files: the month's receipts of the books' bills, for the expenses step. */
    receipts: File[] = []
  ): Promise<boolean> => {
    clearErrors()
    setExpenseWarning(null)
    const fail = where === 'files' ? setFileError : setRunError
    try {
      for (const file of names) {
        setBusy(`Reading the program names in ${file.name}…`)
        const form = new FormData()
        form.append('file', file)
        try {
          await api.upload<ProgramNamesDto>(`/workspaces/${workspaceId}/program-names`, form)
        } catch (e) {
          // Nothing of the payroll files was sent yet: nothing to start again.
          fail(`Program names/${file.name}: ${(e as Error).message}`)
          return false
        }
      }
      // The expense files (account mappings, receipts) never stop the payroll files: one that is too large or is
      // refused is left out, by name, in a warning, and the payroll files go up all the same.
      const left: string[] = [...(oversizeExpenseFiles(mappings, receipts) ?? [])]
      for (const file of mappings) {
        if (file.size > MAPPING_MAX_BYTES) continue
        setBusy(`Adding the accounts in ${file.name}…`)
        const form = new FormData()
        form.append('file', file)
        try {
          await api.upload(`/workspaces/${workspaceId}/line-aliases/file`, form)
        } catch (e) {
          left.push(`${ACCOUNT_MAPPING_FOLDER}/${file.name} (${(e as Error).message})`)
        }
      }
      const fit = receipts.filter((f) => f.size <= RECEIPT_MAX_BYTES)
      const receiptsUrl = `/workspaces/${workspaceId}/expenses/${period}/receipts`
      for (let at = 0; at < fit.length; at += RECEIPTS_AT_ONCE) {
        const batch = fit.slice(at, at + RECEIPTS_AT_ONCE)
        setBusy(`Reading receipts ${at + 1}–${at + batch.length} of ${fit.length}…`)
        const form = new FormData()
        for (const file of batch) form.append('files', file)
        try {
          await api.upload(receiptsUrl, form)
        } catch {
          // One refused receipt refuses its batch: each sent on its own, so only the one at fault is left out (a
          // receipt the month already has is not kept twice).
          for (const file of batch) {
            const one = new FormData()
            one.append('files', file)
            try {
              await api.upload(receiptsUrl, one)
            } catch (e) {
              left.push(`${RECEIPTS_FOLDER}/${file.name} (${(e as Error).message})`)
            }
          }
        }
      }
      setExpenseWarning(
        left.length
          ? `Left out of the expenses, the payroll files went up all the same: ${left.join('; ')}.`
          : null
      )
      let expected: number | undefined
      if (mode === 'replace') {
        setBusy('Counting the files…')
        expected = await distinctFileCount(list.map((f) => f.file))
      }
      setBusy('Starting…')
      // A finished Replace all on screen is set aside for the new zip.
      if (run && mode === 'replace' && run.mode === 'replace' && run.plan.complete) {
        await remove(run.id)
        setRun(null)
      }
      let current = await api.post<WorkspacePayrollRunDto>(
        `/workspaces/${workspaceId}/payroll/${period}/match`,
        mode === 'replace' ? { mode, expected } : { mode }
      )
      for (let at = 0; at < list.length; at += BATCH) {
        const batch = list.slice(at, at + BATCH)
        setBusy(`Sending files ${at + 1}–${at + batch.length} of ${list.length}…`)
        const form = new FormData()
        for (const f of batch) {
          form.append('files', f.file)
          form.append('kinds', f.kind)
        }
        current = await api.upload<WorkspacePayrollRunDto>(
          `/workspace-payroll-match/${current.id}/files`,
          form
        )
      }
      opened(current)
      return true
    } catch (e) {
      // The server may hold a half-sent upload: sending the same zip again carries on, Start again removes it.
      fail((e as Error).message)
      setStuck(true)
      return false
    } finally {
      setBusy(null)
    }
  }

  /** Remove a file: a run that takes it out of the set, matched again from the rest, to check and save. */
  const removeFile = async (f: WorkspacePayrollFileDto): Promise<boolean> => {
    clearErrors()
    setBusy(`Removing ${f.fileName}…`)
    try {
      opened(
        await api.post<WorkspacePayrollRunDto>(
          `/workspaces/${workspaceId}/payroll/${period}/files/${f.id}/remove`
        )
      )
      return true
    } catch (e) {
      setFileError((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }

  /**
   * Match again: the month's set as it is, matched anew (a participant or a staff member's engagement was added since).
   * It goes on like an upload: read, check, save.
   */
  const matchAgain = async () => {
    clearErrors()
    setBusy('Matching again…')
    try {
      if (run) await remove(run.id)
      setRun(null)
      opened(
        await api.post<WorkspacePayrollRunDto>(
          `/workspaces/${workspaceId}/payroll/${period}/match-again`
        )
      )
    } catch (e) {
      setRunError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const hasFiles = !!files?.files.length
  // The stepper's Back from Find missing bank lines (saved already): the saved files are matched again, and once read the
  // match opens at participant pay.
  // Meanwhile participant pay shows at once, with a quiet line, never step 2's spinner (owner's ask, 2026-11-15).
  const [resuming, setResuming] = useState(resumeReview)
  useEffect(() => {
    if (resumeReview) void matchAgain()
    // On opening only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!resuming || !run || waiting || ai.reading) return
    setResuming(false)
    setAnalyzed(true)
    setPlayed(true)
    setPart('participant')
  }, [resuming, run, waiting, ai.reading])
  const againSeen = useRef(again)
  useEffect(() => {
    if (again === againSeen.current) return
    againSeen.current = again
    void matchAgain()
    // matchAgain reads the run as it is when asked; only a new request starts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again])
  const againAction = hasFiles && (
    <div className="aud-actions justify-start">
      <Button kind="navy" disabled={!!busy} onClick={() => void matchAgain()}>
        {busy === 'Matching again…' ? busy : 'Re-match with same files'}
      </Button>
      <span className="text-sm text-soft">
        Matches the month&apos;s files again, after a participant or a staff tag was added.
      </span>
    </div>
  )

  /** Back to the start with nothing open: the change on screen, or any the server holds for the month, goes. */
  const startAgain = async () => {
    setBusy('Starting again…')
    try {
      const open =
        run ??
        (await api.get<WorkspacePayrollRunDto | null>(
          `/workspaces/${workspaceId}/payroll/${period}/match`
        ))
      if (open) await remove(open.id)
      clearErrors()
    } catch (e) {
      setRunError((e as Error).message)
      setStuck(true)
    } finally {
      setBusy(null)
    }
    setRun(null)
    setProgress(null)
    setPollError(null)
    setPicks({})
    setConfirmed(new Set())
    setStep('Upload')
  }

  const discard = async () => {
    if (!run) return
    try {
      await remove(run.id)
    } catch (e) {
      return setRunError((e as Error).message)
    }
    setRun(null)
    setPicks({})
    setConfirmed(new Set())
    setSaveError(null)
    setStep('Upload')
    // Cancel leaves the wizard (owner's ask, 2026-11-15), not just its first step.
    onCancel?.()
  }

  const items = run?.items ?? []
  // What the plan attaches decides what is still open; the owner's own choices don't move a row off the table.
  const planned = run ? proofList(run, []) : []
  const open = items.filter((i) => missingAfterSave(i, planned).length > 0)
  const countOf = (kind: 'staff' | 'participant') => {
    const all = items.filter((i) => i.kind === kind).length
    const left = open.filter((i) => i.kind === kind).length
    return { all, left, proved: all - left }
  }
  const pick = (i: WorkspacePayrollItemDto, slot: PayrollSlot) =>
    picks[keyOf(i)]?.[slot] ?? (run ? autoPick(run, i, slot).pick : null) ?? ''
  const candidate = (
    i: WorkspacePayrollItemDto,
    slot: PayrollSlot,
    fileId: string
  ): PayrollCandidate | undefined =>
    run?.slots
      .find((m) => m.target === i.target && m.id === i.id && m.slot === slot)
      ?.candidates.find((c) => c.fileId === fileId)
  const noLine = (i: WorkspacePayrollItemDto, slot: PayrollSlot, fileId: string) =>
    !!run && lacksLine(run, i, slot, fileId)
  // Only the owner's own decisions go with Save; the server links Auto-Match's sure picks itself.
  const toSave = run ? ownLinks(run, picks, confirmed) : []
  const proof = run ? proofList(run, toSave) : []
  const touched = new Set(
    toSave.map((l) => items.find((i) => i.target === l.target && i.id === l.id)!.reportId)
  )
  // The months the owner's choices change, and those the plan's own work changes.
  const toReopen: WorkspacePayrollMonthDto[] = [
    ...(run?.months ?? []).filter((m) => touched.has(m.reportId) && m.status !== 'draft'),
    ...(run?.plan.reopen ?? []),
  ].filter((m, i, all) => all.findIndex((x) => x.reportId === m.reportId) === i)

  const save = async (why?: string) => {
    if (!run) return
    setSaving(true)
    setSaveError(null)
    try {
      const out = await api.post<PayrollReconciliationDto>(
        `/workspace-payroll-match/${run.id}/save`,
        {
          links: toSave,
          ...(why ? { reopenReason: why } : {}),
        }
      )
      setReopening(false)
      setRun(null)
      setPicks({})
      setConfirmed(new Set())
      // Save goes back to the month's summary, which shows what it did.
      onSaved(out)
    } catch (e) {
      setSaveError((e as Error).message)
      // A file of the upload was removed, or the set changed meanwhile: it can't be saved as it is.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
        setStuck(true)
        setReopening(false)
      }
    } finally {
      setSaving(false)
    }
  }

  // A file the job could not read (scanned, password-protected, broken) may still be the proof, checked by eye.
  const unread = (fileId: string) => run?.files.find((f) => f.id === fileId)?.status === 'failed'
  const againButton = (
    <div className="aud-actions justify-start">
      <Button kind="navy" disabled={!!busy} onClick={() => void startAgain()}>
        Start again
      </Button>
    </div>
  )

  const cell = (i: WorkspacePayrollItemDto, slot: PayrollSlot) => {
    const from = slotSource(i, slot, planned)
    if (from?.on === 'file')
      return (
        <Chip tone="ok" fill>
          ✓ on file
        </Chip>
      )
    if (from)
      return (
        <Chip tone="ok" fill>
          {from.people.length
            ? `✓ From ${i.kind === 'staff' ? 'staff' : 'the files'}: ${from.people.join(', ')}`
            : '✓ ⚡ Found'}
        </Chip>
      )
    if (!run) return <Chip tone="warn">missing</Chip>
    // A staff line's proof comes from the staff tagged to its engagement, never a file chosen here.
    if (isStaffLine(i))
      return <small className="aud-match-note-missing">✕ {staffMissingWhy(run, i, slot)}</small>
    const options = run.files.filter((f) => f.kind === PAYROLL_SLOT_KIND[slot])
    const value = pick(i, slot)
    const manual = picks[keyOf(i)]?.[slot]
    const auto = autoPick(run, i, slot)
    const isAuto = manual === undefined && !!value
    const c = value ? candidate(i, slot, value) : undefined
    const isConfirmed = confirmed.has(slotKey(i, slot))
    const state = !value
      ? 'missing'
      : noLine(i, slot, value)
        ? 'guess'
        : isAuto && !auto.sure && !isConfirmed
          ? 'guess'
          : 'ok'
    const marks = c?.marks.length ? c.marks : c?.mark ? [c.mark] : []
    return (
      <>
        <select
          className={`${inputClass} aud-match-${state}`}
          aria-label={`${SLOT_LABEL[slot]} for ${i.title}`}
          value={value}
          onChange={(e) =>
            setPicks((p) => ({ ...p, [keyOf(i)]: { ...p[keyOf(i)], [slot]: e.target.value } }))
          }
        >
          <option value="">{options.length ? 'Choose…' : 'None uploaded'}</option>
          {options.map((f) => (
            <option key={f.id} value={f.id}>
              {f.fileName}
              {f.status === 'failed'
                ? ` (${failedWords(f)}, check it by eye)`
                : f.scanned
                  ? ' (scanned)'
                  : ''}
            </option>
          ))}
        </select>
        <ProofFoot
          state={state}
          text={
            state === 'missing'
              ? undefined
              : value && noLine(i, slot, value)
                ? '⚠️ No line found: next step'
                : state === 'guess'
                  ? '⚠️ ⚡ Best guess: check it'
                  : unread(value)
                    ? `✓ Chosen: ${failedWords(run!.files.find((f) => f.id === value)!)}, check it by eye`
                    : `✓ ${isAuto ? (isConfirmed ? 'Confirmed' : `${c?.ai ? '✨ Found by AI' : '⚡ Found'}${c?.mark ? `, page ${c.mark.page}` : ''}`) : 'Chosen'}`
          }
          onShow={
            value && marks.length > 0
              ? () =>
                  setViewing({
                    title: `${i.title}: ${SLOT_LABEL[slot].toLowerCase()}`,
                    src: `/workspace-payroll-match/${run.id}/files/${value}/copy?target=${i.target}&id=${i.id}&slot=${slot}`,
                    page: marks[0]!.page,
                    personal: slot === 'stub',
                    fileName: run.files.find((f) => f.id === value)?.fileName,
                  })
              : undefined
          }
        >
          {state === 'guess' && !(value && noLine(i, slot, value)) && (
            <button
              type="button"
              className="aud-match-show"
              onClick={() => setConfirmed((s) => new Set(s).add(slotKey(i, slot)))}
            >
              Confirm
            </button>
          )}
        </ProofFoot>
      </>
    )
  }

  const shown = progress ?? {
    total: run?.files.length ?? 0,
    read: run?.files.filter((f) => f.status === 'read').length ?? 0,
    failed: run?.files.filter((f) => f.status === 'failed').length ?? 0,
  }
  // Replace all: Save waits until every file of the zip has arrived.
  const incomplete = !!run && !run.plan.complete
  // Fully proved once Save attaches the plan's proof, and "How Auto-Match decided", as on the bookkeeper's wizard.
  const proved = run ? provedRows(run, planned) : []

  /** How the upload works, with the sample zip: on the first upload and on the match opened on its own. */
  const howTo = (
    <HandCard
      title="One upload covering every engagement"
      icon="🧾"
      lead="Upload the month's payroll once: we match it to each engagement's payroll items."
    >
      <ol className="aud-hand-steps">
        <li>
          Upload the company&apos;s payroll zip for {periodLabel(period)}, in the sample&apos;s
          folders: timesheets, registers, pay stubs, bank statements and receipts.
        </li>
        <li>We read every file and match each pay to its engagement and its proof.</li>
        <li>You check what needs you, step by step, then finish.</li>
      </ol>
      <p className="aud-hand-address">
        <span className="aud-hand-address-label">The zip&apos;s layout</span>
        <span>{ZIP_FOLDERS.join(' · ')} (when you have them)</span>
        <a href="/samples/payroll-workspace-sample.zip" download>
          Download a sample (zip)
        </a>
      </p>
    </HandCard>
  )

  // The files, last on the page, with the two re-matches first (owner's decision, 2026-11-14): after a list changes,
  // matching the same files again is the fix; new files replace the set only through the match, never on their own.
  if (compact && step === 'Upload' && hasFiles && !run)
    return (
      <PayrollFilesCard
        period={period}
        files={files}
        error={filesError}
        receipts={receipts}
        manage={manage}
        title={`Shared by every engagement: ${periodLabel(period)} payroll files and receipts`}
        note={
          <>
            <SharedFilesNote />
            <ErrorNote message={runError} />
            {expenseWarning && <Notice tone="warn">{expenseWarning}</Notice>}
            <p className="text-sm">
              <b>Added a participant or tagged staff since?</b> Re-match with same files: it reads
              these files with the lists as they are now. Re-match with new files only when the
              month&apos;s zip changed.
            </p>
            {aiBox}
          </>
        }
        first={
          <>
            <Button kind="navy" size="sm" disabled={!!busy} onClick={() => void matchAgain()}>
              {busy === 'Matching again…' ? busy : 'Re-match with same files'}
            </Button>
            <Button
              kind="navy"
              size="sm"
              disabled={!!busy}
              onClick={() => {
                setReplaceFirst(true)
                onOpen?.()
              }}
            >
              Re-match with new files
            </Button>
          </>
        }
        actions={{
          busy,
          error: fileError,
          changeOpen: !!run,
          onAdd: (added) => upload('add', added, 'files'),
          onRemove: removeFile,
        }}
      />
    )

  const staffCount = countOf('staff')
  const partCount = countOf('participant')
  const designAt = resuming
    ? 'Review participant pay'
    : step === 'Upload'
      ? 'Upload your files'
      : !analyzed || waiting
        ? 'Analyzing and reconciling'
        : part === 'staff'
          ? 'Review staff payroll'
          : 'Review participant pay'
  const proofWords = (c: { all: number; left: number; proved: number }) =>
    c.all
      ? `${c.proved} of ${c.all} proved${c.left ? ` · ${c.left} to match` : ''}`
      : 'None this month'
  const designRail = railSteps(
    DESIGN_STEPS,
    designAt,
    run
      ? {
          'Analyzing and reconciling': {
            note: waiting ? `Reading… ${shown.read} of ${shown.total}` : `${shown.read} read`,
          },
          ...(analyzed && !waiting
            ? {
                'Review staff payroll': {
                  note: proofWords(staffCount),
                  ...(staffCount.left ? { tone: 'warn' as const } : {}),
                },
                'Review participant pay': {
                  note: proofWords(partCount),
                  ...(partCount.left ? { tone: 'warn' as const } : {}),
                },
              }
            : {}),
        }
      : {},
    designAt === 'Analyzing and reconciling' && (waiting || (!analyzed && !analysisDone))
  )
  // Step 3 as its options show it (owner's ask, 2026-11-15): every staff pay line, what proved it and what is wrong.
  const reviewSlot = (i: WorkspacePayrollItemDto, slot: PayrollSlot): ReviewSlot => {
    const label = SLOT_LABEL[slot]
    const from = slotSource(i, slot, planned)
    if (from?.on === 'file') return { label, state: 'ok', file: 'Already on the month' }
    if (from) {
      const f = planned
        .find((p) => p.target === i.target && p.id === i.id)
        ?.files.find((x) => x.slot === slot)
      return {
        label,
        state: 'ok',
        file: f?.fileName,
        onShow:
          run && f
            ? () =>
                setViewing({
                  title: `${i.title}: ${label.toLowerCase()}`,
                  src: `/workspace-payroll-match/${run.id}/files/${f.fileId}/copy?target=${i.target}&id=${i.id}&slot=${slot}`,
                  page: 1,
                  personal: slot === 'stub',
                  fileName: f.fileName,
                })
            : undefined,
      }
    }
    if (!run) return { label, state: 'missing' }
    if (isStaffLine(i)) return { label, state: 'missing', problem: staffMissingWhy(run, i, slot) }
    const value = pick(i, slot)
    const fileName = run.files.find((f) => f.id === value)?.fileName
    if (!value)
      return {
        label,
        state: 'missing',
        problem: run.files.some((f) => f.kind === PAYROLL_SLOT_KIND[slot])
          ? `no line for this pay was found in any ${label.toLowerCase()} file: choose the file`
          : `no ${label.toLowerCase()} in your zip`,
        fix: run.files.some((f) => f.kind === PAYROLL_SLOT_KIND[slot]) ? cell(i, slot) : undefined,
      }
    const auto = autoPick(run, i, slot)
    const isAuto = picks[keyOf(i)]?.[slot] === undefined
    if (noLine(i, slot, value))
      return {
        label,
        state: 'guess',
        file: fileName,
        problem: `${fileName} is chosen, but no line for this pay was found in it`,
        fix: cell(i, slot),
      }
    if (isAuto && !auto.sure && !confirmed.has(slotKey(i, slot)))
      return {
        label,
        state: 'guess',
        file: fileName,
        problem: `best guess ${fileName}: check it and confirm`,
        fix: cell(i, slot),
      }
    return { label, state: 'ok', file: fileName }
  }
  // Staff lines Save leaves without a bank line: Next goes on to Find missing bank lines only then.
  const bankLeft = items.filter(
    (i) => i.kind === 'staff' && missingAfterSave(i, planned).includes('bank')
  ).length
  const reviewRows: ReviewRow[] = items
    .filter((i) => i.kind === part)
    .map((i) => ({
      key: keyOf(i),
      engagementId: i.engagementId,
      engagementName: i.engagementName,
      reportId: i.reportId,
      title: i.title,
      sub: subOf(i),
      date: paidWords(i),
      amount: i.amount,
      slots: [
        ...slotsOf(i).map((slot) => reviewSlot(i, slot)),
        ...(run ? [allocationSlot(run, i.id, setTypingHours)].filter((s) => !!s) : []),
      ],
    }))
  // Pay split by hours: its people are rows of the staff review, in Needs attention until their hours are known.
  if (part === 'staff' && run) reviewRows.push(...hoursRows(run, setTypingHours))
  const designHead =
    step === 'Match' && run && analyzed && !waiting ? (
      part === 'staff' ? (
        <>
          <StepHead
            n={3}
            of={DESIGN_STEPS.length}
            title="Review staff payroll"
            did="For each staff pay line on your engagements, we looked for the person's timesheet, their row in the payroll register and their pay run on the bank statement."
          />
        </>
      ) : (
        <>
          <StepHead
            n={4}
            of={DESIGN_STEPS.length}
            title="Review participant pay"
            did="For each participant's pay, we looked for their pay stub, their row in the payroll register and their timesheet."
          />
        </>
      )
    ) : null
  const card = (
    <>
      {(hasFiles || !files) && !alone && (
        <PayrollFilesCard
          period={period}
          files={files}
          error={filesError}
          receipts={receipts}
          manage={manage}
          actions={{
            busy,
            error: fileError,
            changeOpen: !!run,
            onAdd: (added) => upload('add', added, 'files'),
            onRemove: removeFile,
          }}
        />
      )}
      <Card
        title={`Match payroll & timecards: ${periodLabel(period)}`}
        aside={
          step === 'Match' &&
          run &&
          !waiting &&
          !pollError &&
          !ai.reading && (
            <ProvedCount
              // Complete as Payroll & Proof counts it: two files that disagree need a look first.
              proved={
                proved.filter((p) => !run.plan.twoProofs.some((t) => keyOf(t) === p.key)).length
              }
              total={proved.length + open.length}
            />
          )
        }
      >
        {!resuming && step === 'Upload' && (
          <StepHead n={1} of={DESIGN_STEPS.length} title="Upload your files" />
        )}
        {designHead}
        <ErrorNote message={runError} />
        {expenseWarning && <Notice tone="warn">{expenseWarning}</Notice>}
        {(runError || fileError) && stuck && againButton}
        {!resuming && step === 'Upload' && !hasFiles && (
          <div className="grid gap-4">
            {howTo}
            {aiBox}
            <UploadPanel
              existing={0}
              busy={busy}
              maxFiles={MAX_WORKSPACE_PAYROLL_FILES}
              takesNames
              kind="navy"
              onReady={(zip, _replace, names, mappings, receipts) =>
                void upload('replace', zip, 'match', names, mappings, receipts)
              }
            />
          </div>
        )}
        {!resuming && step === 'Upload' && hasFiles && (
          <div className="grid gap-4">
            {howTo}
            {aiBox}
            {alone ? (
              // As the bookkeeper's wizard (the two match screens stay alike): a zip to add or to replace the saved
              // files with, or Skip to match the saved files again.
              <UploadPanel
                existing={files!.files.length}
                replaceFirst={replaceFirst}
                busy={busy}
                maxFiles={MAX_WORKSPACE_PAYROLL_FILES}
                takesNames
                kind="navy"
                onReady={(zip, replace, names, mappings, receipts) =>
                  void upload(replace ? 'replace' : 'add', zip, 'match', names, mappings, receipts)
                }
                onSkip={() => void matchAgain()}
              />
            ) : (
              againAction
            )}
          </div>
        )}

        {resuming && (
          <>
            <StepHead
              n={4}
              of={DESIGN_STEPS.length}
              title="Review participant pay"
              did="Opening your saved match again…"
            />
            <p className="text-sm text-soft" role="status">
              <span className="aud-hourglass" aria-hidden="true">
                ⏳
              </span>{' '}
              Reading the saved files once more: a few seconds.
            </p>
          </>
        )}
        {!resuming && step === 'Match' && run && !pollError && (waiting || !analyzed) && (
          <>
            <StepHead
              n={2}
              of={DESIGN_STEPS.length}
              title="Analyzing and reconciling"
              did={`We're reading your ${many(run.files.length, 'file')} and matching every pay on your engagements to its proof.`}
            />
            <Analyzing
              instant={played}
              onFinished={setAnalysisDone}
              files={run.files}
              progress={shown}
              read={!waiting && !ai.reading}
              stages={[
                {
                  title: 'Found the pay in them',
                  did: 'Register rows, pay stubs and payroll details: whose pay, which period, how much.',
                  result: `${many(run.runs.length, 'pay run')} · ${many(run.plan.stubs.length, 'pay stub')}`,
                },
                {
                  title: 'Staff pay lines → their proof',
                  did: 'Each staff line on your engagements, against its timesheet and register row.',
                  result: proofWords(staffCount),
                },
                {
                  title: 'Participant pay → their stubs',
                  did: "Each participant's pay, against their pay stub and the register.",
                  result: proofWords(partCount),
                },
                {
                  title: 'Pay runs → the bank statement',
                  did: "Each run's one direct-deposit debit, against the register's total.",
                  result: `${many(run.files.filter((f) => f.kind === 'bank-statement').length, 'statement')} checked`,
                },
              ]}
              back={
                <span className="flex items-center gap-3">
                  <Button kind="ghost" onClick={() => setStep('Upload')}>
                    Back: upload
                  </Button>
                  <CancelButton onCancel={() => void discard()} />
                </span>
              }
              next={
                <Button
                  kind="navy"
                  onClick={() => {
                    setAnalyzed(true)
                    setPlayed(true)
                  }}
                >
                  Next: review staff payroll →
                </Button>
              }
            />
          </>
        )}
        {step === 'Match' && run && pollError && (
          <>
            <ErrorNote message={pollError} />
            {againButton}
          </>
        )}
        {step === 'Match' && run && !waiting && !pollError && !ai.reading && analyzed && (
          <div className="grid gap-4">
            {ai.error && <AiReadingNote progress={null} error={ai.error} />}
            <LineCapNotes files={run.files.filter((f) => f.overLineCap)} />
            {items.length > 0 || reviewRows.length > 0 ? (
              <>
                <StaffReview key={part} rows={reviewRows} />
                {staff?.can.change && (
                  <OnNoList
                    people={
                      part === 'staff'
                        ? run.plan.unlisted.map((u) => ({
                            name: u.name,
                            where: 'in the timesheet or payroll register',
                            action: 'Add to the staff list',
                            onAdd: () => setAddingStaff(u.name),
                          }))
                        : run.plan.stubs
                            .filter((x) => !x.participant && x.flags.includes('no-participant'))
                            .map((x) => ({
                              name: x.named ?? 'Someone',
                              where: 'on a pay stub',
                              action: 'Add to participants',
                              onAdd: () => setAddingStub(x),
                            }))
                    }
                  />
                )}
              </>
            ) : (
              // Nothing to fill on the months yet (no staff lines imported, no payments).
              run.months.length === 0 && (
                <Empty>
                  No engagement has a month for {periodLabel(period)}: start one to file this
                  payroll.
                </Empty>
              )
            )}
            {typingHours && (
              <HoursModal
                run={run}
                person={typingHours}
                canChange={!!staff?.can.change}
                onClose={() => setTypingHours(null)}
                onSaved={(r) => {
                  // The match worked out again with the hours: nothing re-runs, and the owner's choices stay.
                  setTypingHours(null)
                  setRun(r)
                  setAddedNote(
                    `Saved the allocation of ${typingHours.name}'s pay for ${periodLabel(run.period)}.`
                  )
                }}
              />
            )}
            {addedNote && (
              <Notice tone="ok" fade>
                {addedNote}
              </Notice>
            )}
            {addingStaff && staff && (
              <AddStaffFoundModal
                runId={run.id}
                name={addingStaff}
                list={staff}
                onClose={() => setAddingStaff(null)}
                onAdded={(r, list) => {
                  // The add answers the match worked out again from the files already read: nothing re-runs, and
                  // the owner's choices on the table stay.
                  onStaffChanged(list)
                  setRun(r)
                  setAddingStaff(null)
                  setAddedNote(`Added ${addingStaff} to staff.`)
                }}
              />
            )}
            {addingStub && staff && (
              <AddParticipantModal
                engagementId=""
                engagements={staff.engagements.filter(
                  (e) => e.status !== 'closed' && e.status !== 'lost'
                )}
                name={addingStub.named ?? ''}
                tagTypes={tagTypes}
                onClose={() => setAddingStub(null)}
                submit={async (engagementId, body) => {
                  setRun(
                    await api.post<WorkspacePayrollRunDto>(
                      `/workspace-payroll-match/${run.id}/participants`,
                      { engagementId, ...body }
                    )
                  )
                  setAddingStub(null)
                  setAddedNote(`Added ${body.displayName} as a participant.`)
                }}
                onAdded={() => setAddingStub(null)}
              />
            )}
            {!reopening && <ErrorNote message={saveError} />}
            {saveError && stuck && againButton}
            {incomplete && part === 'participant' && (
              <div className="grid gap-3">
                <p className="aud-field-error-sum" role="status">
                  {run.files.length.toLocaleString('en-US')} of the zip&apos;s{' '}
                  {many(run.expectedFiles ?? 0, 'file')} have arrived. Choose the zip again to send
                  the rest.
                </p>
                <UploadPanel
                  existing={0}
                  busy={busy}
                  maxFiles={MAX_WORKSPACE_PAYROLL_FILES}
                  takesNames
                  kind="navy"
                  action="Send the rest of the zip"
                  onReady={(zip, _replace, names, mappings, receipts) =>
                    void upload('replace', zip, 'match', names, mappings, receipts)
                  }
                />
              </div>
            )}
            {part === 'staff' ? (
              <MatchFooter
                onBack={() => setAnalyzed(false)}
                backLabel="Back: analyzing"
                onDiscard={() => void discard()}
                saving={false}
                save={{
                  label: 'Next: review participant pay →',
                  disabled: false,
                  onClick: () => {
                    setPart('participant')
                    window.scrollTo({ top: 0 })
                  },
                }}
              />
            ) : (
              // Saved quietly on Next (owner's decision, 2026-11-15): the celebration is at the end.
              <>
                {/* Only what must be set up before Next can save (owner's ask, 2026-11-15: no detail panels here). */}
                {(run.setup ?? []).length > 0 && (
                  <PlanWords run={run} chosen={toSave} proof={proof} reopen={toReopen} />
                )}
                <MatchFooter
                  error={saveError}
                  onBack={() => setPart('staff')}
                  backLabel="Back: staff payroll"
                  onDiscard={() => void discard()}
                  saving={saving}
                  save={{
                    label: saving
                      ? 'Saving…'
                      : bankLeft
                        ? 'Next: find missing bank lines →'
                        : 'Next: review expenses →',
                    disabled: saving || incomplete,
                    onClick: () => (toReopen.length ? setReopening(true) : void save()),
                  }}
                />
              </>
            )}
          </div>
        )}

        {reopening && (
          <Modal
            title="Reopen months to save"
            onClose={() => {
              setReopening(false)
              setSaveError(null)
            }}
          >
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                const why = reason.trim()
                if (!why) return setReasonError('Say why the months are reopened')
                if (why.length > 500) return setReasonError('At most 500 characters')
                setReasonError(null)
                void save(why)
              }}
            >
              <ErrorNote message={saveError} />
              <p className="text-sm font-semibold">
                {toReopen.length === 1 ? 'This month is reopened' : 'These months are reopened'}{' '}
                before the change is saved.
              </p>
              <ul className="mx-list">
                {toReopen.map((m) => (
                  <li key={m.reportId} className="mx-row">
                    <span>
                      <b>{m.engagementName}</b> · {periodLabel(period)}
                    </span>
                    <Chip tone="warn">{REPORT_STATUS_LABELS[m.status]}</Chip>
                  </li>
                ))}
              </ul>
              <Field label="Why they are reopened" required error={reasonError}>
                <textarea
                  className={inputClass}
                  rows={2}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <div className="aud-actions justify-end">
                <Button
                  kind="ghost"
                  onClick={() => {
                    setReopening(false)
                    setSaveError(null)
                  }}
                >
                  Cancel
                </Button>
                <Button kind="navy" type="submit" disabled={saving}>
                  {saving
                    ? 'Saving…'
                    : `Reopen ${toReopen.length === 1 ? 'it' : `all ${toReopen.length}`} and save`}
                </Button>
              </div>
            </form>
          </Modal>
        )}
        {viewing && (
          <Modal title={viewing.title} onClose={() => setViewing(null)} wide>
            <DocumentViewer
              file={{ fileName: viewing.fileName ?? '' }}
              doc={{
                id: viewing.src,
                sensitivity: viewing.personal ? 'personal' : 'financial',
                // A pay stub opens here like the other payroll files (owner's decision, 2026-10-16).
                kind: viewing.personal ? 'paystub' : undefined,
              }}
              src={viewing.src}
              page={viewing.page}
              mark={viewing.mark ?? undefined}
            />
          </Modal>
        )}
      </Card>
    </>
  )
  return alone || step === 'Match' ? <StepRail steps={designRail}>{card}</StepRail> : card
}

/**
 * The reconciliation (owner's decision, 2026-11-14): three tiles, red, yellow and green, over Expenses & Proof and
 * Payroll & Proof, laid out as the month page's, each grouped by engagement.
 */
function Reconciliation({
  workspaceId,
  data,
  error,
  onChange,
  d,
}: {
  workspaceId: string
  data: PayrollReconciliationDto | null
  error: string | null
  onChange: (r: PayrollReconciliationDto) => void
  /** Only what is not resolved, its tiles filtering one grid. */
  d: {
    filter: Tone | null
    onFilter: (t: Tone | null) => void
    /** The month's expenses from the books (Expense matching's), for Expenses & Proof; null while loading. */
    expenses: WorkspaceExpensesDto | null
    /** Each engagement's month as its month page has it: the grids' rows; null while loading. */
    months: ReportDetail[] | null
    /** A month row's edit, attach and remove: the month page's own dialogs. */
    edit: RowEditing['forMonth']
    /** What a row's change did, or why it failed. */
    rowNotice: { tone: 'ok' | 'danger'; text: string } | null
    /** Opens Expense matching: owners only. */
    onOpenExpenses?: () => void
    /** Owners: a possible duplicate kept or left out, and the month's expenses worked out again. */
    onExpenses?: (expenses: WorkspaceExpensesDto) => void
    cards: EngagementPayrollCardDto[] | null
    /** The rows an action asked for; `onFilter` clears them too. */
    only: GridOnly | null
    grid: Grid
    onGrid: (g: Grid) => void
    colors: Map<string, string>
  }
}) {
  const api = useApi()
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [marking, setMarking] = useState<PayLineDto | null>(null)
  const [why, setWhy] = useState('')
  const [whyError, setWhyError] = useState<string | null>(null)
  if (error) return <ErrorNote message={error} />
  if (!data) return <Placeholder title={false} />
  const items = data.unproved.map((u) => u)
  const fits = (p: PayLineDto) =>
    items.filter((u) => u.missing.includes(PAY_SLOT[p.kind])).map((u) => u.item)
  const act = async (
    p: PayLineDto,
    path: string,
    body: unknown,
    method: 'post' | 'del',
    done: string
  ) => {
    setBusy(p.id)
    setActionError(null)
    setNotice(null)
    try {
      const out =
        method === 'post'
          ? await api.post<PayrollReconciliationDto>(
              `/workspaces/${workspaceId}/payroll/lines/${p.id}/${path}`,
              body
            )
          : await api.del<PayrollReconciliationDto>(
              `/workspaces/${workspaceId}/payroll/lines/${p.id}/${path}`
            )
      onChange(out)
      setNotice(done)
      return true
    } catch (e) {
      setActionError((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }
  const link = (p: PayLineDto, item: { target: string; id: string; title: string }) =>
    act(p, 'link', { target: item.target, id: item.id }, 'post', `Linked the pay to ${item.title}.`)
  const action = data.can.change
    ? (p: PayLineDto) => {
        if (p.state === 'matched') return null
        if (p.state === 'not-funded')
          return (
            <Button
              size="sm"
              kind="ghost"
              disabled={busy === p.id}
              onClick={() =>
                void act(p, 'not-funded', undefined, 'del', 'Took back "not grant-funded".')
              }
            >
              Take back
            </Button>
          )
        const options = fits(p)
        const value = chosen[p.id] ?? ''
        return (
          <span className="flex flex-wrap items-center gap-2">
            {p.state === 'guessed' && p.item && (
              <Button
                size="sm"
                kind="navy"
                disabled={busy === p.id}
                onClick={() => void link(p, p.item!)}
              >
                Confirm
              </Button>
            )}
            {options.length > 0 && (
              <>
                <select
                  className={`${inputClass} aud-input-sm`}
                  aria-label={`Link the pay on ${p.fileName} to an item`}
                  value={value}
                  onChange={(e) => setChosen({ ...chosen, [p.id]: e.target.value })}
                >
                  <option value="">Link to…</option>
                  {options.map((i) => (
                    <option key={keyOf(i)} value={keyOf(i)}>
                      {i.engagementName}: {i.title} ({money(i.amount)})
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  kind="navy"
                  disabled={!value || busy === p.id}
                  onClick={() =>
                    void link(
                      p,
                      options.find((i) => keyOf(i) === value)!
                    )
                  }
                >
                  Link
                </Button>
              </>
            )}
            <Button
              size="sm"
              kind="ghost"
              disabled={busy === p.id}
              onClick={() => {
                setWhy('')
                setWhyError(null)
                setActionError(null)
                setMarking(p)
              }}
            >
              Not grant-funded
            </Button>
          </span>
        )
      }
    : undefined
  const pays = payrollRows(data, d.months ?? [])
  const spent = expenseRows(d.expenses, d.months ?? [])
  const reports = new Map(
    (d.cards ?? []).map((c) => [c.engagementId, c.reportId] as [string, string])
  )
  // Each grid's count under the filter, on its tab; a filter with rows in the other grid alone shows that one.
  const shown = <R extends ExpenseRow | PayRow>(rows: R[]) =>
    rows.filter((x) => (!d.filter || x.tone === d.filter) && (!d.only || d.only.has(x))).length
  const counts: Record<Grid, number> = { expenses: shown(spent), payroll: shown(pays) }
  const other: Grid = d.grid === 'expenses' ? 'payroll' : 'expenses'
  const at = (d.filter || d.only) && !counts[d.grid] && counts[other] ? other : d.grid
  const tab = (g: Grid, words: string) => (
    <button type="button" role="tab" aria-selected={at === g} onClick={() => d.onGrid(g)}>
      {words}
      <em>{counts[g]}</em>
    </button>
  )
  return (
    <div className="grid gap-5">
      <ReconcileTiles counts={toneCounts(spent, pays)} filter={d.filter} onFilter={d.onFilter} />
      {d.rowNotice?.tone === 'ok' && (
        <Notice tone="ok" fade>
          {d.rowNotice.text}
        </Notice>
      )}
      {d.rowNotice?.tone === 'danger' && <ErrorNote message={d.rowNotice.text} />}
      <div className="mv-gridhead !mb-0" id="wpd-tabs">
        <div className="mv-tabs" role="tablist" aria-label="Charges">
          {tab('expenses', 'Expenses & Proof')}
          {tab('payroll', 'Payroll & Proof')}
        </div>
      </div>
      <div hidden={at !== 'expenses'}>
        <ExpensesGrid
          workspaceId={workspaceId}
          onExpenses={d.onExpenses}
          data={d.expenses}
          months={d.months}
          edit={d.edit}
          rows={spent}
          filter={d.filter}
          onFilter={d.onFilter}
          colors={d.colors}
          reports={reports}
          onOpen={d.onOpenExpenses}
          only={d.only}
        />
      </div>
      <LineCapNotes files={data.filesOverLineCap} />
      {!marking && <ErrorNote message={actionError} />}
      {notice && (
        <Notice tone="ok" fade>
          {notice}
        </Notice>
      )}
      <div hidden={at !== 'payroll'}>
        <PayrollGrid
          workspaceId={workspaceId}
          data={data}
          months={d.months ?? []}
          edit={d.edit}
          rows={pays}
          filter={d.filter}
          onFilter={d.onFilter}
          colors={d.colors}
          reports={reports}
          action={action}
          only={d.only}
        />
      </div>
      {marking && (
        <Modal
          title="Not grant-funded"
          onClose={() => {
            setMarking(null)
            setActionError(null)
          }}
        >
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault()
              const reason = why.trim()
              if (!reason) return setWhyError('Say why this pay is not grant-funded')
              if (reason.length > 500) return setWhyError('At most 500 characters')
              setWhyError(null)
              if (
                await act(
                  marking,
                  'not-funded',
                  { reason },
                  'post',
                  'Marked the pay not grant-funded.'
                )
              )
                setMarking(null)
            }}
          >
            <ErrorNote message={actionError} />
            <p className="aud-mono text-sm">{marking.mark?.text ?? marking.fileName}</p>
            <Field
              label="Why it is not grant-funded"
              required
              error={whyError}
              hint="For example: paid from general funds."
            >
              <textarea
                className={inputClass}
                rows={2}
                maxLength={500}
                value={why}
                onChange={(e) => setWhy(e.target.value)}
              />
            </Field>
            <div className="aud-actions justify-end">
              <Button
                kind="ghost"
                onClick={() => {
                  setMarking(null)
                  setActionError(null)
                }}
              >
                Cancel
              </Button>
              <Button kind="navy" type="submit" disabled={busy === marking.id}>
                Mark not grant-funded
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
