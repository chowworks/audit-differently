// Shared vocabulary for the API and the web app. Statuses and kinds are strings (not database enums) so
// adding one needs no migration; the allowed values are listed here once.

import type { AwardTerms, CostRule, SpendingKind } from './rule-sets'
import type { AwardFunder } from './funders'

// ── Monthly financial report lines ──────────────────────────────────────────
// The seven lines of the agency's monthly financial report, in the order they appear on the form.

export const REPORT_LINES = [
  'staff-salaries',
  'staff-fringe',
  'program-costs',
  'participant-wages',
  'participant-fringes',
  'wex',
  'indirect',
] as const
export type ReportLine = (typeof REPORT_LINES)[number]

export const REPORT_LINE_LABELS: Record<ReportLine, string> = {
  'staff-salaries': 'Staff Salaries',
  'staff-fringe': 'Staff Fringe Benefits',
  'program-costs': 'Program Costs',
  'participant-wages': 'Participant Wages',
  'participant-fringes': 'Participant Fringes',
  wex: 'WEX',
  indirect: 'Indirect for Parent Org.',
}

/** Lines the form marks "Work Experience for 9130" (the federal financial report). */
export const WEX_REPORT_LINES: ReadonlySet<ReportLine> = new Set([
  'participant-wages',
  'participant-fringes',
  'wex',
])

/** Lines whose proof is a timesheet and a payroll register rather than an invoice. */
export const PAYROLL_REPORT_LINES: ReadonlySet<ReportLine> = new Set([
  'staff-salaries',
  'staff-fringe',
  'participant-wages',
  'participant-fringes',
  'wex',
])

// ── Budget lines ─────────────────────────────────────────────────────────────
// An engagement's approved budget is its own list of budget lines (BudgetLine), each on one line of the funder's
// monthly report above.

/**
 * The payroll the match proves, as it lands on the budget (owner's decision, 2026-10-20, #22): each kind on the one
 * budget line of the engagement that holds it, ticked on that line.
 */
export const PAYROLL_BUDGET_KINDS = [
  'staff-pay',
  'staff-taxes',
  'participant-pay',
  'participant-taxes',
] as const
export type PayrollBudgetKind = (typeof PAYROLL_BUDGET_KINDS)[number]
export const PAYROLL_BUDGET_KIND_LABELS: Record<PayrollBudgetKind, string> = {
  'staff-pay': 'Staff pay',
  'staff-taxes': 'Staff taxes and benefits',
  'participant-pay': 'Participant pay',
  'participant-taxes': 'Participant taxes',
}

/** Which report lines take each payroll kind when nothing was ticked yet, first choice first (migration 20261020000100). */
export const PAYROLL_BUDGET_DEFAULTS: Record<PayrollBudgetKind, ReportLine[]> = {
  'staff-pay': ['staff-salaries'],
  'staff-taxes': ['staff-fringe', 'staff-salaries'],
  'participant-pay': ['wex', 'participant-wages'],
  'participant-taxes': ['participant-fringes', 'wex', 'participant-wages'],
}

/** The payroll each of an engagement's lines holds by default: each kind on its first-choice line, in the lines' order. */
export function payrollDefaults(lines: { reportLine: string }[]): PayrollBudgetKind[][] {
  const out = lines.map((): PayrollBudgetKind[] => [])
  for (const kind of PAYROLL_BUDGET_KINDS)
    for (const want of PAYROLL_BUDGET_DEFAULTS[kind]) {
      const at = lines.findIndex((l) => l.reportLine === want)
      if (at >= 0) {
        out[at]!.push(kind)
        break
      }
    }
  return out
}

/** A budget line as a choice (the import's mapping): `key` is the line's id. */
export interface BudgetOption {
  key: string
  label: string
  reportLine: ReportLine
}

/**
 * What a budget change answers: the engagement, and the closed and submitted months it put back to draft (a closed one
 * sent back, a submitted one reopened), whose closing is approved again and which are sent again.
 */
export interface BudgetChange extends EngagementDetail {
  backToDraft: { id: string; period: string; was: 'closed' | 'submitted' }[]
}

/**
 * The budget file's columns, in order (GitHub issue #98; owner's decisions, 2026-11-27): the template has them, and an
 * uploaded file is read by them. The report line column takes the line's name as the screen shows it
 * (REPORT_LINE_LABELS). Every cell is required but the note; an amount of $0 is written 0.
 */
export const BUDGET_FILE_COLUMNS = [
  'Budget line',
  'Monthly report line',
  'Approved amount',
  'Note',
] as const

/**
 * What Save does with a line of the file: `new` adds it, `change` changes the budget line of the same name in place,
 * `same` leaves it as it is.
 */
export type BudgetFileAction = 'new' | 'change' | 'same'

/** A budget line read from an uploaded file: `row` is its row in the file. */
export interface BudgetFileRow {
  row: number
  name: string
  reportLine: ReportLine
  amount: number
  narrative: string | null
  action: BudgetFileAction
}

/**
 * An uploaded budget file, checked against the current budget and not saved: its lines and what Save does with each,
 * the current lines Save removes (the file leaves them out), and every problem. A problem with a row has its row
 * number; one with the budget (a line with spending that the file leaves out) has none. The file replaces the whole
 * budget, so Save takes it only with no problem: the person corrects the file and uploads it again.
 */
export interface BudgetFileDto {
  rows: BudgetFileRow[]
  removed: string[]
  problems: { row: number | null; reason: string }[]
}

/** What an upload saved: the lines it added, changed and removed. */
export interface BudgetUploadChange extends BudgetChange {
  added: number
  changed: number
  removed: number
}

/** A budget file uploaded earlier (the budget history): the newest is the current budget's. */
export interface BudgetFileVersionDto {
  id: string
  fileName: string
  uploadedAt: string
  uploadedByEmail: string
  lineCount: number
  current: boolean
}

// ── Payroll budget line items (owner's decisions, 2026-11-27, #138) ──────────
// Which budget line holds each kind of payroll from the match. The workspace lists, per kind, the budget line NAMES that
// hold it (no order: any of them is that kind's line), or says "Not linked to a Budget Line Item"; an engagement may have its own
// entry (one of its lines, or Not linked to a Budget Line Item), which wins. Kept on the QuickBooks names table as the list 'payroll'.

/** One entry: a kind of payroll to a budget line's name, or nowhere (null: Not linked to a Budget Line Item). */
export interface PayrollRollupEntry {
  kind: PayrollBudgetKind
  /** null: one of the workspace's entries (several names per kind); otherwise that engagement's own (one). */
  engagementId: string | null
  budgetLineName: string | null
}

/** A row's key on the list: the kind, and for a workspace name, the name as lines compare. */
export const payrollRowKey = (kind: PayrollBudgetKind, lineName?: string | null) =>
  lineName ? `${kind}|${lineKey(lineName)}` : kind

/**
 * Where an engagement's kind of payroll lands, and why (owner's decisions, 2026-11-27; only the list decides, nothing
 * fixed in code, 2026-11-28):
 * - `own`: the engagement's own entry (its line, or none for Not linked to a Budget Line Item);
 * - `nowhere`: the workspace says Not linked to a Budget Line Item;
 * - `list`: exactly one of its lines has a listed name;
 * - `unclear`: two listed names, or none. It lands on no line until
 *   someone chooses one of `choices` (an engagement entry), and its months can't be closed or submitted meanwhile.
 */
export interface PayrollPlace<L> {
  line: L | null
  by: 'own' | 'nowhere' | 'list' | 'unclear'
  /** For `unclear`: the listed lines it could be (none: it has none of the listed names). */
  choices: L[]
}

export function payrollPlace<L extends { name: string; reportLine: string }>(
  kind: PayrollBudgetKind,
  engagementId: string,
  entries: Pick<PayrollRollupEntry, 'kind' | 'engagementId' | 'budgetLineName'>[],
  lines: L[]
): PayrollPlace<L> {
  const byName = (name: string) => lines.find((l) => lineKey(l.name) === lineKey(name)) ?? null
  const own = entries.find((e) => e.kind === kind && e.engagementId === engagementId)
  if (own) {
    if (!own.budgetLineName) return { line: null, by: 'own', choices: [] }
    const line = byName(own.budgetLineName)
    // Its own line gone (removed): asked again.
    return line ? { line, by: 'own', choices: [] } : { line: null, by: 'unclear', choices: [] }
  }
  const every = entries.filter((e) => e.kind === kind && e.engagementId === null)
  if (every.some((e) => !e.budgetLineName)) return { line: null, by: 'nowhere', choices: [] }
  const listed = new Set(every.map((e) => lineKey(e.budgetLineName!)))
  const hits = lines.filter((l) => listed.has(lineKey(l.name)))
  if (hits.length === 1) return { line: hits[0]!, by: 'list', choices: [] }
  if (hits.length > 1) return { line: null, by: 'unclear', choices: hits }
  return { line: null, by: 'unclear', choices: [] }
}

/** The line that holds a kind of an engagement's payroll, or none (Not linked to a Budget Line Item, or not chosen yet). */
export function payrollHolder<L extends { name: string; reportLine: string }>(
  kind: PayrollBudgetKind,
  engagementId: string,
  entries: Pick<PayrollRollupEntry, 'kind' | 'engagementId' | 'budgetLineName'>[],
  lines: L[]
): L | null {
  return payrollPlace(kind, engagementId, entries, lines).line
}

export interface PayrollRollupDto {
  entries: PayrollRollupEntry[]
  engagements: {
    id: string
    name: string
    lines: { name: string; reportLine: ReportLine }[]
  }[]
}

/**
 * A kind's entries saved as a whole: the workspace's names (null: Not linked to a Budget Line Item; none listed: every
 * engagement without its own is unclear), and each engagement's own (none: as the workspace says).
 */
export interface PayrollRollupInput {
  every: string[] | null
  own: { engagementId: string; budgetLineName: string | null }[]
}

/** What saving a kind would change, before Save. */
export interface PayrollRollupPreviewDto {
  /** Each engagement whose line changes. */
  changes: {
    engagementId: string
    name: string
    from: string | null
    to: string | null
    /** Its closed and submitted months, which go back to draft. */
    backToDraft: { period: string; was: 'closed' | 'submitted' }[]
  }[]
  /** Each engagement with no own entry whose line would be unclear: Save waits for a choice for each. */
  unclear: { engagementId: string; name: string; choices: string[] }[]
}

/** What saving a kind answers: the list, and the months each changed engagement put back to draft. */
export interface PayrollRollupSaved extends PayrollRollupDto {
  backToDraft: { engagementName: string; period: string; was: 'closed' | 'submitted' }[]
}

// ── QuickBooks names (owner's decision, 2026-11-27, #132) ────────────────────
// One list on the workspace says which budget line each QuickBooks account or category goes to, read by Import
// transactions and Month End Close alike. A name points at a budget line's name (so it carries to every engagement with
// a line of that name) or is Unallowable; an engagement may override a name for itself.

/** The kinds of list a name is on: QuickBooks names, the payroll rollup (#138), whose names are the payroll kinds, and
 * the kind of spending a QuickBooks name is (#116). */
export const LINE_ALIAS_LISTS = ['quickbooks', 'payroll', 'spending'] as const
export type LineAliasList = (typeof LINE_ALIAS_LISTS)[number]

/** The most names a workspace keeps, overrides included. */
export const MAX_LINE_ALIASES = 2000

/**
 * A budget line's name as lines compare (owner's decision, 2026-11-27): case and surrounding spaces aside, punctuation
 * kept, so "Program Costs" and "Program-Costs" are two lines. The database's unique index on a line's name says the same.
 */
export const lineKey = (name: string) => name.trim().toLowerCase()

/**
 * A QuickBooks name as the list compares it: case, spacing and punctuation aside, nothing stripped ("60901 Rent
 * Expense" and "60901 rent expense" are one name; "Rent Expense" is another).
 */
export const aliasKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export interface LineAliasDto {
  id: string
  /** The QuickBooks account or category, as written. */
  name: string
  /** Null: the workspace's own entry. Set: this engagement's override. */
  engagementId: string | null
  /** The budget line's name it goes to; null when Unallowable. */
  budgetLineName: string | null
  unallowable: boolean
}

/** What a person adds or changes: a name and where it goes (a budget line's name, or Unallowable). */
export interface LineAliasInput {
  name?: string
  engagementId?: string | null
  budgetLineName?: string | null
  unallowable?: boolean
}

/**
 * One row of the workspace page's list as it is edited: a name and where it maps to, for every engagement (null) or for
 * the engagements ticked, saved as one entry per engagement. `ids` are the entries the row stood for; an empty
 * `engagementIds` removes them all.
 */
export interface LineAliasGroupInput {
  ids: string[]
  name: string
  engagementIds: string[] | null
  budgetLineName: string | null
  unallowable: boolean
}

/** The list as the workspace page shows it, with each engagement's budget line names to point at. */
export interface LineAliasesDto {
  aliases: LineAliasDto[]
  engagements: { id: string; name: string; budgetLines: string[] }[]
}

/**
 * The kinds of spending people chose for QuickBooks names (#116), and the accounts on expenses whose kind is not known
 * yet: neither their name says one nor has anyone chosen. A name not here is read by `kindFromName`.
 */
export interface SpendingKindsDto {
  chosen: { name: string; kind: string; by: string | null; at: string }[]
  /** Accounts on the workspace's expenses whose kind is not known, with how many expenses each has. */
  unknown: { name: string; expenses: number }[]
  /** After a save: the months checked again, and how many of those could not be (they keep their old checks). */
  rechecked?: { months: number; failed: number }
}

/** What choosing a kind for a name changes, worked out by the same code that saves it: the months checked again. */
export interface SpendingKindPreview {
  name: string
  expenses: number
  months: {
    engagementId: string
    engagement: string
    period: string
    status: string
    expenses: number
  }[]
}

/** An existing name a new one may be the same as ("Is it the same as one of these?"), and where it goes. */
export interface AliasSuggestion {
  name: string
  budgetLineName: string | null
  unallowable: boolean
}

/** Words that say little about which account a name is. */
const ALIAS_FILLER = new Set(['and', 'the', 'of', 'for', 'expense', 'expenses', 'cost', 'costs'])

/** How alike two QuickBooks names are, 0 to 1, by their words (a shared account number counts most). */
export function aliasLikeness(a: string, b: string): number {
  const words = (s: string) =>
    new Set(
      aliasKey(s)
        .split(' ')
        .filter((w) => w && !ALIAS_FILLER.has(w))
    )
  const x = words(a)
  const y = words(b)
  if (!x.size || !y.size) return 0
  const numberOf = (w: Set<string>) => [...w].find((t) => /^\d{3,}$/.test(t))
  const n = numberOf(x)
  if (n && n === numberOf(y)) return 1
  const shared = [...x].filter((w) => y.has(w)).length
  return shared / new Set([...x, ...y]).size
}

/**
 * "Is it the same as one of these?" for a name not on the list (owner's decision, 2026-11-27): the workspace's names
 * missing from this file first (an account renamed in QuickBooks leaves its old name unseen), then the names most
 * alike, at most three, each only when it looks like this one at all.
 */
export function suggestAliases(
  name: string,
  aliases: Pick<LineAliasDto, 'name' | 'engagementId' | 'budgetLineName' | 'unallowable'>[],
  inFile: Iterable<string> = [],
  engagementId: string | null = null
): AliasSuggestion[] {
  const seen = new Set([...inFile].map(aliasKey))
  const key = aliasKey(name)
  // Where a name goes on this engagement: its own override first, as the lookup reads it.
  const here = (a: (typeof aliases)[number]) =>
    (engagementId &&
      aliases.find(
        (o) => o.engagementId === engagementId && aliasKey(o.name) === aliasKey(a.name)
      )) ||
    a
  return (
    aliases
      // The workspace's names, and this engagement's own where the workspace has none of that name.
      .filter(
        (a) =>
          aliasKey(a.name) !== key &&
          (a.engagementId === null ||
            (!!engagementId &&
              a.engagementId === engagementId &&
              !aliases.some(
                (w) => w.engagementId === null && aliasKey(w.name) === aliasKey(a.name)
              )))
      )
      .map((a) => ({ a, like: aliasLikeness(name, a.name), missing: !seen.has(aliasKey(a.name)) }))
      .filter((s) => s.like >= 0.25)
      .sort((p, q) => Number(q.missing) - Number(p.missing) || q.like - p.like)
      .slice(0, 3)
      .map(({ a }) => {
        const t = here(a)
        return { name: a.name, budgetLineName: t.budgetLineName, unallowable: t.unallowable }
      })
  )
}

/** What a file of the account mapping folder added to the list. */
export interface LineAliasesMergeDto extends LineAliasesDto {
  added: number
  /** Accounts the file names that were already on the list as it says. */
  same: number
  /** The file's engagement, when it says which: its blank and differing rows became that engagement's overrides. */
  engagementName: string | null
  /** Accounts left blank in a file of no known engagement: not added. */
  skipped: number
}

// ── Expenses and documents ──────────────────────────────────────────────────

export const ALLOCATION_TYPES = ['direct', 'payroll', 'usage', 'books'] as const
export type AllocationType = (typeof ALLOCATION_TYPES)[number]
/** How the expense form and the access log name each allocation type. */
export const ALLOCATION_TYPE_LABELS: Record<AllocationType, string> = {
  direct: 'Direct (all of it)',
  payroll: 'Shared, by payroll hours',
  usage: 'Shared, by usage',
  books: 'Shared, as the books allocate it',
}

/**
 * Whether an item's proof opens as that item's own copy (owner's decision, 2026-12-29: the pay stub's note page is the
 * model): a payroll proof, highlighted for it alone; and a shared cost's receipt or payment proof, which shows the whole
 * bill, so its copy opens with a note of this line's share.
 */
export const opensAsOwnCopy = (
  kind: string,
  purpose: string,
  allocationType?: AllocationType | null
) =>
  (PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(kind) ||
  (!!allocationType &&
    allocationType !== 'direct' &&
    (purpose === 'invoice' || purpose === 'payment'))

/** Whether this proof's own copy opens with a note page or sheet: a split pay stub, or a shared cost's receipt or payment. */
export const copyOpensWithNote = (
  kind: string,
  purpose: string,
  item: { allocationType?: AllocationType | null; payrollSplit?: unknown }
) =>
  (kind === 'paystub' && !!item.payrollSplit) ||
  (!!item.allocationType &&
    item.allocationType !== 'direct' &&
    (purpose === 'invoice' || purpose === 'payment'))

const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/**
 * How an item's own copy is served: a picture becomes a PDF (the note its first page) and a CSV a spreadsheet (the
 * note its first sheet, its rows highlighted); the rest keep their type. The stored file is never changed.
 */
export function ownCopyFile<F extends { fileName: string; contentType: string }>(f: F): F {
  const to =
    f.contentType === 'image/png' || f.contentType === 'image/jpeg'
      ? { type: 'application/pdf', ext: '.pdf' }
      : f.contentType === 'text/csv'
        ? { type: SHEET_TYPE, ext: '.xlsx' }
        : null
  return to
    ? { ...f, contentType: to.type, fileName: f.fileName.replace(/(\.[^.]+)?$/, to.ext) }
    : f
}

export const DOCUMENT_KINDS = [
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
  'paystub',
  'payroll-details',
  'enrollment-form',
  'eligibility-record',
  'proposal',
  'award-letter',
  'budget-narrative',
  'budget-approval',
  // A change to the contract, usually to its budget (#93): what optional AI reads into a budget modification, and
  // what the modification keeps as its proof.
  'contract-modification',
  'contract',
  'mou',
  'signed-report',
  'audit-letter',
  'other',
] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

/** A document kind in plain words, as the access log says it. */
export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  invoice: 'invoice',
  receipt: 'receipt',
  'purchase-order': 'purchase order',
  'bank-statement': 'bank statement',
  'card-statement': 'card statement',
  'eft-confirmation': 'EFT confirmation',
  'cancelled-check': 'cancelled check',
  'allocation-calculation': 'allocation worksheet',
  'payroll-register': 'payroll register',
  timesheet: 'timesheet',
  paystub: 'pay stub',
  'payroll-details': 'payroll details',
  'enrollment-form': 'enrollment form',
  'eligibility-record': 'eligibility record',
  proposal: 'proposal',
  'award-letter': 'award letter',
  'budget-narrative': 'budget narrative',
  'budget-approval': 'funder budget approval',
  'contract-modification': 'contract modification',
  contract: 'contract',
  mou: 'MOU',
  'signed-report': 'signed report',
  'audit-letter': 'letter to the auditors',
  other: 'document',
}

/**
 * How a document may be served (CLAUDE.md, "Data rules"). 'personal' documents identify a participant: they
 * get the shortest signed URLs, open in the app's viewer, every read logged, and are visible to fewer roles
 * (`personalRolesFor`).
 */
export type DocumentSensitivity = 'financial' | 'personal'

export const DOCUMENT_SENSITIVITY: Record<DocumentKind, DocumentSensitivity> = {
  invoice: 'financial',
  receipt: 'financial',
  'purchase-order': 'financial',
  'bank-statement': 'financial',
  'card-statement': 'financial',
  'eft-confirmation': 'financial',
  'cancelled-check': 'financial',
  'allocation-calculation': 'financial',
  'payroll-register': 'financial',
  timesheet: 'financial',
  paystub: 'personal',
  'payroll-details': 'personal',
  'enrollment-form': 'personal',
  'eligibility-record': 'personal',
  proposal: 'financial',
  'award-letter': 'financial',
  'budget-narrative': 'financial',
  'budget-approval': 'financial',
  'contract-modification': 'financial',
  contract: 'financial',
  mou: 'financial',
  'signed-report': 'financial',
  'audit-letter': 'financial',
  other: 'financial',
}

/**
 * The kinds that are a month's ledger proof (receipts, invoices, proof of payment, allocation and payroll records).
 * Filed under a month, they are added, replaced or removed only while that month is a draft; the signed report and
 * every other kind stay open in any status.
 */
export const MONTH_PROOF_KINDS = [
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
  'paystub',
  'payroll-details',
] as const satisfies readonly DocumentKind[]

/** Why a document is attached to an expense or a work-experience payment. */
export const DOCUMENT_PURPOSES = [
  'invoice',
  'payment',
  'allocation',
  'timesheet',
  'register',
  'other',
] as const
export type DocumentPurpose = (typeof DOCUMENT_PURPOSES)[number]
/** How the funder's monitoring review names each kind of proof. */
export const DOCUMENT_PURPOSE_LABELS: Record<DocumentPurpose, string> = {
  invoice: 'Invoice',
  payment: 'Evidence of payment',
  allocation: 'Allocation worksheet',
  timesheet: 'Timesheet',
  register: 'Payroll register',
  other: 'Other',
}

/**
 * The items of a participant's eligibility file, as the agency's own WIOA eligibility checklist names them.
 * A ParticipantDocument's purpose is one of these. 'self-attestation' stands in for a missing source document
 * until the real one arrives.
 */
export const ELIGIBILITY_ITEMS = [
  'enrollment-form',
  'proof-of-age',
  'right-to-work',
  'school-status',
  'income-eligibility',
  'barrier-statement',
  'iss-plan',
  'objective-assessment',
  'self-attestation',
] as const
export type EligibilityItem = (typeof ELIGIBILITY_ITEMS)[number]

export const ELIGIBILITY_ITEM_LABELS: Record<EligibilityItem, string> = {
  'enrollment-form': 'Enrollment form',
  'proof-of-age': 'Proof of age (birth certificate or state ID)',
  'right-to-work': 'Right to work (Social Security card or passport)',
  'school-status': 'School status (transcript or report card)',
  'income-eligibility': 'Income eligibility (benefit letter or household income)',
  'barrier-statement': 'Barrier statement',
  'iss-plan': 'Individual service strategy, signed',
  'objective-assessment': 'Objective assessment summary',
  'self-attestation': 'Self-attestation (temporary)',
}

/** The items a participant with work-experience pay must have on file before the month can be submitted. */
export const REQUIRED_ELIGIBILITY_ITEMS: readonly EligibilityItem[] = [
  'enrollment-form',
  'proof-of-age',
  'right-to-work',
  'school-status',
  'income-eligibility',
]

/** One item of a participant's file, as this program's checklist names it. */
export interface EligibilityItemDef {
  key: string
  label: string
  required: boolean
}
/** The checklist an engagement starts with; its owners edit it per program. */
export const DEFAULT_ELIGIBILITY_ITEMS: EligibilityItemDef[] = ELIGIBILITY_ITEMS.map((k) => ({
  key: k,
  label: ELIGIBILITY_ITEM_LABELS[k],
  required: (REQUIRED_ELIGIBILITY_ITEMS as readonly string[]).includes(k),
}))
export const ALLOWED_UPLOAD_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/csv': 'csv',
}
/** The kinds a CSV may be uploaded as: the payroll company's journals, job reports and per-person exports. */
export const CSV_DOCUMENT_KINDS = ['timesheet', 'payroll-register', 'payroll-details'] as const

