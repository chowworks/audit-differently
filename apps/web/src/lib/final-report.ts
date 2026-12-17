import {
  DOCUMENT_PURPOSE_LABELS,
  PAYROLL_DOCUMENT_KINDS,
  REPORT_LINE_LABELS,
  REPORT_LINES,
  type AttachedDocument,
  type FinalReport,
  type FinalReportMonth,
  type FinalReportPackageFile,
  type ReportLine,
} from '@ad/types'

/**
 * The final report's arithmetic (#187), kept out of the page so it is tested: the form as a grid of months by lines,
 * what makes up each number, the search, the export, quarters and the transaction view. Every figure comes from the submitted
 * months the API answered, the same lines their own pages and the funder's form show.
 */

/** One thing charged on the report: an expense, or a participant's pay. */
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
}

export interface GridLine {
  line: ReportLine
  label: string
  /** Approved for the whole engagement, as of its latest submitted month. */
  approved: number
}

const cents = (n: number) => Math.round(n * 100) / 100

/** The form's lines, in its order, with what is approved: the latest submitted month's budget. */
export function gridLines(months: FinalReportMonth[]): GridLine[] {
  const last = months[months.length - 1]
  return REPORT_LINES.map((line) => ({
    line,
    label: last?.lines.find((l) => l.line === line)?.label ?? REPORT_LINE_LABELS[line],
    approved: last?.lines.find((l) => l.line === line)?.budget ?? 0,
  }))
}

/** A month's figure on one line of the form, as its own page and the form show it. */
export const cellTotal = (m: FinalReportMonth, line: ReportLine) =>
  m.lines.find((l) => l.line === line)?.billedThisPeriod ?? 0

/** A month's total across every line. */
export const monthTotal = (m: FinalReportMonth) =>
  cents(m.lines.reduce((t, l) => t + l.billedThisPeriod, 0))

/** The years the submitted months fall in, oldest first. */
export const yearsOf = (months: FinalReportMonth[]) => [
  ...new Set(months.map((m) => m.period.slice(0, 4))),
]

/** Every item of a month, expenses then participants' pay, each on the form line it counts on. */
export function itemsOf(m: FinalReportMonth): ReportItem[] {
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
        }))
      : []),
  ]
}

/** What makes up one number on the form. */
export const cellItems = (m: FinalReportMonth, line: ReportLine) =>
  itemsOf(m).filter((i) => i.line === line)

/** Every item of the report. */
export const allItems = (r: FinalReport) => r.months.flatMap(itemsOf)

/** The words for one proof on an item, as the month page names it. */
export const proofLabel = (d: AttachedDocument) =>
  DOCUMENT_PURPOSE_LABELS[d.purpose as keyof typeof DOCUMENT_PURPOSE_LABELS] ?? d.purpose

/** Where the viewer reads a proof from: a payroll proof as this item's own highlighted copy, the rest as stored. */
export const proofSrc = (i: Pick<ReportItem, 'target' | 'id'>, d: AttachedDocument) =>
  (PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(d.document.kind)
    ? `/payroll/${i.target}/${i.id}/proof/${d.document.id}`
    : `/documents/${d.document.id}/file`

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

/** What the auditor typed: amounts, dates, months and words, each read as the screen shows them. */
interface Query {
  /** Numbers read as amounts; each also finds an item whose reference has it ("1001"). */
  amounts: { n: number; raw: string }[]
  dates: string[]
  /** Named months ("Sep 2026", "2026-09"). */
  months: { month: number; year?: string }[]
  /** A year alone (2000 to 2099); it also finds an item whose reference has it. */
  years: string[]
  words: string[]
}

export function parseQuery(q: string): Query {
  const out: Query = { amounts: [], dates: [], months: [], years: [], words: [] }
  const tokens = q.toLowerCase().replace(/,/g, '').split(/\s+/).filter(Boolean)
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]
    const date = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/)
    if (date) {
      const y = date[3].length === 2 ? `20${date[3]}` : date[3]
      out.dates.push(`${y}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}`)
      continue
    }
    const iso = t.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/)
    if (iso) {
      if (iso[3]) out.dates.push(t)
      else out.months.push({ month: Number(iso[2]), year: iso[1] })
      continue
    }
    const m = MONTHS.findIndex((name) => t.length >= 3 && name.startsWith(t))
    if (m >= 0) {
      const next = tokens[k + 1]
      const year = next && /^\d{4}$/.test(next) ? next : undefined
      if (year) k++
      out.months.push({ month: m + 1, year })
      continue
    }
    // A four-figure number from 2000 to 2099 alone is a year; any other number is an amount. Either also finds a
    // reference that has it.
    if (/^20\d\d$/.test(t)) {
      out.years.push(t)
      continue
    }
    const amount = t.replace(/^\$/, '')
    if (/^\d+(\.\d{1,2})?$/.test(amount)) {
      out.amounts.push({ n: Number(amount), raw: amount })
      continue
    }
    out.words.push(t)
  }
  return out
}