// ── Reports, checks, roles ──────────────────────────────────────────────────

/**
 * A month's report: a draft while the ledger is kept, `closed` once the month-end closing is approved (the
 * company's own sign-off, before anything goes to the funder), `submitted` once it is sent to the funder.
 */
export const REPORT_STATUSES = ['draft', 'closed', 'submitted'] as const
export type ReportStatus = (typeof REPORT_STATUSES)[number]
export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  draft: 'draft',
  closed: 'closing approved',
  submitted: 'submitted',
}

/**
 * A budget modification (#93): a funder-approved change to an engagement's approved budget. A `draft` counts
 * nowhere until it is `saved`; saving needs the funder's approval document attached. A saved modification is
 * append-only — to change the budget again, add another modification.
 */
export const BUDGET_MODIFICATION_STATUSES = ['draft', 'saved'] as const
export type BudgetModificationStatus = (typeof BUDGET_MODIFICATION_STATUSES)[number]

/** A change to an existing budget line in a modification (#93): a signed delta (+ raises, − lowers). */
export interface BudgetModificationLineInput {
  budgetLineId: string
  delta: number
}

/** A new budget line added by a modification (#93): created at approved $0 when the modification is saved, with the delta its current amount. */
export interface BudgetModificationNewLineInput {
  name: string
  reportLine: ReportLine
  delta: number
}

/** Create or replace a budget-modification draft (#93). */
export interface BudgetModificationInput {
  /** The date the funder approved the change, YYYY-MM-DD. */
  effectiveDate: string
  description: string
  /** The funder's approval document; required to save, optional on a draft. */
  documentId?: string | null
  lines: BudgetModificationLineInput[]
  newLines?: BudgetModificationNewLineInput[]
}

/** One line of a budget modification as shown (#93). */
export interface BudgetModificationLineDto {
  /** The budget line it changes; null on a draft's new line, which saving creates. */
  budgetLineId: string | null
  lineName: string
  /** A draft's new line: the monthly report line it will be on. Null on a line of the budget. */
  newReportLine: ReportLine | null
  delta: number
}

/** A budget modification as shown (#93): its lines, the funder's document, and the net change. */
export interface BudgetModificationDto {
  id: string
  /** YYYY-MM-DD */
  effectiveDate: string
  description: string
  status: BudgetModificationStatus
  /** When it was saved, or null while a draft. */
  savedAt: string | null
  createdByEmail: string
  /** The funder's approval document, or null while a draft without one. */
  document: { id: string; fileName: string } | null
  lines: BudgetModificationLineDto[]
  /** The net of its line deltas. */
  total: number
}

/**
 * The engagement that already uses a contract number in its workspace (#196): the New engagement page says so beside
 * the field, and Create's refusal carries it as `inUse`.
 */
export interface EngagementInUse {
  id: string
  name: string
  funder: string | null
}

/** "Youth Jobs 2025 (Riverbend Workforce Board) already uses this contract number" (#196): the page and the API alike. */
export const inUseWords = (e: EngagementInUse) =>
  `${e.name}${e.funder ? ` (${e.funder})` : ''} already uses this contract number`

/**
 * Where an engagement is in its life: proposed (nothing awarded yet), awarded, active (contract signed, months running),
 * closed, or lost (a proposal not funded, marked by a person, #89). The rest follow the award's facts.
 */
export const ENGAGEMENT_STATUSES = ['proposed', 'awarded', 'active', 'closed', 'lost'] as const
export type EngagementStatus = (typeof ENGAGEMENT_STATUSES)[number]

/**
 * An award's optional grace period (#92): days before its start date and after its end date, 0 to the system setting each
 * (owner's decisions, 2026-12-10). It only widens the dates a transaction, receipt or proof may carry and still be
 * the award's; it never adds a month or moves the contract's dates (months, reports, due dates and the funder's form
 * keep the contract's own).
 */
// The longest grace period is a system setting ('max-grace-days', SYSTEM_SETTINGS; Chow, 2026-12-29).

/** The award's dates as an engagement holds them: YYYY-MM-DD (or a full ISO time), and its grace period in days. */
export interface AwardDates {
  periodStart?: string | null
  periodEnd?: string | null
  graceBefore?: number | null
  graceAfter?: number | null
}

/** "1 day", "90 days". */
export const graceWords = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/** The day `n` days from `day` (YYYY-MM-DD). */
export function shiftDays(day: string, n: number): string {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Months from `from` to `to` (YYYY-MM), both counted. */
export const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5, 7)) -
  Number(from.slice(5, 7)) +
  1

/** What an award's dates give: its start and end periods and month count, and the dates its grace period allows (#92). */
export interface AwardWindow {
  /** The award's own dates and months, YYYY-MM-DD and YYYY-MM: the only months it has. */
  start: string
  end: string
  startPeriod: string
  endPeriod: string
  months: number
  graceBefore: number
  graceAfter: number
  /** The dates a transaction may carry: the award's dates widened by the grace period (the same when it has none). */
  allowedStart: string
  allowedEnd: string
}

/** The award's window, or null until both dates are set. */
export function awardWindow(e: AwardDates): AwardWindow | null {
  if (!e.periodStart || !e.periodEnd) return null
  const start = e.periodStart.slice(0, 10)
  const end = e.periodEnd.slice(0, 10)
  const before = e.graceBefore ?? 0
  const after = e.graceAfter ?? 0
  return {
    start,
    end,
    startPeriod: start.slice(0, 7),
    endPeriod: end.slice(0, 7),
    months: monthsBetween(start.slice(0, 7), end.slice(0, 7)),
    graceBefore: before,
    graceAfter: after,
    allowedStart: before ? shiftDays(start, -before) : start,
    allowedEnd: after ? shiftDays(end, after) : end,
  }
}

/**
 * The month a transaction dated `day` (YYYY-MM-DD) is filed in (#92): its own month, or the contract's first or last
 * month when it falls in the grace period before the start or after the end (owner's decision, 2026-12-10). Null when
 * the date is outside the award's dates and its grace period.
 */
export function filingPeriod(w: AwardWindow, day: string): string | null {
  const d = day.slice(0, 10)
  if (d < w.allowedStart || d > w.allowedEnd) return null
  const p = d.slice(0, 7)
  return p < w.startPeriod ? w.startPeriod : p > w.endPeriod ? w.endPeriod : p
}

/**
 * The records an engagement keeps besides its financials, which every engagement keeps (the budget narrative,
 * the contract's dates and budget lines, the months, the audit package). A step left out shows greyed out as not
 * used and counts for nothing; a contract left out drops only the signed contract file from step 4.
 */
export const ENGAGEMENT_TRACKS = ['proposal', 'award-letter', 'contract'] as const
export type EngagementTrack = (typeof ENGAGEMENT_TRACKS)[number]
export const ENGAGEMENT_TRACK_LABELS: Record<EngagementTrack, string> = {
  proposal: 'Proposal',
  'award-letter': 'Award letter',
  contract: 'Signed contract',
}

export const CHECK_CODES = [
  'missing-invoice',
  'missing-proof-of-payment',
  'missing-allocation',
  'allocation-exceeds-total',
  'missing-timesheet',
  'missing-register',
  'budget-overrun',
  'date-outside-contract',
  'date-far-from-period',
  'indirect-as-direct',
  'duplicate-item',
  'late-submission',
  'unallowable-category',
  'proof-mismatch',
  'no-budget-line',
  'payroll-line-unclear',
  'payroll-not-linked',
  'payroll-rematch',
  'payroll-counted-twice',
  'bills-without-receipt',
  'bills-without-payment',
  // An expense the cost rules apply to, and one whose kind of spending is not known yet (#116).
  'cost-rule',
  'spending-kind-unknown',
  // Records checked against each other (#204): a receipt's amount and its ledger line, and a bill's shares.
  'receipt-amount',
  'shares-not-whole',
  // A budget line with no confirmed explanation on a closed month (#115).
  'line-not-explained',
] as const
export type CheckCode = (typeof CHECK_CODES)[number]

export type CheckSeverity = 'blocker' | 'attention' | 'info'
export type CheckSource = 'rule' | 'ai'
export type CheckStatus = 'open' | 'resolved' | 'waived'

export const ROLES = ['owner', 'bookkeeper', 'auditor'] as const
export type Role = (typeof ROLES)[number]
export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  bookkeeper: 'Bookkeeper',
  auditor: 'Auditor',
}
export const ROLE_HELP: Record<Role, string> = {
  owner:
    'Runs the workspace: people, lists, every engagement. Approves each month-end closing and signs the monthly report.',
  bookkeeper:
    'Records spending, attaches proof and submits the monthly report once an owner has approved the month and signed it.',
  auditor:
    'Reads the submitted months and the records they cite, personal records included, and changes nothing.',
}
/** Roles that may change records. An auditor reads. */
export const WRITE_ROLES: Role[] = ['owner', 'bookkeeper']

/** What a workspace tracks. An Engagement row is one of these kinds. */
export const ENGAGEMENT_KINDS = ['grant', 'contract', 'other'] as const
export type EngagementKind = (typeof ENGAGEMENT_KINDS)[number]

/**
 * The engagement header fields a document reader pulls from the award/contract/proposal to pre-fill a new
 * engagement (#113). Null for anything it could not read; the person confirms each on the review step.
 */
export interface AwardPrefillRead {
  name: string | null
  funder: string | null
  /** A contact name or email at the funder (the program or contract officer). */
  funderContact: string | null
  kind: EngagementKind | null
  /** The proposal or solicitation name or number. */
  solicitation: string | null
  /** The amount requested in the proposal. */
  requestedAmount: number | null
  /** The date the proposal was submitted, YYYY-MM-DD. */
  proposalSubmittedOn: string | null
  /** YYYY-MM-DD */
  awardedOn: string | null
  awardAmount: number | null
  number: string | null
  /** YYYY-MM-DD */
  periodStart: string | null
  /** YYYY-MM-DD */
  periodEnd: string | null
  /** Day of the month the monthly report is due, 1–28. */
  reportDueDay: number | null
  /** The indirect-cost rate or terms in words (e.g. "10% de minimis", or "none"). */
  indirectTerms: string | null
  /** Who monthly reports are submitted to — the funder's contract specialist, name and email. */
  reportTo: string | null
  /** The person who prepares and signs the report for the grantee organization. */
  preparerName: string | null
  /** The person authorized to sign for the grantee organization. */
  authorizerName: string | null
}

/** The fields a citation can point at: the keys of the header read (#113). */
export type AwardField = keyof AwardPrefillRead

/** Plain-words label for each field the reader fills, for the "not found" summary (#113). */
export const AWARD_FIELD_LABELS: Record<AwardField, string> = {
  name: 'Name',
  funder: 'Funder',
  funderContact: 'Funder contact',
  kind: 'Kind',
  solicitation: 'Proposal name',
  requestedAmount: 'Amount requested',
  proposalSubmittedOn: 'Proposal submitted on',
  awardedOn: 'Award date',
  awardAmount: 'Award amount',
  number: 'Contract or award number',
  periodStart: 'Start date',
  periodEnd: 'End date',
  reportDueDay: 'Monthly report due day',
  indirectTerms: 'Indirect cost terms',
  reportTo: 'Submitted to',
  preparerName: 'Prepared by',
  authorizerName: 'Authorized by',
}

/**
 * Where in an uploaded document a prefilled value was read (#113). The review viewer opens that file at `page`,
 * so the person can check the value against the source.
 */
export interface AwardCite {
  /** Index into AwardPrefillResult.documents — which uploaded file the value came from. */
  doc: number
  /** 1-based page the value sits on, or null when the reader could not place it (e.g. an image). */
  page: number | null
  /** The exact words read, shown beside the field. */
  quote: string | null
}

/**
 * One budget line drafted from a document (#113, A-05): a line the document names, mapped to a monthly report
 * line, with the amount read and where it came from. The person reviews and edits each before it is saved.
 */
export interface AwardBudgetLine {
  /** The line name as the document gives it; defaults to the report-line label when it names only a line. */
  name: string
  reportLine: ReportLine
  amount: number
  narrative: string | null
  cite: AwardCite | null
}

/** A budget row the reader could not place on a report line: listed for the person, never dropped (#113, A-05). */
export interface AwardBudgetUnplaced {
  text: string
  amount: number | null
  cite: AwardCite | null
}

/** The budget drafted from the documents (#113, A-05): lines to review and save, plus what could not be placed. */
export interface AwardBudgetDraft {
  lines: AwardBudgetLine[]
  unplaceable: AwardBudgetUnplaced[]
}

/**
 * A contract modification read with AI (#93): what it changes in the engagement's current budget, for the person to
 * check on the modification dialog before anything is saved. Every value is null or empty when it was not stated.
 */
export interface BudgetModificationRead {
  /** The date the funder approved or signed the modification, YYYY-MM-DD. */
  effectiveDate: string | null
  /** One sentence on what it changes, in the document's terms. */
  description: string | null
  /** A change to a line the engagement already has: its id and the signed change (+ raises, − lowers). */
  changes: { budgetLineId: string; delta: number; cite: AwardCite | null }[]
  /** A line it adds; the monthly report line is null when the reader could not place it (the person picks). */
  newLines: { name: string; reportLine: ReportLine | null; delta: number; cite: AwardCite | null }[]
  /** Budget changes it could not match to a line or read an amount for: listed for the person, never dropped. */
  unplaceable: AwardBudgetUnplaced[]
  /** Changes beyond the budget lines (a new end date, a new total award): shown, never applied. */
  otherChanges: { text: string; cite: AwardCite | null }[]
}

/** A budget line as the person approves it on the draft review, sent to save (#113, A-05). */
export interface AwardBudgetSaveRow {
  name: string
  reportLine: ReportLine
  amount: number
  narrative: string | null
}

/** What the prefill endpoint returns: each uploaded file's discerned kind, and the merged header fields (#113). */
export interface AwardPrefillResult {
  /** `noAnswer`: the AI gave no answer for some of it (down, a timeout), so what it says of this file is incomplete. */
  documents: { fileName: string; kind: DocumentKind | null; noAnswer?: boolean }[]
  fields: AwardPrefillRead
  /** Where each prefilled value was read from; a field is absent when it was not read. */
  sources: Partial<Record<AwardField, AwardCite>>
  /** Fields the reader filled but is not confident about: the review asks the person to double-check them (#113). */
  unsure: AwardField[]
  /** The budget drafted from the documents (A-05), or null when none was found. */
  budget: AwardBudgetDraft | null
  /**
   * Values the reader gave that are not usable (a due day of 31, an amount or date that is not one), as it wrote them,
   * with where it read them: kept out of `fields`, so a person sees them flagged rather than lost (#156). Only for a
   * field no document read a usable value for.
   */
  rejected?: Partial<Record<AwardField, AwardCite & { value: string }>>
  /** Shared rule sets suggested from the award or contract documents (#14); confirmed by a person before saving. */
  suggestedRuleSets?: string[]
  /** Award-specific terms (rule set 7) read from the documents (#14); confirmed by a person before saving. */
  suggestedAwardTerms?: AwardTerms | null
}
export const ENGAGEMENT_KIND_LABELS: Record<EngagementKind, string> = {
  grant: 'Grant',
  contract: 'Contract',
  other: 'Other',
}

// ── Tags ────────────────────────────────────────────────────────────────────
// Labels a workspace's owners keep (Workspace.tagTypes) and apply to engagements, expenses, payroll items and
// participants, e.g. a source of funds, or an age group. A record holds tags as `<type key>:<value key>`.

/**
 * The records a tag type may be applied to. 'payroll' is a participant's work-experience payment. An engagement's
 * tags are picked in the setup wizard and the Details modal, and its labels fill the printed form's "Source of funds".
 */
export const TAG_TARGETS = ['engagement', 'expense', 'payroll', 'participant'] as const
export type TagTarget = (typeof TAG_TARGETS)[number]
export const TAG_TARGET_LABELS: Record<TagTarget, string> = {
  engagement: 'Engagements',
  expense: 'Expenses',
  payroll: 'Payroll items',
  participant: 'Participants',
}

export interface TagValue {
  /** Never changes, so a rename keeps every record's tag. */
  key: string
  label: string
}

export interface TagType {
  key: string
  label: string
  appliesTo: TagTarget[]
  values: TagValue[]
}

/**
 * The tag types a new workspace starts with: fictional sources of funds, an ordinary type its owners rename, edit or
 * remove like any other.
 */
export const DEFAULT_TAG_TYPES: TagType[] = [
  {
    key: 'funding-source',
    label: 'Funding source',
    appliesTo: [...TAG_TARGETS],
    values: [
      { key: 'youth-workforce-fund', label: 'Youth Workforce Fund' },
      { key: 'adult-training-fund', label: 'Adult Training Fund' },
      { key: 'apprenticeship-readiness-fund', label: 'Apprenticeship Readiness Fund' },
      { key: 'employer-partnership-fund', label: 'Employer Partnership Fund' },
      { key: 'state-general-fund', label: 'State General Fund' },
    ],
  },
]

/** A tag's value in its own words, "Under 18"; a tag whose type or value has left the list shows as stored. */
export function tagValueLabel(types: TagType[], tag: string): string {
  const at = tag.indexOf(':')
  const type = types.find((t) => t.key === tag.slice(0, at))
  return type?.values.find((v) => v.key === tag.slice(at + 1))?.label ?? tag
}

/** A tag in words, "Age group: Under 18"; one whose type or value has left the list shows as stored. */
export function tagLabel(types: TagType[], tag: string): string {
  const at = tag.indexOf(':')
  const type = types.find((t) => t.key === tag.slice(0, at))
  const value = type?.values.find((v) => v.key === tag.slice(at + 1))
  return type && value ? `${type.label}: ${value.label}` : tag
}

// ── Custom fields ───────────────────────────────────────────────────────────
// Fields a workspace's owners add to its engagements (Workspace.customFields, GitHub issue #95): each with a name, a
// type, the kinds of engagement it applies to (the award class, for now: #91) and whether it is required. An
// engagement keeps one value per field (Engagement.customValues, keyed by the field's key).

export const CUSTOM_FIELD_TYPES = ['text', 'number', 'date', 'checkbox', 'list', 'multi'] as const
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number]
export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  checkbox: 'Checkbox',
  list: 'List, pick one',
  multi: 'List, pick several',
}

export interface CustomField {
  /** Never changes, so a rename keeps every engagement's value. */
  key: string
  label: string
  /** Fixed once the field is saved: a new type is a new field. */
  type: CustomFieldType
  /** The kinds of engagement that show it (at least one). */
  kinds: EngagementKind[]
  /** An engagement of those kinds can't be saved without a value. A checkbox is never required. */
  required: boolean
  /** A list's values (pick one or pick several); empty for the other types. */
  options: TagValue[]
  /** Shown on the Overview's engagement cards (#112); off unless an owner ticks it. The workspace page's table picks its own columns. */
  onOverview?: boolean
}

/**
 * A value as stored: text, a number, a day (YYYY-MM-DD), true for a ticked checkbox, a list value's key, or the keys
 * of a pick-several list's values (in the list's order).
 */
export type CustomValue = string | number | boolean | string[]
export type CustomValues = Record<string, CustomValue>

/**
 * Ready-made Custom Field blueprints (GitHub issue #112; owner's decisions, 2026-12-04): fields we ship that an owner may add
 * to their workspace. None is added until an owner picks one at the top of "Add Custom Workspace Field": it fills in
 * the form, the owner may change any of it, and once saved it is the workspace's own field like any other. Nothing in
 * the app reads a blueprint's value. A new blueprint is one entry here.
 */
export interface CustomFieldBlueprint {
  label: string
  type: CustomFieldType
  /** One line on what it is for, shown beside it. */
  about: string
  /** A list's values. */
  options: string[]
}
export const CUSTOM_FIELD_BLUEPRINTS: CustomFieldBlueprint[] = [
  {
    label: 'Payment method',
    type: 'list',
    about: 'How the funder pays the award. Recorded only: nothing is billed or drawn down.',
    options: ['Reimbursement', 'Drawdown', 'Invoiced'],
  },
]
/** The blueprints a workspace has no field of the same name for. */
export const unusedBlueprints = (fields: CustomField[]) =>
  CUSTOM_FIELD_BLUEPRINTS.filter(
    (s) => !fields.some((f) => f.label.trim().toLowerCase() === s.label.toLowerCase())
  )

/** The fields an engagement of `kind` shows, in the owners' order. */
export const customFieldsFor = (fields: CustomField[], kind: EngagementKind) =>
  fields.filter((f) => f.kinds.includes(kind))

/** Whether an engagement has a value for the field (a checkbox has one when ticked). */
export const hasCustomValue = (v: CustomValue | null | undefined) =>
  v !== undefined &&
  v !== null &&
  !(typeof v === 'string' && v.trim() === '') &&
  v !== false &&
  !(Array.isArray(v) && v.length === 0)

/** The required fields of `kind` an engagement's values leave empty. */
export const missingCustomFields = (
  fields: CustomField[],
  kind: EngagementKind,
  values: CustomValues
) => customFieldsFor(fields, kind).filter((f) => f.required && !hasCustomValue(values[f.key]))

/** A value in the screen's words: "Yes" for a ticked checkbox, a list value's name, a day as 2026-10-01; '' for none. */
export function customValueText(field: CustomField, v: CustomValue | null | undefined): string {
  if (!hasCustomValue(v)) return ''
  if (field.type === 'checkbox') return 'Yes'
  if (field.type === 'list') return field.options.find((o) => o.key === v)?.label ?? ''
  if (field.type === 'multi')
    return field.options
      .filter((o) => Array.isArray(v) && v.includes(o.key))
      .map((o) => o.label)
      .join(', ')
  // Every digit it was saved with: the default would round 1.23456 to 1.235, a fixed number of decimals 1e-21 to 0.
  if (field.type === 'number')
    return Number(v).toLocaleString('en-US', { maximumSignificantDigits: 21 })
  return String(v)
}

/** Roles that may open a 'personal' document. A bookkeeper attaches them; they do not read them back. */
export const PERSONAL_DOCUMENT_ROLES: ReadonlySet<Role> = new Set(['owner', 'auditor'])

/**
 * Roles that may open one personal document of this kind. A pay stub is the one exception: bookkeepers open pay stubs
 * too, since they keep payroll and already see the stubs in the payroll system (owner's decision, 2026-10-16).
 * Eligibility records and enrollment forms stay with owners and auditors.
 */
/** The personal payroll files every member opens (pay stubs, owner's decision 2026-10-16; payroll details, #22). */
export const PAYROLL_PERSONAL_KINDS: readonly string[] = ['paystub', 'payroll-details']

export const personalRolesFor = (kind: string): ReadonlySet<Role> =>
  PAYROLL_PERSONAL_KINDS.includes(kind)
    ? new Set<Role>(['owner', 'bookkeeper', 'auditor'])
    : PERSONAL_DOCUMENT_ROLES

/** What a contact-form message is about. The contact page's `?topic=` picks one; anything else is 'question'. */
export const CONTACT_TOPICS = [
  'demo',
  'question',
  'broken-link',
  'privacy',
  'account',
  'other',
] as const
export type ContactTopic = (typeof CONTACT_TOPICS)[number]
export const CONTACT_TOPIC_LABELS: Record<ContactTopic, string> = {
  demo: 'Book a demo',
  question: 'A general question',
  'broken-link': 'A broken link or missing page',
  privacy: 'Privacy or my data',
  account: 'My account or signing in',
  other: 'Something else',
}
/**
 * The address a contact message is about (the 404 page's `?page=`): a path only, never a query string or
 * hash, which can carry tokens. Checked the same way by the form and the API.
 */
export const CONTACT_PAGE_MAX = 300
export const CONTACT_PAGE_PATTERN = /^\/[^\s?#]*$/

// ── API shapes ──────────────────────────────────────────────────────────────

export interface Me {
  userId: string
  /** The version of the Terms now in force: the fingerprint of their wording, computed by the API. */
  termsVersion: string
  /** Whether this person has accepted that version; the app shows nothing else until they have. */
  termsAccepted: boolean
  /** True when they accepted an older version but not the current one: the prompt says the Terms were updated. */
  termsPreviouslyAccepted: boolean
  /** featuredDemo: the full demo workspace, marked "Full demo". */
  memberships: { workspaceId: string; workspaceName: string; role: Role; featuredDemo?: boolean }[]
}

export interface Health {
  status: 'ok'
  timestamp: string
  version: string
  environment: string
}

/**
 * What apps/api/scripts/deploy-dev.sh deployed to a test system (GET /api/health/deploy), read from the git checkout
 * it uploaded. `changedFiles` counts uncommitted and untracked files that went up with it (0: exactly `commit`);
 * `pushed` is false when no remote branch the deployer's machine knows of holds `commit`. Never set in production.
 */
export interface DeployStamp {
  /** Branch name, or "detached" when HEAD was not on a branch. */
  branch: string
  commit: string
  changedFiles: number
  pushed: boolean
  deployedAt: string
  /** The deployer's git user.name. */
  deployedBy: string
}

export interface DeployInfo {
  environment: string
  stamp: DeployStamp | null
}

// ── API shapes: what the API returns and the web app renders ────────────────

export interface DocumentDto {
  id: string
  kind: DocumentKind
  sensitivity: DocumentSensitivity
  fileName: string
  contentType: string
  size: number
  period: string | null
  uploadedAt: string
  /** A workspace file (the owner's Month End Close upload), on no one engagement; only ever set true. */
  workspace?: true
}

/**
 * How a person's pay (or employer taxes and benefits) in one run is charged across programs, as payroll details charge
 * it, with the hours each program's time report row shows: why a payroll line is less than the pay stub shows.
 */
export interface PayrollSplitDto {
  /** pay: the person's pay itself; taxes: the employer's taxes and benefits on it. */
  kind: 'pay' | 'taxes'
  /**
   * Payroll named no program for this pay and the person is on several engagements: it is split by their hours on each,
   * from the time report or as the owner typed them (owner's decision, 2026-12-30). Left out for a split payroll names.
   */
  byHours?: 'time-report' | 'typed'
  /** The person, as the line names them. */
  who: string
  /** The run's pay period, yyyy-mm-dd. */
  start: string | null
  end: string
  /** One row per program; `mine` on the line's own. Hours null on every row when the time report does not show them. */
  rows: { program: string; hours: number | null; amount: number; mine: boolean }[]
}

export interface AttachedDocument<P extends string = string> {
  purpose: P
  document: DocumentDto
  /** On a payroll item's bank statement: the line it was paid on, marked on the page. */
  mark?: StatementMark | null
  /** On a payroll proof: the exact words highlighted for this item (migration 20261016001400); none on older links. */
  marks?: StatementMark[]
}

export interface ExpenseInput {
  itemNumber: string
  /** YYYY-MM-DD */
  date: string
  vendor: string
  memo?: string | null
  account?: string | null
  totalCost: number
  allocatedAmount: number
  allocationType: AllocationType
  allocationNote?: string | null
  /** The engagement's budget line it is spent against; its form line follows from it. */
  budgetLineId: string | null
  /** Tags from the workspace's list (`<type key>:<value key>`). */
  tags?: string[]
}

export interface ExpenseDto extends ExpenseInput {
  id: string
  /** The funder's form line, from the budget line (as it was, for an expense still without one). */
  reportLine: ReportLine
  /** The budget line's name; null while the expense has none ("needs a budget line"). */
  budgetLineName: string | null
  memo: string | null
  account: string | null
  allocationNote: string | null
  tags: string[]
  documents: AttachedDocument<DocumentPurpose>[]
  /** Written by the payroll match from payroll details: payroll, proved like a payroll line whatever its budget line. */
  fromPayroll: boolean
  /**
   * A staff payroll line whose person's pay in the run is charged to several programs: the run's split, by program.
   * Its pay stub opens with a note of it first. Null on any other line.
   */
  payrollSplit?: PayrollSplitDto | null
  /**
   * A books' payroll transaction and its kind (imported as payroll, or marked on the month): it counts on the budget
   * only until the payroll match covers that kind of payroll on the month. Null: an ordinary line.
   */
  payrollKind: PayrollBudgetKind | null
  /**
   * Whether it counts on the budget now: false for a books' payroll transaction the match has covered, and for one
   * excluded from the grant.
   */
  counts: boolean
  /**
   * Excluded from the grant on its cost rule check (#116): the organization pays for it. Owners and bookkeepers see it
   * on the month at $0 charged; it counts nowhere, and an auditor never gets it.
   */
  excludedFromGrant: boolean
  /**
   * Written by the month's expenses from the books (the zip's accounting export): a bill, proved by its invoice and
   * payment, whatever its budget line (a payroll fee on Fringe is no one's pay).
   */
  fromBooks?: boolean
}

/**
 * A payroll line: on a payroll line of the funder's form, or written by the payroll match (on Program Costs, say). A
 * line from the books' expenses is a bill on whatever line it is.
 */
export const isPayrollLine = (e: {
  reportLine: string
  fromPayroll?: boolean
  payrollKind?: string | null
  fromBooks?: boolean
}) =>
  (PAYROLL_REPORT_LINES.has(e.reportLine as ReportLine) && e.fromBooks !== true) ||
  e.fromPayroll === true ||
  !!e.payrollKind

/**
 * The shared rule sets an engagement follows (#116; owner's decision, 2026-12-24): its own list when it keeps one,
 * which replaces the workspace's, else the workspace's. Award terms stay on the engagement and win over either.
 */
export const ruleSetsOf = (
  engagement: { ruleSets: string[]; ownRuleSets: boolean },
  workspace: { ruleSets: string[] }
): string[] => (engagement.ownRuleSets ? engagement.ruleSets : workspace.ruleSets)

/** Configuration Data's Rule sets card (#116): the workspace's rule sets and which engagements follow them. */
export interface WorkspaceRuleSetsDto {
  ruleSets: string[]
  /** Owners change them; a bookkeeper reads them. */
  canEdit: boolean
  engagements: { id: string; name: string; own: boolean; ruleSets: string[] }[]
  /** After a save: the months checked again, and how many of those could not be (they keep their old checks). */
  rechecked?: { months: number; failed: number }
}

/** What saving the workspace's rule sets checks again, worked out by the code that saves (#116). */
export interface WorkspaceRuleSetsPreview {
  /** The engagements that follow the workspace's rule sets, with how many months each has. */
  engagements: { id: string; name: string; months: number }[]
  /** The engagements with their own list, which the change doesn't reach. */
  own: { id: string; name: string }[]
}

/**
 * An expense the cost rules (#116) never look at: payroll, or any row on a pay line (staff salaries and fringe,
 * participant wages and fringe, WEX), the books' own included. Pay is proved by the payroll match, and no cost rule
 * (consultants, travel, equipment...) is about it. The month's checks and the "kind not known" list both use this.
 */
export const outsideCostRules = (e: {
  reportLine: string
  fromPayroll?: boolean
  payrollKey?: string | null
  payrollKind?: string | null
}) =>
  PAYROLL_REPORT_LINES.has(e.reportLine as ReportLine) ||
  e.fromPayroll === true ||
  !!e.payrollKey ||
  !!e.payrollKind

/**
 * The checks a person decides, Keep it or Exclude it with a reason (Fixed it, before Fix the data), and whose decision
 * stays on file (#116), the cross-checks among them (#204). Exclude it takes the expense off the grant: the organization
 * pays for it (`Expense.excludedFromGrant`).
 */
export const DECIDED_CHECK_CODES: readonly CheckCode[] = [
  'cost-rule',
  'receipt-amount',
  'duplicate-item',
  'shares-not-whole',
]
/**
 * The checks that compare records with each other (#204). Each keeps the records it compared, and opens a dialog that
 * links each one.
 */
export const CROSS_CHECK_CODES: readonly CheckCode[] = [
  'receipt-amount',
  'duplicate-item',
  'shares-not-whole',
]
/** Those that can be about expenses on other months: the same check shows on each, and one decision answers them all. */
export const CROSS_MONTH_CHECK_CODES: readonly CheckCode[] = ['duplicate-item', 'shares-not-whole']
/** What each is called where its decision is logged: "Kept the charged twice check on expense 2134". */
export const CHECK_DECISION_NAMES: Partial<Record<CheckCode, string>> = {
  'cost-rule': 'cost rule',
  'receipt-amount': 'receipt amount',
  'duplicate-item': 'charged twice',
  'shares-not-whole': 'shares of a bill',
}

/** An expense a cross-check compared (#204), wherever it is in the workspace, with what it needs to be linked. */
export interface CheckRecordExpense {
  id: string
  itemNumber: string
  vendor: string
  /** YYYY-MM-DD */
  date: string
  totalCost: number
  allocatedAmount: number
  allocationType: AllocationType
  engagementId: string
  engagementName: string
  reportId: string
  /** YYYY-MM */
  period: string
  /** Its share of the bill, for a shares check: its amount, plus the parts of bills dropped for want of proof. */
  share?: number
}

/** A receipt or invoice a cross-check compared: its file, and the amount read from it. */
export interface CheckRecordDocument {
  id: string
  fileName: string
  /** Read from the file (or typed by a person); null: not read. */
  amount: number | null
  readBy: string | null
  /** The ledger amount it was compared with: the expense's total, or its bill's on a books line. */
  ledger?: number
}

/** A share in whole percent, or to a tenth when it isn't whole (95%, 99.5%), and never 100% when it isn't: 99.99%. */
export const sharePercent = (part: number, whole: number) => {
  if (!whole) return '0%'
  let p = Math.round((part / whole) * 1000) / 10
  if (p === 100 && Math.abs(part - whole) >= 0.005) p = Math.round((part / whole) * 10000) / 100
  return `${p}%`
}

/** The records a cross-check compared (#204), kept on the check so its dialog links each one. */
export interface CheckRecordsDto {
  expenses: CheckRecordExpense[]
  documents: CheckRecordDocument[]
  /** A duplicate: found by the same file, or by the same vendor, amount and date. */
  how?: 'file' | 'same'
  /** A shares check: the whole bill, and what the shares add up to. */
  total?: number
  shares?: number
}
// Cleared is no person's decision: the check stopped applying by itself (Fix the data), and its row keeps the green chip.
export const CHECK_DECISIONS = ['keep', 'fix', 'exclude', 'cleared'] as const
export type CheckDecision = (typeof CHECK_DECISIONS)[number]
export const CHECK_DECISION_LABELS: Record<CheckDecision, string> = {
  keep: 'Kept',
  fix: 'Fixed',
  exclude: 'Excluded from the grant',
  cleared: 'Cleared',
}
/**
 * The decisions a person can make now: Keep it and Exclude it, each with its reason. Fixed it is no longer one (owner's
 * review of #245): Fix the data saves nothing, and the warning clears only when the check finds the rule no longer
 * applies. Decisions saved as Fixed before stay on file as they were.
 */
export const CHOOSABLE_DECISIONS: readonly CheckDecision[] = ['keep', 'exclude']
/** The decisions that change the expense, so only on a draft month: a locked month's expenses can't be changed. */
export const DRAFT_ONLY_DECISIONS: readonly CheckDecision[] = ['fix', 'exclude']
/** The longest comment on a decision. */
export const DECISION_COMMENT_MAX = 1000

/** A decided check as the month shows it: on its expense's row, never counted as a check to look at. */
export interface CheckDecisionDto {
  checkId: string
  expenseId: string | null
  code: CheckCode
  decision: CheckDecision
  comment: string
  /** Who decided, by email. */
  by: string | null
  at: string
  /** A cost rule check's rules, for its dialog beside the decision. */
  cost?: CheckCostDto
  /** A cross-check's records (#204), for its dialog beside the decision. */
  records?: CheckRecordsDto
}

/** What a cost rule check's dialog shows (#116): the expense's kind of spending and every rule that applies to it. */
/** An expense whose award waives what a regulation asks of its kind (#116): the green "Allowed by the award" note. */
export interface AwardAllowedDto {
  expenseId: string
  notes: string[]
}

export interface CheckCostDto {
  kind: SpendingKind
  /** Chosen on Map Financial Categories, or read from the QuickBooks name. */
  kindBy: 'chosen' | 'name'
  /** The QuickBooks name it was read from; null for a typed expense read by its budget line. */
  account: string | null
  rules: CostRule[]
  /** Approvals the award waives for this kind: the green "Allowed by the award" note. */
  waived: CostRule[]
  /** The regulations the award's own terms replace for this kind, shown beside them and never counted. */
  overridden?: CostRule[]
}

export interface CheckDto {
  id: string
  code: CheckCode
  severity: CheckSeverity
  source: CheckSource
  message: string
  status: CheckStatus
  expenseId: string | null
  participantId: string | null
  wexPaymentId: string | null
  /** A cost rule check's rules (#116), for its dialog. */
  cost?: CheckCostDto
  /** The records a cross-check compared (#204), for its dialog. */
  records?: CheckRecordsDto
  /** What a decided check is about (#204): sent back with the decision, so it answers this finding and no other. */
  subject?: string | null
}

/** One of the engagement's budget lines in a month: approved, spent before, spent this month, and what is left. */
export interface BudgetLineRow {
  id: string
  name: string
  reportLine: ReportLine
  budget: number
  previouslyBilled: number
  billedThisPeriod: number
  cumulative: number
  remaining: number
}

/**
 * Burn rate and forecast (#97; owner's decisions, 2026-12-14 and 2026-12-28). A line's burn rate is what it spent in
 * the closed and submitted months divided by how many there are: a month half entered would drag it down. What an open
 * month has charged still counts as spent, and the forecast takes that month as what is charged or a usual month,
 * whichever is higher; every month after it goes on at the burn rate. Never shown to an auditor, and it never changes a budget.
 */
export const FORECAST_MIN_MONTHS = 2

/** One transaction behind a budget line's spending in a counted month: an expense, or a month's participants' pay. */
export interface ForecastTransaction {
  key: string
  kind: 'expense' | 'participant-pay'
  reportId: string
  period: string
  itemNumber: string | null
  date: string
  vendor: string
  description: string
  budgetLineId: string | null
  amount: number
  /** How many files prove it. */
  files: number
  /** Payroll: a staff payroll line, a books' payroll row, or the participants' pay. */
  payroll: boolean
}

export interface ForecastLineData {
  id: string
  name: string
  reportLine: ReportLine
  /** The approved amount, saved modifications included. */
  budget: number
  /** Spent in each counted month, in the order of `counted`. */
  byMonth: number[]
  /** Charged so far in each open month, in the order of `open`. */
  openByMonth?: number[]
  /** Its spend plan (#233), scaled to the approved amount; null or absent: its forecast runs at its burn rate. */
  plan?: SpendPlanData | null
}

/**
 * A budget line's spend plan (#233): what the team expects to spend in each month of the award, set in its popup on the
 * Budget tab. Saved, it replaces the line's forecast: spent so far plus what the plan expects in each month still to
 * come. It may leave money unspent or run over: the forecast says so. It changes only the Budget tab and the burn rate.
 */
export interface SpendPlanData {
  /** Every month of the award, 'YYYY-MM', oldest first. */
  months: string[]
  /** What the plan expects spent in each of `months`, to the cent. */
  amounts: number[]
  /** The approved amount (or the award's months) changed since it was saved, and each month grew or shrank with it. */
  scaled: boolean
  savedAt: string
  /** The staff email of who saved it. */
  savedBy: string
}

/** A dragged point of a spend plan moves by this much (owner's decision, #233). */
export const SPEND_PLAN_STEP = 100

/** What the plan expected spent by the end of `period`, that month included. */
export function planToDate(
  plan: Pick<SpendPlanData, 'months' | 'amounts'>,
  period: string
): number {
  return cents(plan.months.reduce((t, m, i) => (m <= period ? t + plan.amounts[i] : t), 0))
}

/** The award's months, 'YYYY-MM', oldest first: none when it has no dates or ends before it starts. */
function awardMonths(periodStart: string, periodEnd: string): string[] {
  const start = periodStart.slice(0, 7)
  const n = monthsBetween(start, periodEnd.slice(0, 7))
  return n > 0 ? Array.from({ length: n }, (_, i) => addMonths(start, i)) : []
}

/**
 * Where a line with no plan starts (#233): the approved amount spread evenly over the award's months, to the cent, the
 * cents left over on the last month. The closed months keep these amounts until a plan is saved.
 */
export function evenPlan(periodStart: string, periodEnd: string, budget: number): number[] {
  const months = awardMonths(periodStart, periodEnd)
  if (!months.length) return []
  const each = Math.floor((budget / months.length) * 100) / 100
  const amounts = months.map(() => each)
  amounts[amounts.length - 1] = cents(budget - each * (months.length - 1))
  return amounts
}

/**
 * A saved plan over the award as it is today (#233): its months inside the award, each grown or shrunk by as much as
 * the approved amount changed since it was saved, so the plan keeps its shape against the new amount. A month the award
 * gained since is planned at $0. Null when it plans nothing inside the award.
 */
export function scalePlan(
  saved: Record<string, number>,
  savedTotal: number,
  periodStart: string,
  periodEnd: string,
  budget: number
): Pick<SpendPlanData, 'months' | 'amounts' | 'scaled'> | null {
  const months = awardMonths(periodStart, periodEnd)
  if (!months.length) return null
  const raw = months.map((m) => Math.max(0, Number(saved[m]) || 0))
  if (raw.every((v) => v <= 0)) return null
  const factor = savedTotal > 0 ? budget / savedTotal : 1
  const scaled =
    cents(savedTotal) !== cents(budget) ||
    Object.keys(saved).some((m) => !months.includes(m) && Number(saved[m]) > 0) ||
    // Months the award gained since it was saved: planned at $0 until someone saves it again.
    months.some((m) => !(m in saved))
  return { months, amounts: raw.map((v) => cents(v * factor)), scaled }
}

/**
 * Why a plan can't be saved (#233), or null: one amount for each month of the award, none negative, to the cent, and
 * the closed months (through `lastCounted`) exactly as `locked` has them: what the plan already said for them. A plan
 * may total more or less than the approved amount: the forecast says it will run over or leave money unspent.
 */
export function spendPlanProblem(
  amounts: Record<string, number>,
  periodStart: string,
  periodEnd: string,
  locked?: { lastCounted: string | null; amounts: number[] }
): string | null {
  const list = awardMonths(periodStart, periodEnd)
  if (!list.length) return 'The award needs its start and end dates before a plan can be set.'
  const months = new Set(list)
  for (const [m, v] of Object.entries(amounts)) {
    if (!months.has(m)) return `${m} is not a month of the award.`
    if (typeof v !== 'number' || !Number.isFinite(v)) return `The amount for ${m} is not a number.`
    if (v < 0) return 'No month can be less than $0.'
    if (cents(v) !== v) return `The amount for ${m} has more than two decimals.`
  }
  const last = locked?.lastCounted
  if (locked && last) {
    const changed = list.find(
      (m, i) => m <= last && cents(Number(amounts[m]) || 0) !== cents(locked.amounts[i] ?? 0)
    )
    if (changed)
      return 'A closed month changed meanwhile. Open the plan again: closed months keep what the plan said for them.'
  }
  return null
}

/** What the forecast page reads: the counted months, each line's spending in them, and the transactions behind it. */
export interface ForecastData {
  engagement: {
    id: string
    name: string
    workspaceId: string
    workspaceName: string
    periodStart: string | null
    periodEnd: string | null
  }
  /** The closed and submitted months, 'YYYY-MM', oldest first. */
  counted: string[]
  /** The months still open (drafts), 'YYYY-MM', oldest first. */
  open?: string[]
  lines: ForecastLineData[]
  transactions: ForecastTransaction[]
  /** Each line's explanation for the latest counted month (#115); null when no month is counted. */
  explain: ExplanationMonth | null
}

/** One budget line's explanation for a counted month (#115). */
export interface LineExplanation {
  budgetLineId: string
  /** null: nothing written for this month yet. The page then offers the app's draft (`draftExplanation`). */
  text: string | null
  confirmedAt: string | null
  /** The staff email of who confirmed it. */
  confirmedBy: string | null
}

/**
 * The latest counted month's explanations, one per budget line (#115). Written once the month is closed; a submitted
 * month's stay as printed on its form. Confirmed ones print in Section III, Comments, of that month's funder form.
 */
export interface ExplanationMonth {
  reportId: string
  /** 'YYYY-MM' */
  period: string
  /** Closed and not submitted: explanations can be written and confirmed. */
  editable: boolean
  lines: LineExplanation[]
}

/** The longest explanation a line takes, in characters (the table's CHECK). */
export const EXPLANATION_MAX = 2000

/**
 * How much of the award an even pace would have spent by the end of `period`, 0 to 1: the months from the start to
 * `period`, both counted, over the award's months.
 */
export function evenPaceShare(periodStart: string, periodEnd: string, period: string): number {
  const total = monthsBetween(periodStart.slice(0, 7), periodEnd.slice(0, 7))
  if (total <= 0) return 0
  return Math.min(1, Math.max(0, monthsBetween(periodStart.slice(0, 7), period) / total))
}

const MONTH_WORDS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
/** 'YYYY-MM' as 'February 2026'. */
const monthWords = (period: string) =>
  `${MONTH_WORDS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`
/** Whole dollars, as a sentence on the form says them: $1,234. */
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
/** A gap as a sentence says it: whole dollars, or cents when it is under a dollar (never "$0 over the plan"). */
const gapWords = (n: number) => (Math.round(n) === 0 ? `$${n.toFixed(2)}` : usd(n))

/** 'a', 'a and b', 'a, b and c'. */
const listOf = (items: string[]) =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

/**
 * The app's draft of a budget line's explanation for the latest counted month (#115): one sentence, how far the line is
 * from the plan (its spend plan, #233, else the approved amount spread evenly over the award's months) and what caused
 * it. On plan only to the cent (owner's decision, 2026-12-29: no band). "$1,844 over the plan
 * because of September payroll: 3 pay runs. The other months had 2." It never repeats what the bar already shows. No AI:
 * nothing leaves the app, and a person confirms or edits it before it prints. Null when there is nothing to say.
 */
export function draftExplanation(
  d: Pick<ForecastData, 'engagement' | 'counted' | 'transactions'>,
  line: {
    id: string
    name: string
    budget: number
    byMonth: number[]
    plan?: Pick<SpendPlanData, 'months' | 'amounts'> | null
  }
): string | null {
  const start = d.engagement.periodStart?.slice(0, 7)
  const end = d.engagement.periodEnd?.slice(0, 7)
  const last = d.counted[d.counted.length - 1]
  if (!start || !end || !last || line.budget <= 0) return null
  const total = monthsBetween(start, end)
  if (total <= 0) return null
  const perMonth = line.budget / total
  const spent = line.byMonth.reduce((t, v) => t + v, 0)
  const expected = line.plan
    ? planToDate(line.plan, last)
    : line.budget * evenPaceShare(start, end, last)
  const diff = cents(spent - expected)
  if (diff === 0) return 'On plan to date.'
  const rows = d.transactions.filter((t) => t.budgetLineId === line.id)

  if (diff < 0) {
    // A month with no rows at all: one whose charges a refund netted to nothing still had spending.
    const quiet = d.counted.filter((p) => !rows.some((t) => t.period === p)).map(monthWords)
    if (quiet.length)
      return `${gapWords(-diff)} under the plan because there was no spending in ${listOf(quiet)}.`
    return line.plan
      ? `${gapWords(-diff)} under the plan because ${usd(spent)} was spent by ${monthWords(last)}, and the plan expected ${usd(expected)}.`
      : `${gapWords(-diff)} under the plan because spending is ${usd(spent / monthsBetween(start, last))} a month, and the plan is ${usd(perMonth)} a month.`
  }

  // Past its whole approved amount: over budget, not only over the plan.
  const over =
    spent > line.budget
      ? `${gapWords(spent - line.budget)} over budget`
      : `${gapWords(diff)} over the plan`
  // The month that spent the most past one month of the plan caused it.
  const top = d.counted
    .map((p, i) => ({ p, amount: line.byMonth[i] }))
    .sort((a, b) => b.amount - a.amount)[0]
  const inTop = rows.filter((t) => t.period === top.p)
  const pay = inTop.filter((t) => t.payroll)
  const payTotal = pay.reduce((t, r) => t + r.amount, 0)

  if (payTotal >= top.amount / 2) {
    // Payroll: more pay runs than the other months, else more pay.
    const runsIn = (p: string) =>
      new Set(
        rows.filter((t) => t.payroll && t.kind === 'expense' && t.period === p).map((t) => t.date)
      ).size
    const others = d.counted.filter((p) => p !== top.p)
    const runs = runsIn(top.p)
    const counts = others.map(runsIn)
    const usual = counts.length ? Math.max(...counts) : 0
    // "had 2" only when every other month had 2; else "at most 2".
    const had = counts.every((n) => n === usual) ? `${usual}` : `at most ${usual}`
    if (runs > usual && usual > 0)
      return `${over} because of ${monthWords(top.p)} payroll: ${runs} pay runs. The other months had ${had}.`
    const otherSpent = others.reduce((t, p) => t + line.byMonth[d.counted.indexOf(p)], 0)
    return others.length
      ? `${over} because ${monthWords(top.p)} payroll was ${usd(payTotal)}. The other months were ${usd(otherSpent / others.length)} on average.`
      : `${over} because ${monthWords(top.p)} payroll was ${usd(payTotal)}.`
  }

  // Purchases: the largest costs of that month, by what they were for.
  const largest = inTop
    .filter((t) => !t.payroll && t.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 2)
    .map((t) => `${t.description || t.vendor} (${usd(t.amount)})`)
  return largest.length
    ? `${over} because of ${listOf(largest)} in ${monthWords(top.p)}.`
    : `${over} because ${monthWords(top.p)} spending was ${usd(top.amount)}.`
}

/** over: projected past its approved amount; under: projected to leave money; ok: spends it all (owner's rule, 2026-12-15: no percent). */
export type ForecastStatus = 'over' | 'under' | 'ok' | 'none'

export interface ForecastResult {
  budget: number
  /** Everything charged so far, the open months included. */
  spent: number
  /** Spent a month, from the closed and submitted months; null when they spent nothing. */
  rate: number | null
  projected: number | null
  /** Approved less projected: negative when it runs out. */
  left: number | null
  /** The month the money runs out, 'YYYY-MM': already, when it is spent past its budget now. */
  runsOut: string | null
  status: ForecastStatus
}

/**
 * An award on a workspace's Budgets tab (#90): its approved budget and what each counted month spent on it, counted as the burn rate counts them (closed and submitted months, every budget line added up).
 */
export interface AwardFunds {
  engagementId: string
  name: string
  /** The funder's contract number, once there is one. */
  number: string | null
  /** Closed: its spending still shows, but it has no pace to keep. */
  closed: boolean
  periodStart: string | null
  periodEnd: string | null
  /** The approved budget, saved modifications included. */
  budget: number
  /** The closed and submitted months, 'YYYY-MM', oldest first. */
  counted: string[]
  /** What each counted month spent, in the order of `counted`. */
  spent: number[]
  /** The months still open, 'YYYY-MM', and what each has charged so far. */
  open?: string[]
  openSpent?: number[]
  /** Its budget lines over every month so far, the open ones included. */
  lines: { id: string; name: string; budget: number; spent: number }[]
  /**
   * Where it should be by the last counted month when a line has a spend plan (#233): each planned line's plan to date,
   * the others at an even pace. Null or absent: no line has a plan, so an even pace.
   */
  planned?: number | null
}

/** An engagement on the Overview's "Forecasts to watch": its whole award, and the line that runs out first. */
export interface ForecastWatch {
  engagementId: string
  name: string
  workspaceId: string
  notReady: 'no-dates' | 'too-few' | null
  counted: number
  total: ForecastResult
  firstOut: { name: string; runsOut: string } | null
  /** The line that would leave the largest share unspent, when one underspends: the award may not, as a whole. */
  firstUnder: { name: string; left: number } | null
}

/**
 * An amount to the cent: money added up in floating point is off by a hair (6,076.64 − 6,076.64 = −0.0000000001), and
 * a line spent to the cent must read as nothing left, not as over its budget.
 */
export function cents(n: number): number {
  return Math.round(n * 100) / 100 + 0
}

/** The month `n` months after a 'YYYY-MM' month. */
export function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number)
  const i = y * 12 + (m - 1) + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