const nearAmount = (want: number, have: number) => Math.abs(want - have) < 1

const inMonth = (q: Query, period: string) =>
  !q.months.length ||
  q.months.some(
    (m) => (!m.year || period.slice(0, 4) === m.year) && Number(period.slice(5, 7)) === m.month
  )

const inYear = (q: Query, period: string) =>
  !q.years.length || q.years.some((y) => period.startsWith(y))

/**
 * The items a search finds: within $1 of an amount, on a date, in a month or year, or naming a payee, reference or
 * file. A number finds an amount or a reference ("1001" is item 1001 whatever it cost).
 */
export function searchItems(items: ReportItem[], q: string): ReportItem[] {
  const query = parseQuery(q)
  if (!q.trim()) return []
  return items.filter((i) => {
    const ref = i.ref.toLowerCase()
    if (!inMonth(query, i.period)) return false
    if (!inYear(query, i.period) && !query.years.some((y) => ref.includes(y))) return false
    if (query.dates.length && !query.dates.includes(i.date)) return false
    if (
      query.amounts.length &&
      !query.amounts.some((a) => nearAmount(a.n, i.amount) || ref.includes(a.raw))
    )
      return false
    const text =
      `${i.payee} ${i.ref} ${i.what} ${i.documents.map((d) => d.document.fileName).join(' ')}`.toLowerCase()
    return query.words.every((w) => text.includes(w))
  })
}

/** A month's figure on one line of the form that a search found. */
export interface FoundFigure {
  period: string
  line: ReportLine
  label: string
  amount: number
  items: number
}

/**
 * The form figures a search finds: a month's line total within $1 of an amount typed, when only amounts were typed.
 * A total made of several items matches no single item, so it is listed in its own right.
 */
export function searchFigures(r: FinalReport, q: string): FoundFigure[] {
  if (!q.trim()) return []
  const query = parseQuery(q)
  if (!query.amounts.length || query.words.length || query.dates.length) return []
  const out: FoundFigure[] = []
  for (const m of r.months)
    if (inMonth(query, m.period) && inYear(query, m.period))
      for (const l of m.lines)
        if (l.billedThisPeriod && query.amounts.some((a) => nearAmount(a.n, l.billedThisPeriod)))
          out.push({
            period: m.period,
            line: l.line,
            label: l.label,
            amount: l.billedThisPeriod,
            items: cellItems(m, l.line).length,
          })
  return out
}

/** The cells a search lands in: an item's, or a form figure within $1 of an amount typed. */
export function searchCells(r: FinalReport, q: string): Set<string> {
  const cells = new Set<string>()
  if (!q.trim()) return cells
  for (const i of searchItems(allItems(r), q)) cells.add(`${i.period}|${i.line}`)
  for (const f of searchFigures(r, q)) cells.add(`${f.period}|${f.line}`)
  return cells
}

const csvCell = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)
/** A text cell a spreadsheet would run as a formula (=, +, -, @, tab, return) starts with ' so it stays text. */
const textCell = (c: string) => csvCell(/^[=+\-@\t\r]/.test(c) ? `'${c}` : c)

/** A line's figure from the award's start to the month given, as that month's signed report states it (#214). */
export const awardToDate = (m: FinalReportMonth | undefined, line: ReportLine) =>
  m?.lines.find((l) => l.line === line)?.cumulative ?? 0

/** The year's months as quarters (#214): calendar quarters, those with a submitted month only, in order. */
export function quartersOf(
  months: FinalReportMonth[]
): { key: string; q: string; months: FinalReportMonth[] }[] {
  const out: { key: string; q: string; months: FinalReportMonth[] }[] = []
  for (const m of months) {
    const q = quarterOf(m.period)
    // Keyed by year too: with several years shown, 2025's Q3 and 2026's Q3 are two quarters (#214).
    const key = `${m.period.slice(0, 4)}-${q}`
    const at = out.find((x) => x.key === key)
    if (at) at.months.push(m)
    else out.push({ key, q, months: [m] })
  }
  return out
}

/** The quarter a month falls in: "Q3" for "2026-08". */
export const quarterOf = (period: string) =>
  `Q${Math.floor((Number(period.slice(5, 7)) - 1) / 3) + 1}`

/**
 * The transaction view (#214): every item, newest first, like a bank statement, narrowed by dates (YYYY-MM-DD, either
 * end open), a line of the form and the search.
 */
export function transactions(
  items: ReportItem[],
  f: { from?: string; to?: string; line?: ReportLine | ''; q?: string }
): ReportItem[] {
  const found = f.q?.trim() ? searchItems(items, f.q) : items
  return found
    .filter(
      (i) =>
        (!f.from || i.date >= f.from) && (!f.to || i.date <= f.to) && (!f.line || i.line === f.line)
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.ref.localeCompare(a.ref))
}