/**
 * One budget line's (or the whole award's) forecast: `counted` months of spending, `monthsLeft` to go, and what the open
 * months have charged so far. An open month after the last counted one takes the place of a usual month when it has
 * charged more; an earlier one was never counted, so it is added as it stands. `expected` is a whole award's month, its
 * lines' own added up, so the award's forecast is the sum of its lines'. `perMonth`, when given, is what each month to
 * come expects in place of the usual month: a spend plan's month (#233), so the forecast is spent plus what the plan
 * still expects.
 */
export function forecastOf(
  budget: number,
  closed: number,
  counted: number,
  monthsLeft: number,
  lastCounted: string,
  open: { period: string; amount: number; expected?: number }[] = [],
  perMonth?: (month: string) => number
): ForecastResult {
  const spent = cents(open.reduce((t, m) => t + m.amount, closed))
  const hasPace = closed > 0 && counted > 0
  if (!hasPace && spent <= 0 && !perMonth)
    return {
      budget,
      spent,
      rate: null,
      projected: null,
      left: null,
      runsOut: null,
      status: 'none',
    }
  const rate = hasPace ? closed / counted : 0
  const before = open.filter((m) => m.period <= lastCounted)
  const after = new Map(
    open.filter((m) => m.period > lastCounted).map((m) => [m.period, m.expected ?? m.amount])
  )
  let total = before.reduce((t, m) => t + m.amount, closed)
  let runsOut: string | null = cents(total) >= budget ? lastCounted : null
  for (let k = 1; k <= Math.max(0, monthsLeft); k++) {
    const month = addMonths(lastCounted, k)
    total += Math.max(perMonth ? perMonth(month) : rate, after.get(month) ?? 0)
    if (!runsOut && cents(total) >= budget) runsOut = month
  }
  // Rounded to the cent before its sign is read: a line spent to the cent has nothing left, never a hair over.
  const left = cents(budget - total)
  // Over is over and under is under, to the cent: no percent and no threshold.
  const status: ForecastStatus = left < 0 ? 'over' : left > 0 ? 'under' : 'ok'
  return {
    budget,
    spent,
    rate: hasPace ? cents(rate) : null,
    projected: cents(total),
    left,
    runsOut: status === 'over' ? runsOut : null,
    status,
  }
}

export interface AwardForecast {
  /** Why there is no forecast: the award has no dates (or ends before it starts), or fewer than three counted months. */
  notReady: 'no-dates' | 'too-few' | null
  monthsTotal: number
  monthsLeft: number
  lines: (ForecastLineData & ForecastResult)[]
  total: ForecastResult
}

/** The whole award's forecast and each line's, from what the forecast page reads. */
export function awardForecast(
  d: Pick<ForecastData, 'engagement' | 'counted' | 'open' | 'lines'>
): AwardForecast {
  const start = d.engagement.periodStart?.slice(0, 7)
  const end = d.engagement.periodEnd?.slice(0, 7)
  const n = d.counted.length
  // With nothing counted yet, the forecast starts at the award's first month (#233 review): counted from the month
  // before it, so that first month is projected too.
  const last = d.counted[n - 1] ?? (start ? addMonths(start, -1) : '')
  // An award that ends before it starts has no period to forecast over: treated as having no dates.
  // monthsBetween counts both ends: the months after the last counted one are one fewer.
  const monthsTotal = start && end ? Math.max(0, monthsBetween(start, end)) : 0
  const monthsLeft = end && last ? Math.max(0, monthsBetween(last, end) - 1) : 0
  const notReady = !monthsTotal ? 'no-dates' : n < FORECAST_MIN_MONTHS ? 'too-few' : null
  const sum = (a: number[]) => a.reduce((t, v) => t + v, 0)
  const open = d.open ?? []
  const charged = (l: ForecastLineData, i: number) => l.openByMonth?.[i] ?? 0
  // A line with a spend plan expects its plan's month (#233); the others, their usual month.
  const planned = (l: ForecastLineData) => {
    if (!l.plan) return undefined
    const byMonth = new Map(l.plan.months.map((m, i) => [m, l.plan!.amounts[i]]))
    return (month: string) => byMonth.get(month) ?? 0
  }
  const usual = (l: ForecastLineData) => (n ? sum(l.byMonth) / n : 0)
  const expectOf = (l: ForecastLineData, month: string) => planned(l)?.(month) ?? usual(l)
  const anyPlan = d.lines.some((l) => l.plan)
  const lines = d.lines.map((l) => ({
    ...l,
    ...forecastOf(
      l.budget,
      sum(l.byMonth),
      n,
      monthsLeft,
      last,
      open.map((period, i) => ({ period, amount: charged(l, i) })),
      planned(l)
    ),
  }))
  const total = forecastOf(
    sum(d.lines.map((l) => l.budget)),
    sum(d.lines.map((l) => sum(l.byMonth))),
    n,
    monthsLeft,
    last,
    open.map((period, i) => ({
      period,
      amount: sum(d.lines.map((l) => charged(l, i))),
      // The unrounded pace, as each line's own forecast uses: rounded ones add up to a cent over.
      expected: sum(d.lines.map((l) => Math.max(expectOf(l, period), charged(l, i)))),
    })),
    // With a plan on any line, each month to come is its lines' own months added up, so the total stays their sum.
    anyPlan ? (month) => sum(d.lines.map((l) => expectOf(l, month))) : undefined
  )
  return { notReady, monthsTotal, monthsLeft, lines, total }
}

export interface LineRow {
  line: ReportLine
  label: string
  budget: number
  previouslyBilled: number
  billedThisPeriod: number
  cumulative: number
  remaining: number
}

export interface ParticipantDto {
  id: string
  participantId: string
  displayName: string
  enrollmentStatus: string
  currentStatus: string
  /** Personal data, like the rest of the row: the access log names the field, never the values. */
  tags: string[]
  /** `purpose` is a key of the engagement's eligibility checklist. */
  documents: AttachedDocument<string>[]
}

export interface WexPaymentInput {
  participantId: string
  /** YYYY-MM-DD */
  payPeriodStart: string
  payPeriodEnd: string
  hours?: number | null
  grossAmount: number
  tags?: string[]
}

export interface WexPaymentDto {
  id: string
  participantId: string
  participantName: string
  participantNumber: string
  payPeriodStart: string
  payPeriodEnd: string
  hours: number | null
  grossAmount: number
  tags: string[]
  documents: AttachedDocument<DocumentPurpose>[]
}

export interface ReportSummary {
  id: string
  period: string
  status: ReportStatus
  dueDate: string
  submittedAt: string | null
  /** When the month was last reopened to correct it; a signed copy counts only if uploaded after this. */
  lastReopenedAt: string | null
  /** What the month counts on the budget, participants' pay included. */
  billedThisPeriod: number
  expenseCount: number
  /** Its participants' payments, which a month may hold with no expense. */
  paymentCount: number
  /** Charges (or other things) to fix before the closing, each counted once however many checks it fails. */
  openBlockers: number
  /** The rest that only need a look. */
  openAttention: number
}

export interface EngagementSummary {
  id: string
  workspaceId: string
  workspaceName: string
  /** Its workspace is the full demo: marked "Full demo". */
  workspaceFeaturedDemo?: boolean
  kind: EngagementKind
  name: string
  funder: string | null
  /** The funder's contract number, once the contract exists. */
  number: string | null
  /** What an emailed receipt's subject names to pick this engagement. */
  code: string | null
  status: EngagementStatus
  /** The records kept besides the financials (ENGAGEMENT_TRACKS); the rest are not used. */
  tracks: EngagementTrack[]
  periodStart: string | null
  periodEnd: string | null
  /** The grace period (#92): how long before the start and after the end, each in its unit in which activity still counts; 0 for none. */
  graceBefore: number
  graceAfter: number
  requestedAmount: number | null
  awardAmount: number | null
  cumulativeBilled: number
  /** The day of the next month its monthly reports are due. */
  reportDueDay: number
  budgetLineCount: number
  reports: ReportSummary[]
  /** The engagement's own records (proposal, award letter, narrative, contract, signed monthly reports). */
  documents: DocumentDto[]
  /** Records that do not exist for this engagement, with the reason, by document kind. */
  waivers: Partial<Record<DocumentKind, string>>
  /** Participants enrolled, and how many have every required item of the eligibility checklist on file. */
  participantCount: number
  participantsComplete: number
  /** Its values of the workspace's custom fields, by field key. */
  customValues: CustomValues
  /** The workspace's custom fields, every kind's: a page shows those of the engagement's kind. */
  customFields: CustomField[]
  /** The shared rule sets that apply to this engagement (#14), ids from RULE_SETS: its own list or the workspace's. */
  ruleSets: string[]
  /** It keeps its own list of rule sets, which replaces the workspace's (#116). */
  ownRuleSets: boolean
  /** The workspace's rule sets, which the engagement follows unless it keeps its own (#116). */
  workspaceRuleSets: string[]
  /** The award's own terms (rule set 7, #14): waivers, caps, admin cost limit, reporting forms. */
  awardTerms: AwardTerms
}

export interface EngagementDetail extends EngagementSummary {
  /** How long its documents are kept, and whether that time is up (#238): the Danger zone says so. */
  retention: EngagementRetention
  /** Its funders, each with its share (#96); `funder` is their names in words. */
  funders: AwardFunder[]
  /** The most it may have, as a platform admin set it for every workspace. */
  maxFunders: number
  funderContact: string | null
  solicitation: string | null
  proposalSubmittedOn: string | null
  awardedOn: string | null
  /** The engagement's tags (`<type key>:<value key>`), of the types that apply to engagements: its sources of funds. */
  tags: string[]
  indirectTerms: string | null
  /** Reporting, as the funder's form names it. */
  reportTo: string | null
  submissionMethod: string | null
  preparerName: string | null
  preparerOrganization: string | null
  authorizerName: string | null
  authorizerOrganization: string | null
  /** This program's participant-file checklist (the defaults when none was set). */
  eligibilityItems: EligibilityItemDef[]
  budgetLines: {
    id: string
    /** The line as the contract's approved budget names it. */
    name: string
    reportLine: ReportLine
    /** The approved amount, as the contract states it; never changed by a modification (#93). */
    amount: number
    /** The net of every saved budget modification on this line (#93): what the funder approved raising or lowering it. */
    modifications: number
    /** The current (revised) budget: `amount` + `modifications`. Every check and view compares against this. */
    current: number
    narrative: string | null
    /** The payroll from the match it holds. */
    payroll: PayrollBudgetKind[]
    /** Whether any expense is spent against it: then it keeps its form line and is not removed. */
    hasSpending: boolean
    /** Charged to it to date, every month together. */
    spent: number
  }[]
  /** Names used for budget lines in the workspace's other engagements (and its old list), to suggest when adding one. */
  budgetNameSuggestions: string[]
  /** Every tag type of the workspace, for tagging the engagement and its participants. */
  tagTypes: TagType[]
  participants: ParticipantDto[]
  /** Owners and bookkeepers: may change the engagement, add months and participants. */
  canManage: boolean
  /** Whether this server can use AI at all (it has a key): the AI options are hidden when it cannot (#113). */
  aiAvailable: boolean
  /**
   * What to check on an engagement an email made (#156), each one plain sentence; null when it was made on screen or
   * someone marked it reviewed.
   */
  setupReview: SetupFlag[] | null
  /**
   * What the AI read from the emailed award documents that made it (#156), value by value; null when it was made on
   * screen. Owners and bookkeepers only (null for anyone else). Kept after the setup is marked reviewed.
   */
  emailedRead: EmailedReadValue[] | null
}

/** One value the AI read from emailed award documents (#156): where it came from, and whether it was used. */
export interface EmailedReadValue {
  field: AwardField
  /** As the AI read it: an amount, a YYYY-MM-DD date, a day of the month or words. */
  value: string | number
  /** The file it came from, by its name as filed on the engagement; null when the AI gave no source. */
  fileName: string | null
  /** The email's attachment it was read from (the provider's id), until that file is filed (#156). */
  attachmentId?: string
  /** The document filed from that attachment: its link opens this one, even when two files share a name. */
  documentId?: string
  page: number | null
  /** The document's own words it was read from. */
  quote: string | null
  /** The AI filled it but was not sure: check it. */
  unsure: boolean
  /** Read, but the screen would refuse it (an amount that is not one, an end before the start): not used. */
  dropped: boolean
}

/** One thing to check on an engagement an email made (#156). */
export interface SetupFlag {
  /** What is wrong and what to do, in one sentence: "No contract number was found. Add it in Details." */
  text: string
  /** The file it is about, when it is about one (its name as emailed). */
  fileName?: string
}

/**
 * The word that makes an email to the receipts address award documents (#156): a new engagement is made from them.
 * "New engagement" may be added but is not needed.
 */
export const AWARD_EMAIL_WORD = 'award'

/** A new or changed engagement. Everything but the kind, the name and the workspace may come later. */
export interface EngagementInput {
  workspaceId: string
  kind: EngagementKind
  name: string
  tracks?: EngagementTrack[]
  funder?: string | null
  funderContact?: string | null
  /** The whole list of funders (#96); it sets `funder` and `funderContact` too. */
  funders?: AwardFunder[]
  solicitation?: string | null
  requestedAmount?: number | null
  /** YYYY-MM-DD */
  proposalSubmittedOn?: string | null
  awardedOn?: string | null
  awardAmount?: number | null
  number?: string | null
  code?: string | null
  periodStart?: string | null
  periodEnd?: string | null
  /** The grace period (#92): days before the start and after the end, 0 to the system setting each. */
  graceBefore?: number
  graceAfter?: number
  /** Tags of the types that apply to engagements, from the workspace's list. */
  tags?: string[]
  reportDueDay?: number
  indirectTerms?: string | null
  waivers?: Partial<Record<DocumentKind, string>>
  reportTo?: string | null
  submissionMethod?: string | null
  preparerName?: string | null
  preparerOrganization?: string | null
  authorizerName?: string | null
  authorizerOrganization?: string | null
  eligibilityItems?: EligibilityItemDef[]
  /** Every value of the workspace's custom fields, by field key; what it leaves out is cleared. */
  customValues?: CustomValues
  /** Its own list of shared rule sets (#14), ids from RULE_SETS: kept only with ownRuleSets. */
  ruleSets?: string[]
  /** Keep its own list of rule sets instead of following the workspace's (#116). */
  ownRuleSets?: boolean
  /** The award's own terms (rule set 7, #14). */
  awardTerms?: AwardTerms | null
}

/** A workspace: the team's container for its engagements, people and lists. */
export interface WorkspaceDto {
  id: string
  name: string
  /** The full demo workspace: marked "Full demo". */
  featuredDemo?: boolean
  /** The caller's own role in it. */
  myRole: Role | null
  memberCount: number
  engagementCount: number
  /** The owners' tag types, "Funding source" among them like any other. */
  tagTypes: TagType[]
  /** The owners' custom fields for its engagements. */
  customFields: CustomField[]
  /** The rule sets every engagement follows unless it keeps its own (#116): a new engagement starts on these. */
  ruleSets: string[]
  /** Owners: people, lists, settings. */
  canManage: boolean
  /** The local part of the receipts address, as the owner set it; null until then. */
  receiptsAddress: string | null
  /** The full receipts address, when the local part and the environment's email domain are both set. */
  receiptsEmail: string | null
  /**
   * The owners' setting, "Read emailed documents with AI": emailed receipts (no person present) are read with AI when
   * nothing else reads them, and emailed award documents make a new engagement only when it is on (#156). Off by default.
   */
  readEmailedReceiptsWithAi: boolean
  /** Whether this server can use AI at all (it has a key): the AI options are hidden when it cannot. */
  aiAvailable: boolean
  /** When the owner accepted the terms creating it; null for a workspace made before terms were recorded. */
  termsAcceptedAt?: string | null
  /**
   * The owners' setting "Bookkeepers see staff payroll" (on by default). Off, a bookkeeper's month page shows the payroll
   * section with its proofs as labels, not links to the files. The screen only: the API answers the same data.
   */
  bookkeepersSeeStaffPayroll?: boolean
  /**
   * How long the workspace keeps an engagement's documents (#238): this many years after its award date, or null to keep
   * them indefinitely (the default). Only a reminder when the time is up: nothing is ever deleted on its own.
   */
  retentionYears: number | null
}

/** Body of POST /me/terms: the version being accepted, which must be the current one. */
export interface AcceptTermsRequest {
  version: string
}

/** The code of the 403 the API answers with while the caller has not accepted the current Terms. */
export const TERMS_REQUIRED_CODE = 'terms_required'

/** Deleting an engagement or workspace is permanent: the owner types this phrase and the exact name. */
export const DELETE_PHRASE = 'delete permanently'

/** How long we keep our own copy of the full export taken before a deletion (an R2 lifecycle rule expires it). */
export const RETAINED_COPY_DAYS = 30

// The longest retention period an owner may set is a system setting ('max-retention-years', SYSTEM_SETTINGS).

/**
 * How long an engagement's documents are kept (#238): the workspace's setting, or the engagement's own, counted from
 * its award date. When the time is up the screens remind the owner to export and delete it; nothing is deleted on its
 * own (owner's decision, 2026-12-22).
 */
export interface EngagementRetention {
  /** The engagement has its own setting; false when it follows the workspace's. */
  own: boolean
  /** The years in force (its own, else the workspace's); null keeps the documents indefinitely. */
  years: number | null
  /** The workspace's setting, for "Use the workspace's setting (…)". */
  workspaceYears: number | null
  /** The award letter's date, where the clock starts; null until it is on file. */
  awardedOn: string | null
  /** The award date plus the years; null when kept indefinitely or with no award date. */
  endsOn: string | null
  /** The period has ended: the owner is reminded to export and delete. */
  ended: boolean
}

/** Whole years in 1..`most` (the system setting), or null (indefinitely); anything else is not a retention period. */
export function retentionError(years: unknown, most: number): string | null {
  if (years === null) return null
  if (typeof years !== 'number' || !Number.isInteger(years) || years < 1 || years > most)
    return `Enter whole years, 1 to ${most}`
  return null
}

/** The day a retention period ends: the award date (YYYY-MM-DD) plus whole years; Feb 29 ends on Mar 1. */
export function retentionEnd(awardedOn: string | null, years: number | null): string | null {
  if (!awardedOn || years == null) return null
  const [y, m, d] = awardedOn.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y + years, m - 1, d)).toISOString().slice(0, 10)
}

/** An engagement's retention, from its own setting, the workspace's and its award date, on `today` (YYYY-MM-DD). */
export function retentionOf(
  e: { retentionOwn: boolean; retentionYears: number | null; awardedOn: string | null },
  workspaceYears: number | null,
  today: string
): EngagementRetention {
  const years = e.retentionOwn ? e.retentionYears : workspaceYears
  const endsOn = retentionEnd(e.awardedOn, years)
  return {
    own: e.retentionOwn,
    years,
    workspaceYears,
    awardedOn: e.awardedOn ? e.awardedOn.slice(0, 10) : null,
    endsOn,
    ended: !!endsOn && endsOn <= today,
  }
}

/** "7 years", "1 year", or "indefinitely": a retention period in words. */
export const retentionWords = (years: number | null) =>
  years == null ? 'indefinitely' : `${years} ${years === 1 ? 'year' : 'years'}`

/** What a deletion will remove, in counts, for the confirmation screen. */
export interface DeletionSummaryDto {
  months: number
  participants: number
  documents: number
  /** Workspace only: documents filed to no engagement, which need their own export first. */
  hasWorkspaceDocuments?: boolean
}

/**
 * One zip of a split export. `bytes` is the exact size when it is known before the zip is made (it is not for
 * the exports built on request); `sourceBytes` is the size of the files that go into it.
 */
export interface ExportPartDto {
  n: number
  fileName: string
  bytes?: number
  sourceBytes: number
}

/** A deletion's export: the record the delete will name, and the zips to download, each one a part. */
export interface DeletionExportDto {
  deletionId: string
  parts: ExportPartDto[]
}

/** The audit package when it is too big for one zip: the parts to ask for with ?part=n. */
export interface AuditPackagePartsDto {
  parts: ExportPartDto[]
}

export interface WorkspaceMemberDto {
  userId: string
  displayName: string
  email: string | null
  role: Role
  /** Invited by email, not signed in yet. */
  pending: boolean
}

/**
 * One field of a logged change. A value appears only where it is safe to keep (amounts, dates, statuses on
 * financial records); a personal or free-text field carries its name alone, and no value at all.
 */
export interface LoggedChange {
  field: string
  before?: string | null
  after?: string | null
}

/** One line of the workspace's access log. */
export interface ActivityEntry {
  id: string
  at: string
  /** Who did it: their email (lines written before 2026-10-13 may carry a display name). */
  actorName: string
  action: string
  resource: string
  /** What the person did, in the words of the screen they did it on. Null on lines written before it existed. */
  description: string | null
  /** The fields a change touched. Null on a read, list, download or export. */
  changes: LoggedChange[] | null
  detail: string | null
}

export interface SuggestionDto {
  id: string
  kind: 'list' | 'rule-set'
  text: string
  by: string
  createdAt: string
}

/**
 * What a new workspace's first month-end needs, in order (#143; owner's decision, 2026-11-29: nothing is filled in for
 * the owner, the list points to each). Shown to owners on the workspace page until every item is set, never a blocker.
 */
export const WORKSPACE_SETUP_ITEMS = [
  'payroll-rollup',
  'financial-categories',
  'program-names',
  'receipts-address',
  'tags',
  'staff',
] as const
export type WorkspaceSetupItem = (typeof WORKSPACE_SETUP_ITEMS)[number]

export interface WorkspaceDetail extends WorkspaceDto {
  /** Owners only: whether each item of the setup list is set (`WORKSPACE_SETUP_ITEMS`); empty for anyone else. */
  setup: { key: WorkspaceSetupItem; done: boolean }[]
  members: WorkspaceMemberDto[]
  /** What members asked to add to the lists. */
  suggestions: SuggestionDto[]
  /**
   * How many records hold each tag (`<type key>:<value key>`), by kind of record, for the owners' warning before a
   * value or type is removed (it comes off every one). Empty for anyone but an owner.
   */
  tagUses: TagUses
  /** Owners only: the engagements whose retention period has ended (#238), oldest first; empty for anyone else. */
  retentionEnded: { id: string; name: string; endsOn: string }[]
}

/** How many records of each kind hold each tag. */
export type TagUses = Record<string, Partial<Record<TagTarget, number>>>

/**
 * A workspace as the platform admin sees it (Admin tools): workspace level only, nothing of its engagements,
 * records or access log.
 */
export interface AdminWorkspaceDto {
  id: string
  name: string
  featuredDemo?: boolean
  createdAt: string
  memberCount: number
  members: WorkspaceMemberDto[]
  /** When its first owner accepted the Terms; null until then. */
  termsAcceptedAt: string | null
}

export interface AdminWorkspaceDetail extends AdminWorkspaceDto {
  receiptsAddress: string | null
  receiptsEmail: string | null
  tagTypes: TagType[]
  suggestions: SuggestionDto[]
}

/** Body of POST /workspaces (platform admins only): the workspace and its first owner, invited by email. */
export interface CreateWorkspaceRequest {
  name: string
  ownerEmail: string
  ownerName?: string
}

/** The one role an account carries (Clerk publicMetadata.role): the platform admin. Every other role is a membership. */
export const PLATFORM_ADMIN = 'admin'

/** A person of the sign-in instance, as the Admin tools page shows them. */
export interface AdminUserDto {
  id: string
  email: string | null
  displayName: string | null
  role: string | null
}

/** The platform admins; `complete` is false when there were too many accounts to read them all. */
export interface AdminListDto {
  admins: AdminUserDto[]
  complete: boolean
}

// The most platform admins at once is a system setting ('max-platform-admins', SYSTEM_SETTINGS).

/** One attempt to make or unmake a platform admin, as the Admin tools page lists them (PlatformRoleChange). */
export interface PlatformRoleChangeDto {
  id: string
  at: string
  actorEmail: string | null
  targetEmail: string | null
  oldRole: string | null
  newRole: string | null
  outcome: 'done' | 'failed'
  error: string | null
}

/** The month-end closing as the bookkeeper records it: who approved it for the company, on what day, and a note. */
export interface ClosingInput {
  approvedBy: string
  /** YYYY-MM-DD */
  approvedOn: string
  note?: string
}

/**
 * A submitted month reopened to correct it, kept for good: when, by whom (their email) and why, and what it undid:
 * the submission, the month-end closing approval and the signed copy that went to the funder.
 */
export interface ReportReopeningDto {
  id: string
  reopenedAt: string
  reopenedBy: string
  reason: string
  /** The submission this reopening undid. */
  submittedAt: string
  approvedByName: string | null
  approvedAt: string | null
  /** The signed copy as submitted, if one was on file. */
  signedDocument: DocumentDto | null
}

/**
 * One submitted month of an engagement's final report (#187): the form's lines and the engagement's budget lines that
 * month, every expense and participant payment counted on them with its proof, the signed copy that counts, and what
 * each reopening undid (shown only inside the month).
 */
export interface FinalReportMonth {
  id: string
  period: string
  submittedAt: string | null
  authorizedByName: string | null
  authorizedAt: string | null
  lines: LineRow[]
  budgetLines: BudgetLineRow[]
  /** The month's expenses that count on the budget (a books' payroll row the match covered does not). */
  expenses: ExpenseDto[]
  wexPayments: WexPaymentDto[]
  /** The form line the participants' pay counts on, or null when no budget line holds it. */
  participantPayLine: ReportLine | null
  signedCopy: DocumentDto | null
  reopenings: ReportReopeningDto[]
  /** The month's payroll files, as its own page lists them: one no counted item cites still shows (#214). */
  payrollDocuments: DocumentDto[]
  /** What the funder's form prints for the month; only on a funder link's report (#237). */
  form?: ReportForm
}

/** What the funder's monthly form prints (`ReportFormPage`): a month's page has all of it, a funder link only this. */
export interface ReportForm extends Pick<
  ReportDetail,
  | 'period'
  | 'isFinal'
  | 'submittedAt'
  | 'preparedByName'
  | 'authorizedByName'
  | 'authorizedAt'
  | 'comments'
  | 'explanations'
  | 'lines'
  | 'tagTypes'
> {
  engagement: Pick<
    ReportDetail['engagement'],
    | 'name'
    | 'number'
    | 'funder'
    | 'funders'
    | 'periodStart'
    | 'periodEnd'
    | 'tags'
    | 'reportDueDay'
    | 'reportTo'
    | 'preparerName'
    | 'preparerOrganization'
    | 'authorizerOrganization'
  > & { workspace: { name: string } }
}

/**
 * An engagement's final report (#187): what the auditor lands on, built from its submitted months only. Owners and
 * bookkeepers open the same report read only, as a preview of what the auditor sees.
 */
export interface FinalReport {
  engagement: {
    id: string
    workspaceId: string
    workspaceName: string
    kind: EngagementKind
    name: string
    number: string | null
    funder: string | null
    /** The funder's contact as the award names it: who a funder link is likely for (#237). */
    funderContact: string | null
    periodStart: string | null
    periodEnd: string | null
    awardAmount: number | null
    /** How long its documents are kept, and whether that time is up (#238). */
    retention: EngagementRetention
  }
  /** The engagement's own records with no month (proposal, award letter, contract, saved modifications' approvals). */
  records: DocumentDto[]
  /** Records the funder never issued, each with the team's reason: a documented absence (#214). */
  waivers: Partial<Record<DocumentKind, string>>
  months: FinalReportMonth[]
  /**
   * The participants a submitted month pays, each with their records on file under the checklist's words (#214): the
   * auditor's engagement page listed them, and the report is now the auditor's one page.
   */
  participants: FinalReportParticipant[]
  /** What "Download all artifacts" holds, path by path (#214): the zip's own layout, every file opening as it is there. */
  package: FinalReportPackage
}

export interface FinalReportPackage {
  /** The zip's file name. */
  fileName: string
  /** Every file, sorted by path. */
  files: FinalReportPackageFile[]
}

export interface FinalReportPackageFile {
  /** Its path inside the zip's top folder, as "Months/August 2026 - $1,240.50/Ledger.csv". */
  path: string
  /** The record it is; null for a file the package writes itself (README, Index, the CSVs). */
  document: DocumentDto | null
  /** The item whose own highlighted copy it is: it opens as that copy, as the zip has it. */
  proofOf: { target: 'expense' | 'wex'; id: string } | null
}

export interface FinalReportParticipant {
  id: string
  participantId: string
  displayName: string
  documents: { label: string; document: DocumentDto }[]
}

export interface ReportDetail {
  id: string
  period: string
  status: ReportStatus
  dueDate: string
  submittedAt: string | null
  preparedByName: string | null
  /** Who approved the month-end closing, and when; the same person signs as "Authorized by" on the form. */
  authorizedByName: string | null
  authorizedAt: string | null
  /** When the month's checks last ran (#116): they run by themselves after every change. Null until they next run. */
  checksRanAt?: string | null
  comments: string | null
  /** The budget lines' confirmed explanations for this month (#115), in the budget's order: Section III prints them. */
  explanations: { line: string; text: string }[]
  closingNote: string | null
  /** Why the month-end closing was last sent back; cleared when it is approved again. */
  sentBackReason: string | null
  /** When it was last sent back, and by whom (staff email): who pressed Send back, or who changed the budget. */
  sentBackAt: string | null
  sentBackBy: string | null
  /**
   * Edits asked for on the draft (Request edits, before its closing is approved): when, by whom (staff email) and the
   * comment. The status stays draft; approving the closing clears them.
   */
  editsRequestedAt: string | null
  editsRequestedBy: string | null
  editsRequestComment: string | null
  /** Every time the submitted month was reopened to correct it, newest first, with what each reopening undid. */
  reopenings: ReportReopeningDto[]
  /**
   * The signed copy that counts for the month: the newest one uploaded after its latest reopening (any, if it was
   * never reopened). Null until one is on file.
   */
  signedCopy: DocumentDto | null
  isFinal: boolean
  /**
   * The workspace's payroll match was saved for this month, or every pay on it has its proof (the engagement's own match
   * links it), or its budget holds no payroll to match. Approving a month never matched warns first, never blocks.
   */
  payrollMatched?: boolean
  engagement: {
    id: string
    kind: EngagementKind
    name: string
    number: string | null
    /** The short code an emailed receipt's subject names to land in this engagement (e.g. "RYS26"). */
    code?: string | null
    funder: string | null
    /** Each funder's name (#96), for the printed form: several are listed on it, not joined into its title. */
    funders?: string[]
    periodStart: string | null
    periodEnd: string | null
    graceBefore: number
    graceAfter: number
    /** The engagement's tags: the printed form's "Source of funds" shows their labels. */
    tags: string[]
    reportDueDay: number
    awardAmount: number | null
    workspace: {
      id: string
      name: string
      featuredDemo?: boolean
      /** The owners' setting "Bookkeepers see staff payroll"; `can.seeStaffPayroll` says what it means for the caller. */
      bookkeepersSeeStaffPayroll?: boolean
    }
    eligibilityItems: EligibilityItemDef[]
    reportTo: string | null
    preparerName: string | null
    preparerOrganization: string | null
    authorizerName: string | null
    authorizerOrganization: string | null
    /** The workspace's custom fields and this engagement's values, shown at the top of the month (#112). */
    customFields: CustomField[]
    customValues: CustomValues
  }
  lines: LineRow[]
  /** The engagement's budget lines, each with what was spent against it. */
  budgetLines: BudgetLineRow[]
  expenses: ExpenseDto[]
  wexPayments: WexPaymentDto[]
  checks: CheckDto[]
  /** The month's decided cost rule checks (#116); none for an auditor. */
  decisions: CheckDecisionDto[]
  /** Expenses the award allows what a regulation would ask (a waived approval): the row's green note (#116). None for an auditor. */
  awardAllowed?: AwardAllowedDto[]
  participants: ParticipantDto[]
  /** Every tag type of the workspace, for tagging expenses and payroll items. */
  tagTypes: TagType[]
  /** The workspace's documents, for attaching. */
  documents: DocumentDto[]
  /** This month's receipts and invoices of the engagement, and the matches suggested for them (financial only). */
  matching: ReceiptMatching
  /** This month's payroll documents of the engagement (PAYROLL_DOCUMENT_KINDS), linked or not. */
  payrollDocuments: DocumentDto[]
  /**
   * `close`: may record the month-end closing as approved (an owner, on a draft); `sendBack`: may record it as sent back,
   * which reopens the month (closing approved); `submit`: may submit to the funder (closing approved); `reopen`:
   * may reopen a submitted month to correct it, back to a draft that is closed and submitted again;
   * `attachSigned`: may attach the signed copy of the report (an owner or bookkeeper, in any status, while the month
   * has none on file since its latest reopening); `requestEdits`: may ask for edits with a comment (a draft: recorded,
   * the status unchanged; closing approved: sent back to a draft); `readPersonal`: may open a personal document (PERSONAL_DOCUMENT_ROLES).
   */
  can: {
    edit: boolean
    close: boolean
    sendBack: boolean
    requestEdits: boolean
    submit: boolean
    reopen: boolean
    attachSigned: boolean
    readPersonal: boolean
    /** May decide a check with Keep it (an owner or bookkeeper, in any status); Fix it also needs `edit`. */
    decide: boolean
    /** An owner may delete this month: a draft with no expenses, payroll or files, so nothing to submit. */
    deleteMonth: boolean
    /**
     * The page links the payroll proofs to their files: false for a bookkeeper when an owner turned off "Bookkeepers see
     * staff payroll" (the proofs then show as labels). The screen only; the API answers the same data.
     */
    seeStaffPayroll?: boolean
  }
}

// ── Import transactions ─────────────────────────────────────────────────────
// A file the team exports from its accounting system (a QuickBooks report, or another CSV or Excel file) becomes
// expense lines, each in the month of its date. It is not a sync: the file is read once, never stored.

/** The fields an imported row fills, in the order the import screen asks for them. */
export const IMPORT_FIELDS = [
  'date',
  'vendor',
  'memo',
  'amount',
  'debit',
  'credit',
  'reference',
  'account',
  'category',
] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]
/** In the Add expense form's words, so a line reads the same whether it was typed or imported. */
export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  date: 'Date',
  vendor: 'Vendor',
  memo: 'Memo',
  amount: 'Total cost',
  debit: 'Money out (debit)',
  credit: 'Money in (credit)',
  reference: 'Item number',
  account: 'Account in your books (general ledger)',
  category: 'Budget line',
}

/** Which column of the file (by its header) holds each field; `flipSign` when the file shows spending as negative. */
export type ImportColumns = Partial<Record<ImportField, string>> & { flipSign?: boolean }

/** What a category in the file maps to: a budget item's key, or IMPORT_SKIP to leave those rows out. */
export const IMPORT_SKIP = 'skip'
export type ImportCategories = Record<string, string>

/** A mapping saved on the workspace by name ("QuickBooks mapping"). `matches`: it was saved for these columns. */
export interface ImportMappingDto {
  id: string
  name: string
  headers: string[]
  columns: ImportColumns
  categories: ImportCategories
  matches: boolean
}

/** The file as read: its columns, a few rows to recognise it by, and the first guess at the mapping. */
export interface ImportFileDto {
  fileName: string
  headers: string[]
  sample: string[][]
  rowCount: number
  guess: ImportColumns
  /** Where the guess came from: a saved mapping for these columns, or the column names by rules. Never AI unasked. */
  guessedBy: 'saved' | 'headers'
  /** Whether the person may ask AI to suggest the mapping: the server has a key and the file has a row of column names. */
  aiAvailable: boolean
  mappings: ImportMappingDto[]
  /** The saved mapping chosen for these columns, if any. */
  mappingId: string | null
  /** The budget items this engagement uses (it has a line for), to map categories to. */
  budgetOptions: BudgetOption[]
  /** The workspace's QuickBooks names and this engagement's overrides: what a category may be the same as. */
  aliases: LineAliasDto[]
}

/** The mapping the person confirmed, sent with the file (as the `mapping` field) to preview and to import. */
export interface ImportRequest {
  columns: ImportColumns
  categories: ImportCategories
  /** Save this mapping on the workspace under this name (import only). */
  saveAs?: string
  /** Import from a month's page: the answer then carries that page. */
  reportId?: string
  /** The person asked AI to suggest the columns (import only): the access log line says so. */
  aiSuggested?: boolean
  /**
   * A budget item key (or IMPORT_SKIP) for single rows, by their line in the file: how a file with no budget-line
   * column is charged, row by row. A row named here takes this over its category's.
   */
  lines?: Record<string, string>
  /**
   * The person's answers on "Payroll transactions confirmation", by line in the file: true counts the row as a payroll
   * transaction (kept for payroll reconciliation), false as an expense. A row not named here keeps what the import
   * found.
   */
  payroll?: Record<string, boolean>
  /**
   * "Import anyway", by line in the file, with why it is a separate purchase (at most 500 characters): a possible
   * duplicate of a line Month End Close saved (same date, amount and payee) is imported after all, its reason kept on the
   * line. A row with no reason stays skipped; a row the books show is that same line is never imported.
   */
  importAnyway?: Record<string, string>
}

/**
 * A saved expense line a new one may duplicate (2026-12-30): the same day and amount, whatever the payee. Import
 * transactions and Month End Close each compare with what the other saved, by one rule (`possible-duplicate.ts`).
 */
export interface SavedLineDto {
  itemNumber: string
  /** yyyy-mm: the month it is on. */
  period: string
  date: string
  vendor: string
  memo: string
  amount: number
}

/** The longest reason a person gives for keeping a possible duplicate. */
export const DUPLICATE_REASON_MAX = 500

/** A row that may be a line Month End Close saved from the books, and that line. */
export type ImportDuplicateDto = ImportRowDto & {
  saved: SavedLineDto
  /** The person chose "Import anyway" and said why: the row is imported, the reason kept on its line. */
  importAnyway: boolean
  reason: string | null
}

/** A row on "Payroll transactions confirmation": found as payroll (or not), and the budget line it goes to if it is. */
export type ImportPayrollRowDto = ImportRowDto & {
  account: string | null
  /** Found by its account or category; the person's answer may differ. */
  found: boolean
  /** Counted as a payroll transaction now. */
  included: boolean
  kind: PayrollBudgetKind
  /** The budget line ticked for its kind; null when none is (the row then waits). */
  budgetLineName: string | null
}

/** What AI suggested for the columns when the person asked (POST .../imports/suggest): null when it had nothing. */
export interface ImportSuggestionDto {
  columns: ImportColumns | null
}

/** One row of the file as the import reads it. `line` is its line in the file; `reason` says why it is left out. */
export interface ImportRowDto {
  line: number
  date: string | null
  vendor: string
  memo: string
  amount: number | null
  category: string
  period: string | null
  itemNumber?: string
  reportLine?: ReportLine
  reason?: string
  /** A books export's shared cost: the whole the books share out, of which this row is the program's share. */
  shareOf?: number
}

export interface ImportPreviewDto {
  /**
   * Each value of the file's budget-line column (blank when a row has none), with how many rows and how much, and the
   * one budget item whose name it matches, if exactly one does (pre-filled; the person confirms or changes it).
   */
  categories: {
    value: string
    rows: number
    total: number
    match: string | null
    /** Where the match came from: the QuickBooks names list, or a budget line named as the category is. */
    from: 'list' | 'name' | null
  }[]
  /** The months the rows go to; `isNew` ones are started as drafts on import. */
  months: { period: string; isNew: boolean; rows: number; total: number }[]
  rows: ImportRowDto[]
  notImported: ImportRowDto[]
  /** Every row that can be imported once it has a budget line, with the one it has now (null: none yet). */
  assignable: (ImportRowDto & { budgetItem: string | null })[]
  /** "Payroll transactions confirmation": the rows found as payroll, and any the person changed. */
  payroll: ImportPayrollRowDto[]
  /**
   * Rows imported before whose payroll choice is different now: importing changes those lines (payroll or an expense,
   * and the budget line that follows) instead of skipping them. `change` says how, in the screen's words.
   */
  updates: (ImportRowDto & { change: string })[]
  /**
   * Possible duplicates of lines Month End Close saved: skipped (and listed in `notImported` too) unless the person
   * chose "Import anyway" (then in `rows` too).
   */
  duplicates: ImportDuplicateDto[]
}

export interface ImportResultDto {
  imported: number
  /** Lines imported before whose payroll choice this import changed. */
  updated: number
  total: number
  months: ImportPreviewDto['months']
  notImported: number
  /** The engagement and (from a month's page) the month as they now stand, so neither page fetches again. */
  engagement: EngagementDetail
  report: ReportDetail | null
}

// ── Match receipts ──────────────────────────────────────────────────────────
// Receipts and invoices uploaded to a month are read for their amount, date and vendor and matched to the month's
// expenses as their invoice proof, as banking software matches transactions. Personal documents are never read.

/** The document types a month's receipts are uploaded as; each is financial and stands as invoice proof. */
export const RECEIPT_KINDS = ['receipt', 'invoice'] as const satisfies readonly DocumentKind[]
export type ReceiptKind = (typeof RECEIPT_KINDS)[number]

/** How a receipt's amount, date and vendor were found: the PDF's own text, Claude, or a person. */
export const RECEIPT_READ_BY = ['text', 'ai', 'person'] as const
export type ReceiptReadBy = (typeof RECEIPT_READ_BY)[number]
export const RECEIPT_READ_BY_LABELS: Record<ReceiptReadBy, string> = {
  text: 'read from the PDF',
  ai: 'read by AI',
  person: 'typed',
}

/** A receipt or invoice of the month, with what was read from it and the expenses it is matched to. */
export interface ReceiptDto {
  document: DocumentDto
  amount: number | null
  /** YYYY-MM-DD */
  date: string | null
  vendor: string | null
  readBy: ReceiptReadBy | null
  /** Marked "not for this grant": out of the unmatched list until brought back. */
  dismissed: boolean
  matchedTo: { expenseId: string; itemNumber: string }[]
}

/** A suggested match of an unmatched receipt to an expense without invoice proof, best first. */
export interface MatchSuggestion {
  documentId: string
  expenseId: string
  /** 0 to 100: amount (up to 50), date (up to 30), vendor (up to 20). */
  score: number
  amount: 'exact' | 'within-a-cent' | null
  daysApart: number | null
  /** 0 to 1. */
  vendor: number
  /** Exact amount and dates within 3 days: what an automatic match needs, when it is the only one. */
  strong: boolean
}

export interface ReceiptMatching {
  receipts: ReceiptDto[]
  suggestions: MatchSuggestion[]
  /** Whether this server can read receipts with AI (it has a key): the upload's AI box is hidden when it cannot. */
  aiAvailable: boolean
  /** The workspace's receipts address, for the reminder to email receipts in; null until an owner sets it. */
  receiptsEmail?: string | null
}

/** A receipt's fields as the person types or corrects them. */
export interface ReceiptInput {
  amount: number | null
  /** YYYY-MM-DD. Left out: kept as it is. */
  date?: string | null
  /** Left out: kept as it is. */
  vendor?: string | null
  /**
   * The month the correction is made from, for a receipt filed for the whole workspace (Month End Close's Receipts):
   * one of its expenses must have it as proof (#204).
   */
  reportId?: string
}

/** What a bulk upload of receipts did, and the month as it now stands. */
export interface ReceiptUploadResult {
  uploaded: number
  /** Already on the month (the same contents): not kept twice. */
  skipped: number
  matched: number
  report: ReportDetail
}

// ── Emailed receipts ────────────────────────────────────────────────────────

/**
 * What became of an emailed receipt: received (waiting for the worker), processing, filed (stored in a month and
 * matched where it could be), unmatched (kept for a person to file), rejected (refused, never filed) or failed (could
 * not be processed after five attempts).
 */
export const INBOUND_RECEIPT_STATUSES = [
  'received',
  'processing',
  'filed',
  'unmatched',
  'rejected',
  'failed',
  'dismissed',
] as const
export type InboundReceiptStatus = (typeof INBOUND_RECEIPT_STATUSES)[number]
export const INBOUND_RECEIPT_STATUS_LABELS: Record<InboundReceiptStatus, string> = {
  received: 'Waiting',
  processing: 'Working on it',
  filed: 'Filed',
  unmatched: 'Needs filing',
  rejected: 'Refused',
  failed: 'Failed',
  dismissed: 'Dismissed',
}

/** Why a person dismissed an emailed receipt that needs filing: a fixed list, so nothing personal is typed in. */
export const DISMISS_REASONS = ['personal', 'duplicate', 'not-a-receipt', 'other'] as const
export type DismissReason = (typeof DISMISS_REASONS)[number]
export const DISMISS_REASON_LABELS: Record<DismissReason, string> = {
  personal: 'Not applicable to this workspace',
  duplicate: 'Already on file',
  'not-a-receipt': 'Not a receipt',
  other: 'Something else',
}

/** The workspace's receipts address: its local part, 3 to 40 lowercase letters, digits and hyphens. */
export const RECEIPTS_ADDRESS_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
/** An engagement's code for a subject line: 2 to 20 letters, digits and hyphens, kept in capitals. */
export const ENGAGEMENT_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,19}$/

/** One emailed receipt in the workspace's receipts inbox. */
export interface InboundReceiptDto {
  id: string
  status: InboundReceiptStatus
  receivedAt: string
  fromAddress: string | null
  subject: string | null
  engagementId: string | null
  /** The engagement's name today; null when there is none or it was deleted. */
  engagementName: string | null
  documentCount: number
  /** What it is filed as, from the subject's word (issue #82): a receipt, or one of the month's payroll files. */
  kind: EmailedKind | null
  /** Award documents (#156): "award" in the subject; filed, it made the engagement it names. */
  award: boolean
  /** The month it is filed in, YYYY-MM: from the subject, else the month it arrived (payroll files; null until known). */
  period: string | null
  /** Why it was refused or why it needs filing. */
  reason: string | null
  /** The last failure, or the attachments that were skipped. */
  error: string | null
  attempts: number
}

/** The receipts inbox: the address to send to (null until the owner sets it or the email provider is set up). */
export interface ReceiptsInboxDto {
  /** The full address, `<local part>@<domain>`, when both are set. */
  address: string | null
  /** Whether this environment has the email provider set up. */
  configured: boolean
  items: InboundReceiptDto[]
  /** Owners and bookkeepers: run again and file by hand. */
  canManage: boolean
}

/**
 * One emailed receipt in Admin tools → Email administration: one that reached no workspace, or one of a workspace
 * that was refused or failed. Metadata only: never an attachment, never the raw message.
 */
export interface AdminInboundReceiptDto {
  id: string
  status: InboundReceiptStatus
  receivedAt: string
  toAddress: string | null
  fromAddress: string | null
  subject: string | null
  /** The workspace it reached; null when it reached none. */
  workspaceId: string | null
  workspaceName: string | null
  attempts: number
  /** Why it was refused. */
  reason: string | null
  /** The last failure. */
  error: string | null
  /** Whether "Run again" applies: refused or failed, or still waiting with no workspace. */
  canRunAgain: boolean
}

/** GET /admin/inbound. */
export interface AdminInboundDto {
  /** Whether this server has the email provider set up (and so runs the worker). */
  configured: boolean
  items: AdminInboundReceiptDto[]
}