/** One file in a month's folder of Engagement Documentation, opening on the first item it proves. */
export interface MonthFile {
  document: AttachedDocument['document']
  item: ReportItem
  /** Which of the item's documents it is, for the drawer's step. */
  index: number
}

/**
 * A month's files as the audit package files them (#214): proof of program costs, payroll proof, participants' pay.
 * A file that proves several items (a bank statement) is listed once, opening on the first. A payroll file of the
 * month that no counted item cites is listed with the payroll too, opening on its own (`payrollUnlinked`).
 */
export function monthFolders(m: FinalReportMonth) {
  const out = {
    programCosts: [] as MonthFile[],
    payroll: [] as MonthFile[],
    participantPay: [] as MonthFile[],
    payrollUnlinked: [] as AttachedDocument['document'][],
  }
  const seen = new Set<string>()
  for (const item of itemsOf(m))
    item.documents.forEach((d, index) => {
      if (seen.has(d.document.id)) return
      seen.add(d.document.id)
      const to =
        item.target === 'wex'
          ? out.participantPay
          : (PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(d.document.kind)
            ? out.payroll
            : out.programCosts
      to.push({ document: d.document, item, index })
    })
  // Absent from an API that predates it (the web app and the API deploy apart).
  for (const d of m.payrollDocuments ?? [])
    if (!seen.has(d.id)) {
      seen.add(d.id)
      out.payrollUnlinked.push(d)
    }
  return out
}

/**
 * The form as the grid shows it, lines down and months across, with the year to date, the award to date and the
 * approved budget (#214).
 */
export function gridCsv(months: FinalReportMonth[]): string {
  const lines = gridLines(months)
  const last = months[months.length - 1]
  const f = (n: number) => n.toFixed(2)
  const rows: string[][] = [
    ['Line', ...months.map((m) => m.period), 'Award-to-Date Total', 'Approved budget'],
    ...lines.map((l) => [
      l.label,
      ...months.map((m) => f(cellTotal(m, l.line))),
      f(awardToDate(last, l.line)),
      f(l.approved),
    ]),
    [
      'Month total',
      ...months.map((m) => f(monthTotal(m))),
      f(cents(lines.reduce((t, l) => t + awardToDate(last, l.line), 0))),
      f(cents(lines.reduce((t, l) => t + l.approved, 0))),
    ],
  ]
  return rows.map((r) => r.map(csvCell).join(',')).join('\n')
}

/** The transaction view as shown (#214): one row per transaction, its documents' file names, and the total. */
export function transactionsCsv(items: ReportItem[], lineLabel: (l: ReportLine) => string): string {
  const rows: string[][] = [
    ['Date', 'Paid to', 'Line', 'Month reported', 'Documentation', 'Amount'],
    ...items.map((i) => [
      i.date,
      i.payee,
      lineLabel(i.line),
      i.period,
      i.documents.map((d) => d.document.fileName).join('; '),
      i.amount.toFixed(2),
    ]),
    ['Total', '', '', '', '', cents(items.reduce((t, i) => t + i.amount, 0)).toFixed(2)],
  ]
  // The amount is a number, never guarded: a refund's minus sign is its value.
  return rows
    .map((r) => r.map((c, k) => (k === r.length - 1 ? csvCell(c) : textCell(c))).join(','))
    .join('\n')
}

/** One folder or file of the zip as a tree (#214). */
export interface ZipNode {
  name: string
  /** Its whole path inside the zip's top folder: a stable key. */
  path: string
  /** A folder's folders then files, each by name; absent on a file. */
  children?: ZipNode[]
  /** A file: the record it is, or none for one the package writes itself. */
  file?: FinalReportPackageFile
  /** A folder: how many files it holds, at any depth. */
  count: number
}

/** The zip's paths as folders and files (#214): folders first, then files, each in name order. */
export function zipTree(files: FinalReportPackageFile[]): ZipNode[] {
  const root: ZipNode = { name: '', path: '', children: [], count: 0 }
  for (const f of files) {
    const parts = f.path.split('/')
    let at = root
    at.count++
    parts.slice(0, -1).forEach((name, k) => {
      const path = parts.slice(0, k + 1).join('/')
      let next = at.children!.find((c) => c.children && c.name === name)
      if (!next) at.children!.push((next = { name, path, children: [], count: 0 }))
      next.count++
      at = next
    })
    at.children!.push({ name: parts[parts.length - 1]!, path: f.path, file: f, count: 1 })
  }
  const order = (nodes: ZipNode[]): ZipNode[] =>
    nodes
      .sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name))
      .map((n) => (n.children ? { ...n, children: order(n.children) } : n))
  return order(root.children!)
}