/** The match features counted on Admin tools → Matching statistics (MatchRunStat.feature). */
export const MATCH_FEATURES = ['payroll', 'receipts', 'emailed-receipts'] as const
export type MatchFeature = (typeof MATCH_FEATURES)[number]
export const MATCH_FEATURE_LABELS: Record<MatchFeature, string> = {
  payroll: 'Payroll match',
  receipts: 'Receipt upload',
  'emailed-receipts': 'Emailed documents',
}
/** How a run ended: a payroll match is saved, discarded or expired; a receipt run is done or failed. */
export type MatchOutcome = 'saved' | 'discarded' | 'expired' | 'done' | 'failed'
export const MATCH_OUTCOME_LABELS: Record<MatchOutcome, string> = {
  saved: 'Saved',
  discarded: 'Discarded',
  expired: 'Expired',
  done: 'Done',
  failed: 'Failed',
}
/** The periods the page offers, in days. */
export const MATCH_STAT_DAYS = [30, 90, 365] as const

/** One finished run: counts, sizes and durations only, with its workspace's name and who started it. */
export interface MatchStatRowDto {
  id: string
  feature: MatchFeature
  workspaceName: string
  startedByEmail: string
  startedAt: string
  finishedAt: string
  outcome: MatchOutcome
  fileCount: number
  totalBytes: number
  readMs: number | null
  durationMs: number
  /** Payroll items of the month, or receipts filed. */
  items: number
  /** Payroll proofs found sure, or receipts matched automatically. */
  matched: number
  /** Payroll proofs picked but not sure (0 for receipts). */
  guessed: number
  /** Payroll proofs with nothing found, or receipts left unmatched. */
  missing: number
  /** Files that could not be read (payroll), or receipts with nothing read from them. */
  failed: number
  /** Lines read from the run's bank statements (payroll only). */
  bankLines: number
}

/** One day of the line graph (UTC): runs per feature, and the share of what was looked for that was matched. */
export interface MatchStatDayDto {
  /** YYYY-MM-DD */
  day: string
  runs: Record<MatchFeature, number>
  /** matched / (matched + guessed + missing) that day, 0 to 1; null on a day with nothing to match. */
  matchRate: number | null
}

/** GET /admin/match-stats?days=&feature= */
export interface AdminMatchStatsDto {
  days: number
  feature: MatchFeature | null
  series: MatchStatDayDto[]
  /** The newest runs of the period, newest first, at most 200. */
  rows: MatchStatRowDto[]
  /** Every run of the period, not only the rows listed. */
  totals: { runs: number; files: number; bytes: number; matched: number; lookedFor: number }
}

/** Body of POST /inbound-receipts/:id/file: where a person files an unmatched emailed receipt. */
export interface FileInboundReceiptRequest {
  /** What it is: a receipt (the default) or one of the month's payroll files. */
  kind?: EmailedKind
  /** A receipt's engagement; a payroll file has none. */
  engagementId?: string
  /** YYYY-MM */
  period: string
}

// ── Payroll proof ───────────────────────────────────────────────────────────
// Bank statements, payroll registers and pay stubs uploaded to a month in bulk; each payroll item (a payroll expense
// line or a work-experience payment) linked to its bank statement as evidence of payment, with the line marked.

/** What a payroll document uploaded to a month is. Pay stubs are personal: never read, never previewed. */
/** What a month's payroll upload holds: the three proofs a payroll item needs, and the bank statement behind them. */
export const PAYROLL_DOCUMENT_KINDS = [
  'timesheet',
  'payroll-register',
  'paystub',
  'bank-statement',
  'payroll-details',
] as const
export type PayrollDocumentKind = (typeof PAYROLL_DOCUMENT_KINDS)[number]

// ── The payroll zip's folders ──────────────────────────────────────────────
// The one list of the month's zip folders (owner's decision, 2026-11-14): the upload's check, the screens that name
// them, File Management's tree, its Add files list and its download all read it. A new folder is one entry here.

/** What a folder's files become. */
export type ZipFolderHolds = 'payroll-proof' | 'program-names' | 'account-mapping' | 'receipts'

export interface ZipFolder {
  /** As the zip, the sample and every screen name it. */
  name: string
  /** Older names a zip made before still opens with (owner's decision, 2026-11-09). */
  aliases: readonly string[]
  holds: ZipFolderHolds
  /** The document kind of a payroll proof folder's files. */
  kind?: PayrollDocumentKind
  /** A zip without it (or with it empty) is refused. */
  required: boolean
  /** The file types it takes, by extension. */
  extensions: readonly string[]
  /** Its files are kept as files: File Management shows them, Add files adds to it and Download zip writes it. */
  stored: boolean
  /**
   * The words in an emailed subject that send its files here (lowercase, singular and plural; issue #82). Empty: not
   * sent by email. The first is the one the screens show.
   */
  emailWords: readonly string[]
}

const PROOF_FILES = ['pdf', 'png', 'jpg', 'jpeg', 'xlsx', 'docx'] as const

/** Every folder of the payroll zip, in its order. */
export const ZIP_FOLDER_LIST = [
  {
    name: 'Timesheets',
    aliases: [],
    holds: 'payroll-proof',
    kind: 'timesheet',
    required: true,
    extensions: [...PROOF_FILES, 'csv'],
    stored: true,
    emailWords: [
      'timesheets',
      'timesheet',
      'time sheets',
      'time sheet',
      'timecards',
      'timecard',
      'time cards',
      'time card',
    ],
  },
  {
    name: 'Payroll registers',
    aliases: [],
    holds: 'payroll-proof',
    kind: 'payroll-register',
    required: true,
    extensions: [...PROOF_FILES, 'csv'],
    stored: true,
    emailWords: ['registers', 'payroll registers', 'payroll register'],
  },
  {
    // Optional: a month of staff pay only has none to give.
    name: 'Pay stubs',
    aliases: [],
    holds: 'payroll-proof',
    kind: 'paystub',
    required: false,
    extensions: PROOF_FILES,
    stored: true,
    emailWords: ['paystubs', 'paystub', 'pay stubs', 'pay stub', 'pay-stubs', 'pay-stub'],
  },
  {
    // The bank's and the card's statements share one folder.
    name: 'Bank & card statements',
    aliases: ['Bank statements', 'Bank and card statements'],
    holds: 'payroll-proof',
    kind: 'bank-statement',
    required: true,
    extensions: PROOF_FILES,
    stored: true,
    emailWords: [
      'statements',
      'bank statements',
      'bank statement',
      'card statements',
      'card statement',
    ],
  },
  {
    // The books' export is the whole month, its expenses too; optional (GitHub issue #22, section 8).
    name: 'QuickBooks transactions',
    aliases: ['Payroll details', 'Books transactions'],
    holds: 'payroll-proof',
    kind: 'payroll-details',
    required: false,
    extensions: [...PROOF_FILES, 'csv'],
    stored: true,
    emailWords: ['quickbooks'],
  },
  {
    // Each program's names in the books and the payroll company: merged into the workspace's program names.
    name: 'Program names',
    aliases: [],
    holds: 'program-names',
    required: false,
    extensions: ['csv', 'xlsx'],
    stored: false,
    emailWords: [],
  },
  {
    // Each engagement's chart of accounts mapped to its funder's categories (owner's decision, 2026-11-09).
    name: 'Account mapping',
    aliases: ['Account mappings'],
    holds: 'account-mapping',
    required: false,
    extensions: ['csv', 'xlsx'],
    stored: false,
    emailWords: [],
  },
  {
    // The receipts and invoices of the books' bills, each matched to its bill (owner's decision, 2026-11-12).
    name: 'Receipts',
    aliases: ['Invoices', 'Receipts and invoices'],
    holds: 'receipts',
    required: false,
    extensions: ['pdf', 'png', 'jpg', 'jpeg'],
    stored: true,
    emailWords: ['receipts', 'receipt', 'invoices', 'invoice'],
  },
] as const satisfies readonly ZipFolder[]

/** The folder that holds these files. */
export const zipFolder = (holds: ZipFolderHolds, kind?: PayrollDocumentKind): ZipFolder =>
  (ZIP_FOLDER_LIST as readonly ZipFolder[]).find(
    (f) => f.holds === holds && (kind === undefined || f.kind === kind)
  )!

/** Every folder's name, in the zip's order. */
export const ZIP_FOLDERS = ZIP_FOLDER_LIST.map((f) => f.name)

type ProofFolder = Extract<(typeof ZIP_FOLDER_LIST)[number], { holds: 'payroll-proof' }>
/** The payroll proof folders, as [name, document kind]. */
export const PAYROLL_FOLDERS = ZIP_FOLDER_LIST.filter(
  (f): f is ProofFolder => f.holds === 'payroll-proof'
).map((f) => [f.name, f.kind] as const)
export const PROGRAM_NAMES_FOLDER = zipFolder('program-names').name
export const ACCOUNT_MAPPING_FOLDER = zipFolder('account-mapping').name
export const RECEIPTS_FOLDER = zipFolder('receipts').name

/**
 * What an emailed file may be filed as (issue #82): a receipt (into an engagement's month, as before) or one of the
 * month's payroll files (into Month End Close's File Management). Never a contract, a participant's record or anything
 * not kept by month.
 */
export const EMAILED_KINDS = ['receipt', ...PAYROLL_DOCUMENT_KINDS] as const
export type EmailedKind = (typeof EMAILED_KINDS)[number]

/** The File Management folder an emailed kind lands in. */
export const emailedFolder = (kind: EmailedKind): ZipFolder =>
  kind === 'receipt' ? zipFolder('receipts') : zipFolder('payroll-proof', kind)

/** The subject words of each emailed kind, from the folder list. */
export const EMAILED_KIND_WORDS: Record<EmailedKind, readonly string[]> = Object.fromEntries(
  EMAILED_KINDS.map((k) => [k, emailedFolder(k).emailWords])
) as Record<EmailedKind, readonly string[]>

/** "A, B and C". */
export const andList = (names: readonly string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** A line marked on a bank statement page: PDF points from the page's bottom-left corner. */
export interface StatementMark {
  /** From 1. */
  page: number
  x: number
  y: number
  width: number
  height: number
  /** The line as the statement prints it, when it was found by its text. */
  text?: string
}

/** A line of a bank statement where a payroll item's amount appears. */
export interface StatementLine extends StatementMark {
  text: string
}

/** A proof a payroll item needs: its timesheet, its payroll register, and evidence of payment (a participant's pay stub,
 * a staff line's bank statement line). */
export type PayrollSlot = 'timesheet' | 'register' | 'stub' | 'bank'

/** The document kind each payroll slot is filled from. */
export const PAYROLL_SLOT_KIND: Record<PayrollSlot, PayrollDocumentKind> = {
  timesheet: 'timesheet',
  register: 'payroll-register',
  stub: 'paystub',
  bank: 'bank-statement',
}

/**
 * What can be highlighted on a payroll proof for one item (owner's decision, 2026-10-16): the person's name, the pay
 * period's dates, the pay date, the amount, the item's whole row, or a bank transaction's date.
 */
export const HIGHLIGHT_FIELDS = ['name', 'payPeriod', 'payDate', 'amount', 'row', 'date'] as const
export type HighlightField = (typeof HIGHLIGHT_FIELDS)[number]

export const HIGHLIGHT_FIELD_LABELS: Record<HighlightField, string> = {
  name: "The person's name",
  payPeriod: 'The pay period',
  payDate: 'The pay date',
  amount: 'The amount',
  row: "The item's whole row",
  date: "The transaction's date",
}

/** The defaults until a platform admin changes them: what an auditor looks for on each proof. */
export const DEFAULT_HIGHLIGHTS: Record<PayrollDocumentKind, HighlightField[]> = {
  paystub: ['name', 'payPeriod', 'amount'],
  timesheet: ['row', 'name', 'payPeriod'],
  'payroll-register': ['payPeriod', 'payDate', 'amount'],
  'bank-statement': ['date', 'amount'],
  // A spreadsheet: the person's rows of the run, filled yellow on the item's copy.
  'payroll-details': ['row'],
}

/** The highlights in force for one proof type, and who last set them (null: the defaults). */
export interface HighlightSettingDto {
  kind: PayrollDocumentKind
  fields: HighlightField[]
  changedByEmail: string | null
  changedAt: string | null
}

/**
 * The words and day windows the payroll matchers read payroll files by, for the whole system (owner's decision,
 * 2026-10-19): set by a platform admin in Admin tools → Payroll reading, read by both match screens. Each list is plain
 * words, any case; a space also matches a hyphen or a line's spacing ("year to date" reads "Year-to-Date").
 */
export interface PayrollReading {
  /** The label beside a payroll run's pay date: "Pay date", "Check date". */
  payDateLabels: string[]
  /** A word on the lines that print the pay period: "period". */
  periodLabels: string[]
  /** The labels a register states the run's bank debit under, best first: "Total direct deposits". */
  debitTotalLabels: string[]
  /** The label of a pay stub's gross pay, best first: "Gross pay", "Gross". */
  grossLabels: string[]
  /** Read when no gross label is found: "Total pay", "Earnings". */
  totalPayLabels: string[]
  /** The label of the net pay: "Net pay". */
  netLabels: string[]
  /** Words that mark a year-to-date amount, never this run's: "YTD", "Year to date". */
  ytdLabels: string[]
  /** The label before the person's name on a pay stub: "Employee name", "Paid to". */
  nameLabels: string[]
  /** Words of a bank line where money comes in, so it pays nobody (a direct deposit still counts): "Deposit", "Refund". */
  moneyInWords: string[]
  /** How many days a run's bank debit may be from its pay date. */
  debitDaysFromPayDate: number
  /** With no pay date on the register: how many days after the pay period ends its bank debit may be. */
  debitDaysAfterPeriod: number
  /** How many days a staff charge's date may be from a run's pay date to be that run's pay. */
  chargeDaysFromPayDate: number
  /** The bookkeeper's Auto-Match: how many days a staff charge may be from a date on its proof. */
  proofDaysFromCharge: number
}

export type PayrollReadingList = {
  [K in keyof PayrollReading]: PayrollReading[K] extends string[] ? K : never
}[keyof PayrollReading]
export type PayrollReadingDays = Exclude<keyof PayrollReading, PayrollReadingList>

/** The defaults until a platform admin changes them. */
export const DEFAULT_PAYROLL_READING: PayrollReading = {
  payDateLabels: ['pay date', 'payment date', 'check date'],
  periodLabels: ['period'],
  debitTotalLabels: [
    'total direct deposits',
    'total direct deposit',
    'employee net pay',
    'total net pay',
    'net pay total',
    'total payroll debit',
    'total debit',
    'total cash required',
    'total funding',
  ],
  grossLabels: ['gross pay', 'gross wages', 'gross earnings', 'gross'],
  totalPayLabels: ['total pay', 'total earnings', 'earnings'],
  netLabels: ['net pay'],
  ytdLabels: ['ytd', 'year to date'],
  nameLabels: ['employee name', 'employee', 'paid to', 'name'],
  moneyInWords: ['deposit', 'deposits', 'credit', 'credits', 'interest', 'refund'],
  debitDaysFromPayDate: 7,
  debitDaysAfterPeriod: 16,
  chargeDaysFromPayDate: 3,
  proofDaysFromCharge: 16,
}

/** Each list on the admin's page, in order: its title and one line saying what it is for. */
export const PAYROLL_READING_LISTS: { key: PayrollReadingList; title: string; line: string }[] = [
  {
    key: 'payDateLabels',
    title: 'Pay date labels',
    line: "The words beside a payroll run's pay date.",
  },
  {
    key: 'periodLabels',
    title: 'Pay period words',
    line: 'A word on the lines that print the pay period.',
  },
  {
    key: 'debitTotalLabels',
    title: 'Bank debit totals',
    line: "The labels a payroll register states the run's bank debit under, best first.",
  },
  { key: 'grossLabels', title: 'Gross pay labels', line: "A pay stub's gross pay, best first." },
  {
    key: 'totalPayLabels',
    title: 'Total pay labels',
    line: 'Read when no gross pay label is found.',
  },
  { key: 'netLabels', title: 'Net pay labels', line: "A pay stub's net pay." },
  {
    key: 'ytdLabels',
    title: 'Year-to-date words',
    line: "An amount after these is the year's, never this run's.",
  },
  {
    key: 'nameLabels',
    title: 'Name labels',
    line: "The label before the person's name on a pay stub.",
  },
  {
    key: 'moneyInWords',
    title: 'Money-in words',
    line: 'A bank line with these pays nobody, unless it is a direct deposit.',
  },
]

/** Each day window on the admin's page: its title and one line. */
export const PAYROLL_READING_DAYS: { key: PayrollReadingDays; title: string; line: string }[] = [
  {
    key: 'debitDaysFromPayDate',
    title: 'Bank debit near the pay date',
    line: "Days a run's bank debit may be from its pay date.",
  },
  {
    key: 'debitDaysAfterPeriod',
    title: 'Bank debit after the period',
    line: 'With no pay date: days after the pay period ends.',
  },
  {
    key: 'chargeDaysFromPayDate',
    title: 'Staff charge near the pay date',
    line: "Days a staff charge's date may be from a run's pay date.",
  },
  {
    key: 'proofDaysFromCharge',
    title: "Bookkeeper's Auto-Match window",
    line: 'Days a staff charge may be from a date on its proof.',
  },
]

/**
 * One save of Admin tools → Payroll File Matching's configuration, for its history: who, when, and what changed, in
 * words ("Pay date labels: added \"disbursement date\"").
 */
export interface PayrollSettingChangeDto {
  changedAt: string
  changedByEmail: string | null
  /** Which part: the reading words and days, or one proof type's highlighting. */
  part: 'reading' | 'highlights'
  changes: string[]
}

/**
 * How the month's expenses from the books match each bill to its proof (owner's decision, 2026-11-12), set by a
 * platform admin in Admin tools → File Matching beside the payroll reading: how many days a receipt's date and a
 * statement line's date may be from the bill's own.
 */
export interface ExpenseMatching {
  receiptDays: number
  paymentDays: number
}

export const DEFAULT_EXPENSE_MATCHING: ExpenseMatching = { receiptDays: 7, paymentDays: 5 }

/** Each day window, with its title and a line saying what it is for. */
export const EXPENSE_MATCHING_DAYS: { key: keyof ExpenseMatching; title: string; line: string }[] =
  [
    {
      key: 'receiptDays',
      title: 'Receipt days from a bill',
      line: "How many days a receipt's date may be from the books' date of the bill it proves.",
    },
    {
      key: 'paymentDays',
      title: 'Payment days from a bill',
      line: "How many days a bank or card statement line may be from the books' date of the bill it pays.",
    },
  ]

export interface ExpenseMatchingDto {
  matching: ExpenseMatching
  changedByEmail: string | null
  changedAt: string | null
}

/** One save of the expense matching, for the history. */
export interface ExpenseMatchingChangeDto {
  changedAt: string
  changedByEmail: string | null
  part: 'expenses'
  changes: string[]
}

/** The words and days in force, and who last changed them (null: the defaults). */
export interface PayrollReadingDto {
  reading: PayrollReading
  changedByEmail: string | null
  changedAt: string | null
}

/** One value AI read from a payroll file, with the line of the file's own text it was found on. */
export interface AiPersonFact {
  /** The name on our lists it is, as the list keeps it. */
  name: string
  line: StatementLine
  gross: number | null
  payDate: string | null
  start: string | null
  end: string | null
}

/**
 * What AI read from one payroll file (owner's decision, 2026-10-19): the payroll run it is of (a register's pay date,
 * period and stated totals; a timesheet's or stub's period and pay date) and the people on our lists it shows. Every
 * value was found in the file's own text; a value that wasn't is never kept.
 */
export interface AiFileFacts {
  payDate: string | null
  start: string | null
  end: string | null
  totals: number[]
  people: AiPersonFact[]
  /** Why nothing was read, in plain words, when AI found nothing it could show in the file. */
  note?: string
}

/** One payroll run of the month, as its register prints it: its pay date and its pay period, the same for everyone it paid. */
export interface PayrollRunEntry {
  /** yyyy-mm-dd, in the month. */
  payDate: string
  start: string
  end: string
}

/** What a proof shows when the file it is on prints none of the month's pay dates. */
export const PAYROLL_RUN_UNKNOWN = 'Payroll Periods unknown'

/** Why the payroll reader refused a spreadsheet (`PayrollMatchFileDto.error`): past the unpacked-size limit. */
export const SHEET_TOO_LARGE = 'This spreadsheet is too large to read'
/** Why the payroll reader refused a spreadsheet: not a zip the size check could walk. */
export const SHEET_UNREADABLE = 'This spreadsheet could not be read'

/** One file of a payroll match run: staged from the zip, or (`staged: false`) a payroll document already on file. */
export interface PayrollMatchFileDto {
  id: string
  kind: PayrollDocumentKind
  fileName: string
  pages: number
  /** No text layer: nothing in it could be read, so it is matched by hand. */
  scanned: boolean
  /** Where the background job is with it: waiting, reading, read, or failed (then `error` says why). */
  status: 'waiting' | 'reading' | 'read' | 'failed'
  error: string | null
  staged: boolean
  personal: boolean
  /** It has more payroll lines than are read (MAX_PAY_LINES): only the first are, and the screen says so. */
  overLineCap: boolean
}

/**
 * How many payroll lines (a register's rows, a bank statement's payments out) are read from one file. A file with more
 * is flagged on the match screens and in the reconciliation, never cut short in silence (owner's decision, 2026-10-19).
 */
export const MAX_PAY_LINES = 2000

/** The best line one file has for one payroll item's slot, as the server read it. */
export interface PayrollCandidate {
  fileId: string
  /** The line found, or null when the file fits by its dates alone. */
  mark: StatementLine | null
  /** The exact words highlighted for this item, as the platform's highlight settings ask. */
  marks: StatementLine[]
  /** Name and amount (or pay period and amount) on the file together: enough to save without a second look. */
  sure: boolean
  /** Higher fits better; 0 is a file of the right kind that shows nothing of this item. */
  score: number
  /** A bank line that is the debit of the pay run that paid the item, not a line of the item's own amount. */
  payRun?: boolean
  /** AI read it (marked ✨ on the screen), checked against the file's text. */
  ai?: boolean
  /** Why, in plain words. */
  why: string
}

/** What the server found for one slot of one payroll item: every file that fits, best first, and its pick. */
export interface PayrollSlotMatch {
  target: 'expense' | 'wex'
  id: string
  slot: PayrollSlot
  candidates: PayrollCandidate[]
  /** The candidate Auto-Match chose (its fileId), or null when none fits or two fit equally. */
  pick: string | null
  why: string
  /**
   * The pick is a second file, different from the one already on the item as this proof, and the two disagree (pay,
   * hours or dates): both stay, and the screen says to check which is right (as the reconciliation flags it).
   */
  twoProofs?: true
}

/** How far the background job is with a run's files. */
export interface PayrollMatchProgress {
  total: number
  read: number
  failed: number
}

/** A payroll match run: the files and, for every open slot of every payroll item, what fits. */
export interface PayrollMatchRunDto {
  id: string
  replace: boolean
  expiresAt: string
  files: PayrollMatchFileDto[]
  slots: PayrollSlotMatch[]
  /** The month's payroll runs as the registers print them (pay date and period), in pay date order. */
  runs: PayrollRunEntry[]
  /**
   * Reading the files with AI, when a person asks: `available` when the server can (a key, and zero data retention
   * declared); the files AI has read (by run file id), and those it read nothing from.
   */
  ai: {
    available: boolean
    /** Before zero data retention is in place: the screen tells the person first what may be kept, and for how long. */
    beta: boolean
    read: string[]
    nothing: string[]
  }
}

/** Save: the proofs chosen, each a file of the run; the server works out its line and highlights, as Show draws them. */
export interface PayrollMatchSaveInput {
  links: {
    target: 'expense' | 'wex'
    id: string
    slot: PayrollSlot
    fileId: string
  }[]
}

/** One bank statement searched for an amount. `scanned`: it has no text layer, so nothing could be searched. */
export interface StatementSearch {
  document: DocumentDto
  pages: number
  scanned: boolean
  lines: StatementLine[]
}

/** What "Find the line" answers for one payroll item: the amount looked for, and each of the month's statements. */
export interface PayrollLineSearch {
  amount: number
  statements: StatementSearch[]
  /** Statements of the month left out of the search (it reads the newest ones first). */
  notSearched?: number
}

/** Links a payroll item to a bank statement as its evidence of payment, with the line marked. */
export interface StatementLinkInput {
  documentId: string
  mark: StatementMark
}

/** What a bulk upload of payroll documents did, and the month as it now stands. */
export interface PayrollUploadResult {
  uploaded: number
  /** The new documents' ids, in the order the files were sent. */
  documentIds: string[]
  report: ReportDetail
}

/**
 * One receipts address in Admin tools → Email administration → Receipts addresses: a workspace's current address, one
 * it used before, or one a platform admin released (GitHub issue #24). A previously used address is refused when mail
 * arrives until an admin releases it; the counts are worked out from those refused emails, never stored.
 */
export interface AdminReceiptsAddressDto {
  id: string
  /** The local part, as the workspace set it. */
  address: string
  /** `<local part>@<domain>`, when this server has a receipts domain. */
  email: string | null
  workspaceId: string
  /** The workspace's name today; null when the workspace was deleted. */
  workspaceName: string | null
  firstUsedAt: string
  /** When it stopped being the workspace's address; null while it is current. */
  removedAt: string | null
  /** Emails that arrived since removal, all refused; 0 while current, and once released. */
  receivedSinceRemoval: number
  /** When the last of them arrived; null when none has. */
  lastReceivedAt: string | null
  /** When a platform admin released it, and who (their email); null until then. */
  releasedAt: string | null
  releasedByEmail: string | null
  /** Only a previously used address not yet released is released, never a workspace's current one. */
  canRelease: boolean
}

/** GET /admin/receipts-addresses. */
export interface AdminReceiptsAddressesDto {
  items: AdminReceiptsAddressDto[]
}

/**
 * POST /admin/receipts-addresses/:id/release: the emails since removal the admin saw when they decided. Refused (409)
 * when more have arrived since.
 */
export interface ReleaseReceiptsAddressBody {
  receivedSinceRemoval: number
}

// ── Workspace payroll match (GitHub issue #22) ─────────────────────────────
// One payroll zip for the whole workspace and a month, matched against the payroll items of every engagement with a
// month for that period; each proof is filed once as a workspace document and linked from each item it proves. The
// reconciliation accounts for every person-pay found in the files. Owners run it and read the reconciliation.

/** The files whose lines are person-pays: a register's rows, a bank statement's transactions, a pay stub. */
export const PAY_LINE_KINDS = ['payroll-register', 'paystub', 'bank-statement'] as const
export type PayLineKind = (typeof PAY_LINE_KINDS)[number]

/** Where a person-pay landed: on an item's proof, guessed for one (waiting for a person), on none, or not grant-funded. */
export type PayLineState = 'matched' | 'guessed' | 'unassigned' | 'not-funded'

export const PAY_LINE_STATE_LABELS: Record<PayLineState, string> = {
  matched: 'Matched',
  guessed: 'Guessed: check it',
  unassigned: 'Unassigned',
  'not-funded': 'Not grant-funded',
}

/** A payroll item of one engagement's month, as the workspace match and its reconciliation list it. */
export interface WorkspacePayrollItemDto {
  target: 'expense' | 'wex'
  id: string
  kind: 'staff' | 'participant'
  engagementId: string
  engagementName: string
  reportId: string
  period: string
  monthStatus: ReportStatus
  /** The item's task in plain words: "Expense ISY-12" or "Jordan Sample's work-experience pay". */
  title: string
  sub: string
  /** yyyy-mm-dd: the pay period, or a staff line's date twice. */
  start: string
  end: string
  amount: number
  /** The proofs already on file for it. */
  proved: PayrollSlot[]
}

/** An engagement's month for the period, with its status: a closed or submitted one is reopened before Save. */
export interface WorkspacePayrollMonthDto {
  reportId: string
  engagementId: string
  engagementName: string
  status: ReportStatus
}

/** One person-pay found in a file and where it landed. */
export interface PayLineDto {
  /** The kept line's id once saved; `<fileId>:<n>` while a match is open. */
  id: string
  /** The workspace document, once saved; null in an open match. */
  documentId: string | null
  /** The open match's file; null once saved. */
  fileId: string | null
  fileName: string
  kind: PayLineKind
  /** The line as the file prints it (a name and pay), with its box; null for a scanned pay stub. */
  mark: StatementLine | null
  state: PayLineState
  /**
   * The item it is on (matched) or guessed for. Null when matched in an open match to a work-experience payment Save
   * will create from this pay stub (see `WorkspacePayrollRunDto.plan.stubs`).
   */
  item: Pick<
    WorkspacePayrollItemDto,
    'target' | 'id' | 'engagementId' | 'engagementName' | 'reportId' | 'period' | 'title'
  > | null
  notFunded: { reason: string; by: string; at: string } | null
  /** What needs an owner's eye (PAY_LINE_FLAG_LABELS); flagged only, nothing is changed by a flag. */
  flags: PayLineFlag[]
  /** The person on the staff list this register row or bank line is of, when one is found. */
  staff: { id: string; name: string } | null
  /**
   * Whose pay it is, as shown in the Paid column: the staff member, the name a pay stub prints, a register row's
   * person. Null when no one is read (a bank line, a scanned stub): the file name shows instead.
   */
  named?: string | null
  /**
   * What the pay is (owner's decision, 2026-11-14), shown in the Amount and Date columns: a pay stub's net pay and pay
   * period end, a register row's net and its run's pay date, a bank line's amount and date. Null where the file doesn't
   * say: never guessed.
   */
  amount?: number | null
  /** yyyy-mm-dd. */
  payDate?: string | null
}

/** A workspace payroll match: the run's files, every open slot's match across the engagements, and the person-pays. */
export interface WorkspacePayrollRunDto extends PayrollMatchRunDto {
  workspaceId: string
  period: string
  /** What this change to the month's payroll files is (`WORKSPACE_PAYROLL_MODES`). */
  mode: WorkspacePayrollMode
  /** Replace all: how many different files (by contents) the zip holds, as the screen counted them; null otherwise. */
  expectedFiles: number | null
  items: WorkspacePayrollItemDto[]
  months: WorkspacePayrollMonthDto[]
  pays: PayLineDto[]
  /** The registers that name nobody on the staff or participant lists: the run's company totals, shown once each. */
  totalsOnly: string[]
  /** What Save will do from the staff list and the participant lists, before anything is written. */
  plan: WorkspacePayrollPlanDto
  /** The month's engagements that are not set up for payroll to reach them: the review asks the owner to fix them. */
  setup?: WorkspacePayrollSetupDto[]
}

/**
 * An engagement the month's payroll cannot reach: no staff tagged to it and no participants listed ('people'), or no
 * budget line that holds payroll ('budget').
 */
export interface WorkspacePayrollSetupDto {
  engagementId: string
  engagementName: string
  missing: ('people' | 'budget')[]
}

/** Save: the proofs chosen, and the reason when a chosen item's month is closed or submitted and must be reopened. */
export interface WorkspacePayrollSaveInput extends PayrollMatchSaveInput {
  reopenReason?: string
}

/**
 * Each workspace month has one set of payroll files, and matching always comes from that set (owner's decision,
 * 2026-10-18). A change to the set is a run of one of these, checked and then saved; after any change the whole month
 * is matched again from the full set and written as a difference.
 * - replace: the uploaded zip becomes the set; files no longer in it leave.
 * - add: one or more files join the set (a file of the same name and kind takes the place of the one in the set).
 * - remove: one file leaves the set.
 * - match: the set is unchanged and matched again (a participant added, staff tagged).
 */
export const WORKSPACE_PAYROLL_MODES = ['replace', 'add', 'remove', 'match'] as const
export type WorkspacePayrollMode = (typeof WORKSPACE_PAYROLL_MODES)[number]

/** A month's set holds at most this many files; more is refused, never dropped. */
export const MAX_WORKSPACE_PAYROLL_FILES = 1000

/** POST /workspaces/:id/payroll/:period/match: start a change of the month's set by upload. */
export interface WorkspacePayrollStartInput {
  /** Default 'add'. */
  mode?: 'replace' | 'add'
  /** Replace all only, and required there: how many different files (by contents, sha256) the zip holds. */
  expected?: number
}

/** One file of a month's set. */
export interface WorkspacePayrollFileDto {
  id: string
  kind: PayrollDocumentKind
  fileName: string
  size: number
  /** The contents' sha256: the same file uploaded again is the same file. */
  sha256: string
  uploadedAt: string
  personal: boolean
  /** Its media type: a PDF opens in the viewer, any file downloads. */
  contentType: string
  /** Added (emailed in or moved here) since the month was last matched: it counts once an owner re-matches. */
  notMatchedYet: boolean
  /** Why it cannot be moved to another folder (it proves pay, or an unsaved upload holds it); null: it can. */
  cannotMove: string | null
  /** Why it cannot be renamed (its own month is closed, or an unsaved upload holds it); null: it can. */
  cannotRename: string | null
}

/** GET /workspaces/:id/payroll/:period/files: the month's set. */
export interface WorkspacePayrollFilesDto {
  workspaceId: string
  period: string
  files: WorkspacePayrollFileDto[]
  /** Owners change the set; auditors read it. */
  can: { change: boolean }
}

/** POST .../files/:documentId/move: the File Management folder a file goes to (issue #82). */
export interface MoveFileRequest {
  to: EmailedKind
}
/**
 * One file an emailed document filed, as the emailed documents inbox's Move to… lists it (owner's decision,
 * 2026-11-17): whoever emailed it, or an owner, moves it to another folder until an owner has matched it.
 */
export interface EmailedFileDto {
  id: string
  fileName: string
  /** The folder it is in now. */
  kind: EmailedKind
  /** YYYY-MM */
  period: string | null
  personal: boolean
  contentType: string
  /** Why the caller cannot move it, in plain words; null: they can. */
  cannotMove: string | null
}
/** GET workspaces/:id/emailed/:inboundId/files */
export interface EmailedFilesDto {
  inboundId: string
  files: EmailedFileDto[]
}
/** POST workspaces/:id/emailed/:inboundId/files/:documentId/move ({ to }, as MoveFileRequest): the files as they are now. */
export interface EmailedMoveDto extends EmailedFilesDto {
  /** One line for the inbox, in plain words. */
  note: string
}
/** POST .../files/:documentId/rename: the name without its extension, which stays. */
export interface RenameFileRequest {
  name: string
}
/** After a move or a rename in File Management: the month's files and receipts as they are now, and what happened. */
export interface FileManagementChangeDto {
  files: WorkspacePayrollFilesDto
  expenses: WorkspaceExpensesDto
  /** One line for the page, in plain words ("Moved X to Timesheets."). */
  note: string
}

/** Why an owner's decision on a file was dropped: the file's contents or name changed, or the file left the set. */
export type DroppedDecisionWhy = 'changed' | 'left'

export const DROPPED_DECISION_WHY_LABELS: Record<DroppedDecisionWhy, string> = {
  changed: 'The file changed',
  left: 'The file left the payroll files',
}

/**
 * An owner's decision (a proof linked by hand or a guess confirmed, or a pay marked not grant-funded) dropped because
 * the file it was made on changed or left the month's set. Kept while the same file (name and contents) stays.
 */
export interface DroppedDecisionDto {
  /** Null in a plan (not saved yet). */
  id: string | null
  fileName: string
  kind: PayrollDocumentKind
  decision: 'linked' | 'not-funded'
  why: DroppedDecisionWhy
  /** The item a linked proof was on ("Expense ISY-12"), and its engagement; null for not grant-funded. */
  itemTitle: string | null
  engagementName: string | null
  /** Who saved the change that dropped it, and when; null in a plan. */
  by: string | null
  at: string | null
}

/** The months of the workspace that can be matched, newest first. */
export interface WorkspacePayrollPeriodDto {
  period: string
  months: number
  payLines: number
}

/** The reconciliation of one month's payroll across the workspace. */
export interface PayrollReconciliationDto {
  workspaceId: string
  period: string
  pays: PayLineDto[]
  /** The bank statement's other lines (balances, vendor and card payments): no one's pay, counted and not listed. */
  otherBankLines: number
  /** The registers whose run's bank debit is found (a debit two registers of one run share counts for both). */
  registersDebited?: number
  /** Engagement payroll items with a proof still missing, and which. */
  unproved: { item: WorkspacePayrollItemDto; missing: PayrollSlot[] }[]
  /**
   * The books against the payroll files, per engagement, run and kind of payroll: the books' payroll transactions of a
   * run (by their date) and what the match put on the month for it (the staff lines it wrote, the participants'
   * payments). Null on a side that has none.
   */
  books: BooksRunDto[]
  /**
   * The engagement months with payroll in the files but no expenses imported yet: nothing to check the files against,
   * so none of their runs is in `books`.
   */
  booksNotImported?: { engagementId: string; engagementName: string; reportId: string }[]
  /** Every engagement payroll item of the month and the proofs it needs (`item.proved` says which are on file). */
  items: { item: WorkspacePayrollItemDto; needed: PayrollSlot[] }[]
  counts: Record<PayLineState, number> & { unproved: number; flagged: number }
  /**
   * People on the staff list who are on no engagement: their pay in these files proves nothing (`inFiles`), or they
   * are on the list alone. Tag them to an engagement, then match again.
   */
  staffOnNoEngagement: {
    id: string
    name: string
    inFiles: boolean
    /** Their pay on the register rows found this month (gross); null when none was found. */
    paid: number | null
    /** What payroll details charges the program for them this month: grant pay on no engagement. Null: none. */
    charged: number | null
  }[]
  /** Decisions dropped because their file changed or left the month's set, newest first. */
  dropped: DroppedDecisionDto[]
  /** Payroll items with two different files as one proof (the bookkeeper's and the match's), for the owner to check. */
  twoProofs: TwoProofsDto[]
  /** Files of the month that reached MAX_PAY_LINES: lines after it were not read. */
  filesOverLineCap: { documentId: string; fileName: string }[]
  /** Owners fix and mark; auditors read. */
  can: { change: boolean }
}

/** One run's payroll of one kind on an engagement: the books' amount and the payroll files' (the match's). */
export interface BooksRunDto {
  engagementId: string
  engagementName: string
  reportId: string
  /** The run's pay date (yyyy-mm-dd), as the books date it. */
  date: string
  kind: PayrollBudgetKind
  books: number | null
  files: number | null
}

/** Fix by hand: link a person-pay to an engagement's payroll item. */
export interface PayLineLinkInput {
  target: 'expense' | 'wex'
  id: string
}

/**
 * What a pay in the files is flagged for (GitHub issue #22): nothing is changed by a flag, an owner looks at it.
 * A pay stub: its pay or pay period could not be read, it names nobody on an engagement's participant list, it names
 * someone on more than one, the participant's engagement has no month for the period, it is another month's pay
 * (a pay belongs to the month its work was done, by its pay period, owner's decision, 2026-11-01), or its pay is not what the
 * payroll register pays them (a bank statement shows one debit per pay run, never a line per person). A register row or bank line: the person is on the staff list but on no engagement, or on no list at all.
 */
export const PAY_LINE_FLAGS = [
  'stub-unreadable',
  'no-participant',
  'several-participants',
  'no-month',
  'other-month',
  'register-disagrees',
  'duplicate',
  'named-by-ai',
  'staff-untagged',
  'not-on-a-list',
  'several-people',
  'pay-unclear',
] as const
export type PayLineFlag = (typeof PAY_LINE_FLAGS)[number]
/** The flags a pay stub's line keeps from the match that read it (the rest are worked out when the page opens). */
export type StubFlag = Extract<
  PayLineFlag,
  | 'stub-unreadable'
  | 'no-participant'
  | 'several-participants'
  | 'no-month'
  | 'other-month'
  | 'register-disagrees'
  | 'duplicate'
  | 'named-by-ai'
>

export const PAY_LINE_FLAG_LABELS: Record<PayLineFlag, string> = {
  'stub-unreadable': "The pay or pay period can't be read",
  'no-participant': 'Pay stub names someone on no participant list',
  'several-participants': 'Names someone on more than one participant list',
  'no-month': "The participant's engagement has no month for it",
  'other-month': "Paid in another month: it belongs to that month's payroll",
  'register-disagrees': 'The pay stub and the payroll register disagree',
  'named-by-ai': '✨ Matched to this person by AI: check the name',
  duplicate: 'A payment for this pay period is already on the month',
  'staff-untagged': 'On the staff list, on no engagement',
  'not-on-a-list': 'Names nobody on the staff or participant lists',
  'several-people': 'Fits more than one person on the lists',
  'pay-unclear': "Can't tell which amount is this period's pay",
}

// ── Staff and engagement staffing (GitHub issue #22) ───────────────────────
// The owner's list of the company's staff (records, not accounts) and the engagements each works on. The workspace
// payroll match links each person's timesheet, register row and bank line to the staff payroll lines of every
// engagement they are on. Owners change it; owners and auditors read it; a bookkeeper sees none of it.

/** The report lines a staff member's pay is charged on: their proofs are linked to these expense lines. */
export const STAFF_REPORT_LINES = [
  'staff-salaries',
  'staff-fringe',
] as const satisfies readonly ReportLine[]

/** One person on the staff list, with the engagements they work on. */
export interface StaffMemberDto {
  id: string
  /** Unique in the workspace, whatever its case; the payroll files are matched by it. No employee number is kept. */
  name: string
  role: string | null
  engagements: { id: string; name: string }[]
  /** Named in saved payroll proof: they can't be removed from the list (their engagements can still change). */
  inSavedProof: boolean
}

/** GET /workspaces/:id/staff and every staff change's answer. */
export interface StaffListDto {
  workspaceId: string
  staff: StaffMemberDto[]
  /** The workspace's engagements, for "+ Add person" and "+ Add engagement". */
  engagements: { id: string; name: string; code: string | null; status: EngagementStatus }[]
  /** Owners change it; auditors read. */
  can: { change: boolean }
}

/** One person to add (a pasted row) or a person's new details. An empty role is none. */
export interface StaffInput {
  name: string
  role?: string | null
}

/**
 * PUT /workspaces/:id/staff/:staffId/hours/:period: the hours an owner typed for a person's month, when the time report
 * shows none by program. Each engagement gets this pay by its hours over all the hours worked; the rest is on none.
 * `excluded`: none of that pay is charged to any grant ("exclude it or you allocate it", owner's decision, 2026-12-30),
 * with no hours.
 */
export interface StaffHoursInput {
  engagements: { id: string; hours: number }[]
  allHours: number | null
  excluded?: boolean
}

/** POST /workspaces/:id/staff: the paste import, every row at once. */
export interface StaffAddInput {
  staff: StaffInput[]
}

/**
 * One problem of a paste import or an edit, beside its field. A 400's body carries every problem at once:
 * `{ message, problems: StaffInputProblem[] }` (`row` is 1-based; 1 for an edit).
 */
export interface StaffInputProblem {
  row: number
  field: 'name' | 'role'
  message: string
}

/** Someone a payroll register names who is not on the staff list, offered for the paste import. */
export interface StaffSuggestionDto {
  name: string
  fileName: string
}

/** Where one proof was found in a file of the run: the file, and the line on it (null: the file names them, no line). */
export interface ProofSpotDto {
  fileId: string
  mark: StatementLine | null
  /** The pay run's bank debit: one line everyone paid in the run shares. */
  run?: boolean
  /** The pay date (yyyy-mm-dd) of the pay run it is of, when it is one run's: a register row, a time report, a debit. */
  payDate?: string | null
  /** Where it was found, when not by the rules: AI read it (marked ✨), or the payroll company's payroll details. */
  source?: 'ai' | 'details'
  /** With a source: the amount on that line, so a person found on several lines of one file can tell them apart. */
  amount?: number | null
}

/**
 * A payroll item with two different files as one proof (owner's decision, 2026-10-19): the one already on it (the
 * bookkeeper's) and the owner's from the payroll files. Both are kept; the owner checks which is right.
 */
export interface TwoProofsDto {
  target: 'expense' | 'wex'
  id: string
  title: string
  engagementName: string
  reportId: string
  slot: PayrollSlot
  /** "Casey Demo's pay has two different pay stubs: check which is right". */
  message: string
}

/** Someone a payroll register pays who is on no list (not the staff list, a participant list or a pay stub). */
export interface UnlistedPersonDto {
  name: string
  register: ProofSpotDto[]
  timesheet: ProofSpotDto[]
}

/** What the workspace payroll match found of one person on the staff list, before Save. */
export interface StaffFoundDto {
  staffId: string
  name: string
  engagements: { id: string; name: string }[]
  /** Their pay on the register rows found (the largest amount on each row, the gross), added up; null when none. */
  pay: number | null
  /** The run's files each proof was found in. */
  timesheet: string[]
  register: string[]
  bank: string[]
  /** Bank statements with a line of their pay's amount but not their name: a guess, checked in the reconciliation. */
  bankGuess: string[]
  /** Their pay on each run's register (gross), by the run's pay date, in pay date order; `pay` is the month's total. */
  payByRun: { payDate: string | null; amount: number }[]
  /** What payroll details charge to the grant for them, per run (#22, section 8); empty when none, or no file was given. */
  charged: { start: string | null; end: string | null; amount: number }[]
  /** Where each proof was found, line by line (one per run), for the screen's "Found, page N" and Show. */
  found: {
    timesheet: ProofSpotDto[]
    register: ProofSpotDto[]
    bank: ProofSpotDto[]
    bankGuess: ProofSpotDto[]
  }
}

/** What Save will do with one pay stub: the participant it names, and their work-experience payment from it. */
export interface StubPayDto {
  /** The run's file. */
  fileId: string
  fileName: string
  participant: {
    id: string
    name: string
    participantId: string
    engagementId: string
    engagementName: string
  } | null
  /** yyyy-mm-dd, as read from the stub; null when it could not be read. */
  payPeriodStart: string | null
  payPeriodEnd: string | null
  /** The payroll run it was paid in: the pay date it prints, else its period's end. */
  payDate: string | null
  /** Where its pay was read: by the rules, or by AI (marked ✨). */
  source: 'rules' | 'ai'
  grossAmount: number | null
  /** create: a new payment; update: the payment from this stub (or the same pay period typed by hand) changes; same: nothing to change; none: flagged. */
  action: 'create' | 'update' | 'same' | 'none'
  /** The payment it is, once there is one. */
  wexPaymentId: string | null
  /** The month it goes on. */
  reportId: string | null
  flags: StubFlag[]
  /** The payment's amount before Save (update and same); null for a new one or none. */
  previousAmount: number | null
  /** The stub's pay line, for Show; null when it was scanned. */
  payLine: StatementLine | null
  /** The pay run's bank debit Save links to the payment as its bank line; null when none was found. */
  bank: ProofSpotDto | null
  /** Their timesheet line Save attaches; null when none was found. */
  timesheet: ProofSpotDto | null
  /** Their register row Save attaches, else the run's register at its stated total (`run`); null when none. */
  register: ProofSpotDto | null
  /** The name the stub prints, when it can be read (a stub naming someone on no list shows it). */
  named: string | null
  /** A staff member's own pay stub: Save links it to their payroll lines of its run, never makes a payment. */
  staff: { id: string; name: string } | null
}

/** One file of the month's set after Save, and the engagements its proof links reach: none, it is matched to nothing. */
export interface PlanFileDto {
  fileId: string
  fileName: string
  kind: PayrollDocumentKind
  engagements: { id: string; name: string }[]
}

/** One file Save attaches to a payroll item, as which proof, and whose line on it led there. */
export interface PlanProofFileDto {
  fileId: string
  fileName: string
  kind: PayrollDocumentKind
  slot: PayrollSlot
  /** The tagged staff (a staff line) or the participant (their payment) whose line it is; empty for Auto-Match's pick. */
  people: string[]
}

/** The proof Save attaches to one payroll item (the links it adds or changes). */
export interface PlanProofDto {
  target: 'expense' | 'wex'
  /** The item; null for the work-experience payment a pay stub makes (`stubFileId`). */
  id: string | null
  stubFileId: string | null
  title: string
  engagementId: string
  engagementName: string
  reportId: string
  files: PlanProofFileDto[]
}

/** The staff and participant work Save will do, worked out from the lists and the files. */
export interface WorkspacePayrollPlanDto {
  staff: StaffFoundDto[]
  stubs: StubPayDto[]
  /** How many proof links Save will add or change (each person's proofs on each engagement's staff payroll lines). */
  links: number
  /** How many proof links Save will remove: the match no longer finds them, or their file leaves the set. */
  unlinks: number
  /** Every file of the set after Save, with the engagements it reaches; only those reach an engagement's records. */
  files: PlanFileDto[]
  /** The links Save adds or changes (`links`), by payroll item. */
  proof: PlanProofDto[]
  /** The set after Save: the files that join it, those that leave it (and why), and how many stay as they are. */
  change: {
    joining: { fileId: string; fileName: string; kind: PayrollDocumentKind }[]
    leaving: {
      documentId: string
      fileName: string
      kind: PayrollDocumentKind
      why: DroppedDecisionWhy
    }[]
    unchanged: number
    /** How many files the set holds after Save (at most MAX_WORKSPACE_PAYROLL_FILES). */
    total: number
  }
  /** Work-experience payments from pay stubs Save makes, changes and removes (a payment typed by hand is never removed). */
  payments: { create: number; update: number; remove: number }
  /**
   * The month's payroll on the budget (owner's decisions, 2026-10-20): the lines Save writes or changes from payroll
   * details, and the payroll lines already on a month that the match now counts, which Save keeps for reconciliation
   * only so the same pay is not counted twice.
   */
  payrollLines: {
    write: number
    keep: {
      reportId: string
      engagementName: string
      itemNumber: string
      date: string
      amount: number
      kind: PayrollBudgetKind
    }[]
    /**
     * Payroll details charges an engagement's month that Save cannot put on its budget: no budget line is ticked for
     * that kind. Each is left off until a line takes it.
     */
    unbudgeted: {
      reportId: string
      engagementId: string
      engagementName: string
      kind: PayrollBudgetKind
      amount: number
    }[]
    /**
     * People on several engagements whose pay this month names no program (owner's decision, 2026-12-30): split by
     * their hours on each, from the time report (`time-report`) or the hours the owner typed (`typed`); `needed` when
     * neither gives them: Save waits until the owner allocates it by hours or excludes it (`excluded`, charged to no
     * grant; owner's decision, 2026-12-30).
     */
    hours: {
      staffId: string
      name: string
      source: 'time-report' | 'typed' | 'excluded' | 'needed'
      /** Their pay this month that names no program. */
      amount: number
      /** Where the allocation puts it: each engagement's share, and what no grant is charged (`engagementId` null). */
      shares: { engagementId: string | null; amount: number }[]
      /** Staff lines an earlier save wrote for this person and month (expense ids): they carry the shares. */
      lineIds: string[]
      /** The engagements those lines are on, as Save leaves them: a share of another engagement shows as a row of its own. */
      savedOn: string[]
      /** Saved lines Save changes or removes (the allocation changed since): their chip says so. */
      changedLineIds: string[]
      /** Engagements whose saved lines Save changes (the hours changed since): their share shows as a row, with its new amount. */
      changesOn: string[]
      engagements: { id: string; name: string }[]
      typed: StaffHoursInput | null
    }[]
  }
  /** The owner's decisions Save drops, because their file changed or leaves the set. */
  dropped: DroppedDecisionDto[]
  /** Every engagement month whose proof or payments Save changes; only these are touched. */
  months: WorkspacePayrollMonthDto[]
  /** Closed or submitted months Save will reopen, with the owner's reason, to make those changes. */
  reopen: WorkspacePayrollMonthDto[]
  /**
   * Proofs Save attaches that are already on file: the same file (by its contents) is on the item, or filed on its
   * month by the bookkeeper and linked from there instead of a copy.
   */
  alreadyOnFile: number
  /** Items Save leaves with two different files as one proof, for the owner to check. */
  twoProofs: TwoProofsDto[]
  /** People the registers pay who are on no list: on no engagement until added to the staff list and tagged. */
  unlisted: UnlistedPersonDto[]
  /** Replace all: every file of the zip has arrived (`expectedFiles`); Save is refused until then. Always true otherwise. */
  complete: boolean
}

/** Which of a person's proofs were found in the month's saved payroll files. */
export interface StaffProofFound {
  timesheet: boolean
  register: boolean
  bank: boolean
}

/** One person tagged to an engagement, on its card. */
export interface EngagementCardStaffDto {
  staffId: string
  name: string
  role: string | null
  /** Their pay found in the files (register rows, gross); null when none was found. Never split across engagements. */
  pay: number | null
  /** What payroll details charges to the grant for them this month (#22, section 8); null when it charges none. */
  charged: number | null
  proof: StaffProofFound
  /** The other engagements they are tagged to ("also on …"). */
  alsoOn: { id: string; name: string }[]
}

/** One engagement's card for the month: its staff payroll charge against the pay in the files. */
export interface EngagementPayrollCardDto {
  engagementId: string
  engagementName: string
  engagementCode: string | null
  reportId: string
  monthStatus: ReportStatus
  /** A draft month the workspace's payroll match has never saved (started after it): Match again brings its payroll. */
  notMatched?: boolean
  /** Its staff payroll lines this month (Staff Salaries and Staff Fringe Benefits, the amount charged to the program). */
  charged: number
  /** What payroll details charges to the grant this month for the staff tagged to it (a shared person on each card). */
  chargedByDetails: number
  /** The month's "Workspace configuration issue" checks: a payroll category with no clear budget line (#138). */
  payrollUnclear: string[]
  /** The staff payroll kinds the files charge that no budget line of the engagement takes: left off its budget. */
  unbudgeted: PayrollBudgetKind[]
  /** The month page's budget table: each budget line's approved amount, spent before, this month and what is left. */
  lines: BudgetLineRow[]
  /** Work experience: the payments on its month, those of earlier months, and its approved WEX budget lines. */
  wex: { thisMonth: number; payments: number; before: number; approved: number }
  staffBudget: {
    /** The approved budget lines on those report lines. */
    approved: number
    /** Charged on them in the months before this one. */
    chargedBefore: number
    /** Left after this month; below zero, how much over. */
    left: number
  }
  staff: EngagementCardStaffDto[]
  /** The pay found for everyone tagged to it (each person's full pay: an upper bound). */
  payFound: number
  /** ✓ Covered by the payroll files: charged is not more than `payFound`. */
  covered: boolean
}

/** Shown above the cards for each group of engagements that share staff and are charged more than those people's pay. */
export const SHARED_STAFF_OVERCHARGED_LABEL =
  'Charged more than the pay in the files across engagements'

/** GET /workspaces/:id/payroll/:period/engagements: one card per engagement with a month for the period. */
export interface WorkspacePayrollOutputDto {
  workspaceId: string
  period: string
  engagements: EngagementPayrollCardDto[]
  /**
   * The workspace-level check (each card counts a shared person's full pay, so two cards can both look covered): for
   * each group of engagements that share tagged staff, flagged when the charges on those engagements add up to more
   * than the pay found for everyone tagged to them. Names the engagements only, never anyone's pay.
   */
  sharedStaffOvercharged: { engagements: { id: string; name: string }[] }[]
}

// ── Program names ──────────────────────────────────────────────────────────

/**
 * One program's names across the files a workspace's payroll comes in (owner's decision, 2026-11-01): the books call it
 * by a class ("Youth - Riverbend Board (In-School Youth)"), the payroll company by a project or job ("Riverbend Board
 * (In-School Youth 2026)"). A workspace keeps a list of them (`Workspace.programNames`), read from a mapping file in the
 * payroll zip's "Program names" folder (each row the same program's names) and merged with every new one. A group is
 * the engagement's when one of its names is the engagement's name, or when an owner links it.
 */
export interface ProgramNames {
  names: string[]
  /** The engagement an owner linked; null: the one of its name, if any; NOT_OURS: an owner said none of ours. */
  engagementId: string | null
}

/** A program an owner marked as none of the workspace's engagements, even when its name is one's. */
export const NOT_OURS = 'none'

/** At most this many programs, this many names each, this long each. */
export const MAX_PROGRAMS = 500
// The most names each is a system setting ('max-program-names', SYSTEM_SETTINGS).
export const MAX_PROGRAM_NAME_LENGTH = 200

/** A name as it is compared: lower case, letters and digits, single spaces ("Board/WIB (In-School…" → "board wib in school…"). */
export const programKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/**
 * The list with new rows merged in: a row's names join the program that has any of them (two programs a row names both
 * of become one, keeping the engagement either is linked to), and a row naming none is a new program. A row that would
 * join two programs linked to different engagements is left out and returned in `conflicts`, so no engagement's names
 * move to another. Nothing already in the list is dropped. Each name is looked up once (an index by its key).
 */
export function mergeProgramNames(
  had: ProgramNames[],
  rows: string[][]
): { programs: ProgramNames[]; conflicts: string[][] } {
  const programs = had.map((g) => ({ names: [...g.names], engagementId: g.engagementId }))
  const index = new Map<string, (typeof programs)[number]>()
  for (const g of programs) for (const n of g.names) index.set(programKey(n), g)
  const conflicts: string[][] = []
  for (const row of rows) {
    const names = [...new Set(row.map((n) => n.trim()).filter((n) => programKey(n)))]
    if (!names.length) continue
    const hits = [
      ...new Set(names.map((n) => index.get(programKey(n))).filter((g) => !!g)),
    ] as typeof programs
    const linked = new Set(hits.map((g) => g.engagementId).filter((e) => e !== null))
    if (linked.size > 1) {
      conflicts.push(names)
      continue
    }
    const into = hits[0] ?? { names: [], engagementId: null }
    if (!hits.length) programs.push(into)
    into.engagementId = into.engagementId ?? [...linked][0] ?? null
    const add = (n: string) => {
      const k = programKey(n)
      if (index.get(k) === into) return
      into.names.push(n)
      index.set(k, into)
    }
    for (const g of hits.slice(1)) {
      programs.splice(programs.indexOf(g), 1)
      for (const n of g.names) add(n)
    }
    for (const n of names) add(n)
  }
  return { programs, conflicts }
}

/** The program an engagement is: the one linked to it, else the one of its name; null when none. */
export function programOf(
  list: ProgramNames[],
  engagement: { id: string; name: string }
): ProgramNames | null {
  const linked = list.find((g) => g.engagementId === engagement.id)
  if (linked) return linked
  const key = programKey(engagement.name)
  return list.find((g) => !g.engagementId && g.names.some((n) => programKey(n) === key)) ?? null
}

/** The workspace's program names, with its engagements to link them to. */
export interface ProgramNamesDto {
  programs: ProgramNames[]
  engagements: { id: string; name: string }[]
  /** A file's rows left out: each would join programs linked to different engagements. */
  conflicts?: string[][]
}

/**
 * The engagements no program of the list is: none linked to it, none by its name. A timesheet's project then proves
 * nothing of it, so the owner links its program. None while the list is empty (a workspace that keeps no program names).
 */
export const engagementsWithoutProgram = <E extends { id: string; name: string }>(
  list: ProgramNames[],
  engagements: E[]
): E[] => (list.length ? engagements.filter((e) => !programOf(list, e)) : [])

/** Every name an engagement goes by in payroll files: its own, and its program's. */
export const namesOfEngagement = (
  list: ProgramNames[],
  engagement: { id: string; name: string }
): string[] => [engagement.name, ...(programOf(list, engagement)?.names ?? [])]

// ── The month's expenses from the books (owner's decision, 2026-11-09) ────────────────────────────────────────────
// The zip's accounting export holds the whole month; payroll takes the rows of a person's pay run, and every other line
// booked to an expense account is an expense. Each is routed to an engagement by its class (program names) and to a
// budget line by its account (the workspace's QuickBooks names list, which the zip's "Account mapping" folder fills).

/** Why a books line is, or is not, on an engagement. */
export const BOOKS_LINE_STATUSES = [
  'billed',
  'already-entered',
  'possible-duplicate',
  'allocation-pool',
  'no-class',
  'no-program',
  'not-ours',
  'unmapped',
  'unallowable',
  'no-budget-line',
  'payroll-account',
  'credit',
  'outside-contract',
  'month-closed',
  'dropped',
] as const
export type BooksLineStatus = (typeof BOOKS_LINE_STATUSES)[number]

export const BOOKS_LINE_STATUS_LABELS: Record<BooksLineStatus, string> = {
  billed: 'On the engagement',
  'already-entered': 'Already on the month',
  'possible-duplicate': 'Possible duplicate',
  'allocation-pool': 'Shared out by an allocation entry',
  'no-class': 'No class',
  'no-program': 'Class not in the program names',
  'not-ours': 'Program of no engagement',
  unmapped: 'Account not on the QuickBooks names list',
  unallowable: 'Unallowable',
  'no-budget-line': 'Its budget line is not on the engagement',
  'payroll-account': 'On a payroll account',
  credit: 'A credit or refund',
  'outside-contract': 'Outside the contract period',
  'month-closed': 'Month not a draft',
  dropped: 'Every bill dropped for want of its proof',
}

/** A line's share of a shared cost, as the books allocate it. */
export interface BooksAllocationDto {
  /** The whole cost shared. */
  total: number
  /** This line's share of it, 0-100. */
  percent: number
  /** 'entry': a journal entry shares out a pool (its id); 'split': the transaction itself is split by class. */
  how: 'entry' | 'split'
  entryId: string | null
  /** The transactions whose cost is shared (the pool's, or the split one). */
  sourceIds: string[]
}

/**
 * How the books charge a shared cost to every program (owner's decision, 2026-11-12): the dollars the allocation entry
 * (or the split bill) gives each class, this line's row marked. The books record the share, so the dollars are the
 * proof; the note shows them, never a rate. A dropped bill's part comes off this line's row.
 */
export interface BooksSplitDto {
  how: 'entry' | 'split'
  /** The transaction whose rows give the split: the allocation entry, or the bill split by class. */
  transactionId: string
  /** yyyy-mm-dd */
  date: string
  /** The account the cost is on, as the books name it. */
  account: string
  /** The whole cost shared: what the rows come to. */
  total: number
  rows: { className: string; amount: number; mine: boolean }[]
  /** Bills dropped for want of proof: each bill's part of the cost, and what comes off this line for it. */
  less: { transactionId: string; amount: number; off: number }[]
  /** What this line bills: its row, less the dropped bills' parts. */
  billed: number
  /** Where the split's rows are in the export (its sheet and row), the pool's row too: highlighted on its copy. */
  at: { page: number; row: number }[]
}

/**
 * A bill behind a books line (owner's decision, 2026-11-12): the transaction whose cost the line is, or one of the
 * pool's an allocation entry shares out. Its receipt proves it; an owner may drop one that has none, and the line then
 * bills its share of the rest.
 */
export interface BooksBillDto {
  transactionId: string
  date: string
  vendor: string
  /** The whole bill, as its receipt shows it. */
  amount: number
  /** The receipt that proves it: matched by its amount and date ('auto'), or chosen by an owner ('person'). */
  receipt: { documentId: string; fileName: string; by: 'auto' | 'person' } | null
  /** Where the books say it was paid from: the bank, a card, or neither said. */
  paidFrom: 'bank' | 'card' | 'other'
  /**
   * The statement line that paid it (owner's decision, 2026-11-12): the line of the month's bank or card statements with
   * its amount on a date near its own ('auto'), or chosen by an owner ('person'). Null: none found.
   */
  payment: BooksPaymentDto | null
  /** On a bill with no payment found: the statement lines that print its amount, whatever their date, to choose from. */
  paymentChoices: BooksPaymentDto[]
  dropped: boolean
}

/** One line of a month's bank or card statement that pays a bill. */
export interface BooksPaymentDto {
  documentId: string
  fileName: string
  card: boolean
  /** The line, its page and its box in PDF points. */
  line: StatementLine
  by: 'auto' | 'person'
}

/** A bill as a saved books line keeps it (Expense.booksBills). */
export interface BooksBillSaved {
  transactionId: string
  date: string
  vendor: string
  amount: number
  documentId: string | null
  /** The statement that paid it, and the line on it; null: none found. Missing on a line saved before payments were. */
  payment?: { documentId: string; page: number; text: string } | null
  dropped: boolean
}

/** A receipt of the month's workspace receipts (the zip's "Receipts" folder), as the expenses read it. */
export interface BooksReceiptDto {
  documentId: string
  fileName: string
  /**
   * The month it is filed on, when that is not this month: a receipt dated in a grace period is filed on the contract's
   * first or last month (#92). It matches this month's bills, but File Management lists it on its own month.
   */
  filedOn?: string
  /** Why it cannot be moved to a payroll folder (a locked month, a participant's record, payroll proof); null: it can. */
  cannotMove: string | null
  /** Why it cannot be renamed (its own month is closed, or an unsaved upload holds it); null: it can. */
  cannotRename: string | null
  amount: number | null
  date: string | null
  vendor: string | null
  /** The bills it proves. None: unmatched. */
  transactionIds: string[]
}

export interface BooksLineDto {
  /** Stable across saves of the same file: the transaction, the account, the class and the line's place among alike. */
  key: string
  transactionId: string
  date: string
  /**
   * The month it is saved on (YYYY-MM): its date's, or its engagement's first or last month when dated in the award's
   * grace period (#92).
   */
  period: string
  type: string
  vendor: string
  description: string
  account: string
  accountNo: string | null
  className: string
  amount: number
  /** Where it was paid from: the bank or a card, by the books' other side; null when the books do not say. */
  paidFrom: { account: string; kind: 'bank' | 'card' | 'other' } | null
  status: BooksLineStatus
  engagementId: string | null
  engagementName: string | null
  category: string | null
  budgetLineId: string | null
  budgetLineName: string | null
  allocation: BooksAllocationDto | null
  /** How the books charge the shared cost to every program: on an allocated line, null on the rest. */
  split: BooksSplitDto | null
  /** The bills behind it (on a line of an engagement; none on the rest), with their receipts. */
  bills: BooksBillDto[]
  /** A line Save wrote before: unchanged, or changed since. Null: new. */
  saved: 'same' | 'changed' | null
  /**
   * A line already on the month with the same day and amount, typed or imported (2026-12-30): the line is a possible
   * duplicate of it, left out until an owner keeps it with a reason. Null when there is none.
   */
  duplicateOf: SavedLineDto | null
  /** Why an owner kept it as a separate purchase; Save writes it on the line. */
  duplicateReason: string | null
}

/** An owner's word on a possible duplicate: kept with a reason, or left out again (null). */
export interface BooksDuplicateInput {
  period: string
  transactionId: string
  reason: string | null
}

export interface WorkspaceExpensesDto {
  workspaceId: string
  period: string
  /** The accounting export the lines are read from; null when the month's files have none. */
  file: { id: string; fileName: string } | null
  /** The QuickBooks names list, overrides included: where each account goes, and what a new one may be the same as. */
  aliases: LineAliasDto[]
  engagements: {
    id: string
    name: string
    budgetLines: { id: string; name: string }[]
  }[]
  lines: BooksLineDto[]
  /** The month's workspace receipts and the bills each proves. */
  receipts: BooksReceiptDto[]
  /**
   * Lines Save wrote before that the books no longer bill (a bill dropped, an account no longer billed, a line gone
   * from the export), on a month still a draft: Save removes them.
   */
  toRemove: { id: string; itemNumber: string; vendor: string; amount: number }[]
  /** Files of the month's QuickBooks transactions that could not be read as an export: left out, by name. */
  unread: string[]
  can: { change: boolean }
}

/** An owner's word on one bill: the receipt that proves it (null: as matched), or dropped for want of its proof. */
export interface BooksBillInput {
  period: string
  transactionId: string
  documentId?: string | null
  dropped?: boolean
}

/** An owner's word on one bill's payment: the statement line that paid it, or null to match it again. */
export interface BooksPaymentInput {
  period: string
  transactionId: string
  payment: { documentId: string; page: number; text: string } | null
}

/** What Save of the month's expenses did. */
export interface WorkspaceExpensesSavedDto {
  created: number
  updated: number
  removed: number
  expenses: WorkspaceExpensesDto
}

// ── Shared links (#236) ─────────────────────────────────────────────────────

/**
 * One transaction of the final report, as its Transaction view lists it: an expense, or a participant's pay on the form
 * line that holds it. The web app's report and a shared link (#236) both build their rows with `finalReportItems`.
 */
export interface ReportItem {
  key: string
  target: 'expense' | 'wex'
  id: string
  period: string
  line: ReportLine
  /** YYYY-MM-DD */
  date: string
  payee: string
  /** The expense's item number, or the participant's number. */
  ref: string
  what: string
  amount: number
  documents: AttachedDocument[]
  /** A split staff pay line: its pay stub's copy opens with the note of the split first (as on the month page). */
  noteFirst: boolean
  /** An expense's share: a shared cost's receipt and payment open as its own copy, the note of its share first. */
  allocationType: AllocationType | null
}

/** Every item of a month, expenses then participants' pay, each on the form line it counts on. */
export function finalReportItems(m: FinalReportMonth): ReportItem[] {
  return [
    ...m.expenses.map((e) => ({
      key: `expense:${e.id}`,
      target: 'expense' as const,
      id: e.id,
      period: m.period,
      line: e.reportLine,
      date: e.date,
      payee: e.vendor,
      ref: e.itemNumber,
      what: e.memo ?? e.budgetLineName ?? REPORT_LINE_LABELS[e.reportLine],
      amount: e.allocatedAmount,
      documents: e.documents,
      noteFirst: !!e.payrollSplit,
      allocationType: e.allocationType,
    })),
    ...(m.participantPayLine
      ? m.wexPayments.map((w) => ({
          key: `wex:${w.id}`,
          target: 'wex' as const,
          id: w.id,
          period: m.period,
          line: m.participantPayLine!,
          date: w.payPeriodEnd,
          payee: w.participantName,
          ref: w.participantNumber,
          what: `Participant pay, ${w.payPeriodStart} to ${w.payPeriodEnd}`,
          amount: w.grossAmount,
          documents: w.documents,
          noteFirst: false,
          allocationType: null,
        }))
      : []),
  ]
}

// How long a shared link lasts, how far ahead it may end, and how long a code and the page it opens last are system
// settings (SYSTEM_SETTINGS, 'shared-link-days' and the rest; Chow, 2026-12-29).

/** A transaction as it was when the link was made: kept on the link as the record of what was shared. */
export interface SharedItemSnapshot {
  key: string
  period: string
  date: string
  payee: string
  ref: string
  amount: number
}

/** What a shared link holds: chosen transactions (#236), or whole months with the funder's form of each (#237). */
export type SharedLinkKind = 'transactions' | 'funder'

/** A shared link, as its owner's list shows it. The link's address is shown once, when it is made. */
export interface SharedLinkDto {
  id: string
  kind: SharedLinkKind
  /** The months a funder link covers, 'YYYY-MM', oldest first; none on a link of transactions. */
  months: string[]
  engagementId: string
  recipientName: string
  recipientEmail: string
  /** YYYY-MM-DD: the date range the link was made from. */
  from: string
  to: string
  transactions: number
  /** The transactions it was made with, as they were then. */
  items: SharedItemSnapshot[]
  /** How many of its documents are personal (pay stubs, eligibility records). */
  personalDocuments: number
  createdByEmail: string
  /** Who made it, by their name in the app (their email when they have none). */
  createdByName: string
  createdAt: string
  expiresAt: string
  turnedOffAt: string | null
  /** When its person last opened it, if ever. */
  lastOpenedAt: string | null
}

/** A link just made: its address, shown once, and whether it was emailed. */
export interface SharedLinkCreated {
  link: SharedLinkDto
  url: string
  emailed: boolean
}

/** What the shared page shows before the code: whose link it is and where the code goes. Nothing of the records. */
export interface SharedLinkGate {
  kind: SharedLinkKind
  recipientName: string
  /** The address, partly hidden: "j•••@example.org". */
  emailHint: string
  workspaceName: string
  expiresAt: string
  /** How long a code opens the page for (the system setting). */
  sessionMinutes: number
}

/**
 * A shared link's page: the chosen transactions that are on a submitted month today, as they are now. One whose month is
 * reopened is no longer shared (Chow, 2026-12-22): it drops off, unmarked.
 */
export interface SharedReport {
  recipientName: string
  workspaceName: string
  engagement: { name: string; number: string | null; funder: string | null }
  from: string
  to: string
  expiresAt: string
  /** The words for each form line, as the report names them. */
  lineLabels: { line: ReportLine; label: string }[]
  /** Newest first. */
  items: ReportItem[]
  /** A funder link's page (#237): its months and the burn down. Null on a link of transactions. */
  funder: SharedFunderReport | null
}

/** A month a funder link covers that is submitted today: its form and the signed copy the provider sent. */
export interface SharedMonth {
  period: string
  form: ReportForm
  signedCopy: DocumentDto | null
}

export interface SharedFunderReport {
  /** Newest first. A month reopened drops off until it is submitted again. */
  months: SharedMonth[]
  /** Spent against budget, every submitted month counted; null when the engagement has no budget lines. */
  burn: Pick<ForecastData, 'engagement' | 'counted' | 'lines'> | null
}

/**
 * Find anything's records (#258): what an owner or bookkeeper finds among the records of the workspace they are in, by
 * exact words. Each kind brings at most FIND_PER_KIND, with how many matched in all. An auditor finds nothing here.
 */
export const FIND_KINDS = [
  'transaction',
  'participant',
  'staff',
  'document',
  'budget-line',
  'finding',
] as const
export type FindKind = (typeof FIND_KINDS)[number]
export const FIND_KIND_LABELS: Record<FindKind, string> = {
  transaction: 'Transactions',
  participant: 'Participants',
  staff: 'Staff',
  document: 'Documents',
  'budget-line': 'Budget lines',
  finding: 'Findings',
}
export const FIND_PER_KIND = 5
/** The most a search may type, and the fewest letters that start one. */
export const FIND_MAX_LENGTH = 100
export const FIND_MIN_LENGTH = 2

export interface FindHit {
  kind: FindKind
  id: string
  title: string
  /** What tells it apart: an amount and a date, a document's kind, a finding's state. */
  detail: string
  engagementId: string | null
  engagementName: string | null
  /** The month it is on (a transaction, a finding, a month's document), to open it there. */
  reportId: string | null
  period: string | null
  /** A document in a participant's file, which opens on the engagement's Participants. */
  participantFile?: boolean
}

export interface FindResult {
  hits: FindHit[]
  /** How many of each kind matched, shown or not. */
  total: Record<FindKind, number>
}

export * from './rule-sets'
export * from './funders'
export * from './system-settings'
export * from './source-watch'
