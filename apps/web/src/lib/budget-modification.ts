import type {
  AwardCite,
  BudgetModificationDto,
  BudgetModificationInput,
  BudgetModificationRead,
  EngagementDetail,
  ReportLine,
} from '@ad/types'

type Line = EngagementDetail['budgetLines'][number]

/** A line the modification adds, as typed: its name, monthly report line and amount. `key` only tells rows apart. */
export interface NewLineRow {
  key: string
  name: string
  reportLine: ReportLine | ''
  amount: string
}

/** The budget modification form as typed (GitHub issue #93): each amount is the text in its box. */
export interface ModificationForm {
  /** YYYY-MM-DD: the date the funder approved the change. */
  effectiveDate: string
  description: string
  /** The change typed beside each budget line, by its id: "+500", "-1,200.50", or empty for none. */
  changes: Record<string, string>
  added: NewLineRow[]
}

/** A signed dollar amount as people type it ("+500", "-1,200.50", "$75"): the number, null when empty, NaN if unreadable. */
export function parseChange(text: string): number | null {
  const t = text.replace(/[\s$,]/g, '')
  if (t === '') return null
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN
  return Math.round(Number(t) * 100) / 100
}

/** The form a modification starts from: today, nothing typed. */
export function emptyForm(today: string): ModificationForm {
  return { effectiveDate: today, description: '', changes: {}, added: [] }
}

/**
 * The form filled in from a contract modification read with AI (#93), and where each value was read: by line id for a
 * change to a budget line, by row key for a line it adds. The date it states replaces the date box (which starts at
 * today); the description fills the box only while it is empty; a change it read replaces that line's box. The person
 * checks all of it.
 */
export function formFromRead(
  f: ModificationForm,
  read: BudgetModificationRead,
  newKey: () => string
): { form: ModificationForm; sources: Record<string, AwardCite | null> } {
  const sources: Record<string, AwardCite | null> = {}
  const changes = { ...f.changes }
  for (const c of read.changes) {
    changes[c.budgetLineId] = c.delta > 0 ? `+${c.delta}` : String(c.delta)
    sources[c.budgetLineId] = c.cite
  }
  const added = [...f.added]
  for (const l of read.newLines) {
    const key = newKey()
    added.push({ key, name: l.name, reportLine: l.reportLine ?? '', amount: String(l.delta) })
    sources[key] = l.cite
  }
  return {
    form: {
      effectiveDate: read.effectiveDate ?? f.effectiveDate,
      description: f.description.trim() ? f.description : (read.description ?? ''),
      changes,
      added,
    },
    sources,
  }
}

/** The key `ReadFilled` keeps the description under. */
export const READ_DESCRIPTION = 'description'

/**
 * What the last reading filled in: each key it set (a budget line's id, a new line's row key, `READ_DESCRIPTION`),
 * with the person's own value underneath (null when there was none). Reading again first takes this back, so a change
 * is never counted twice; a value the person edits afterwards is theirs and leaves this record.
 */
export type ReadFilled = Record<string, string | null>

/** The form without what the last reading filled in; everything the person typed stays. */
export function withoutRead(f: ModificationForm, filled: ReadFilled): ModificationForm {
  const rows = new Set(f.added.map((r) => r.key))
  const changes = { ...f.changes }
  for (const [key, own] of Object.entries(filled)) {
    if (key === READ_DESCRIPTION || rows.has(key)) continue
    if (own === null) delete changes[key]
    else changes[key] = own
  }
  return {
    ...f,
    description: READ_DESCRIPTION in filled ? (filled[READ_DESCRIPTION] ?? '') : f.description,
    changes,
    added: f.added.filter((r) => !(r.key in filled)),
  }
}

/** What a reading filled in, given the form it was applied to (`base`) and the form it made (`next`). */
export function filledBy(
  base: ModificationForm,
  next: ModificationForm,
  sources: Record<string, unknown>
): ReadFilled {
  const filled: ReadFilled = {}
  for (const key of Object.keys(sources)) filled[key] = base.changes[key] ?? null
  if (next.description !== base.description) filled[READ_DESCRIPTION] = base.description
  return filled
}

/** Two changes added together, written as the form writes a change ("+2500", "-100"). */
export function addedChange(a: string | null | undefined, b: string | null | undefined): string {
  const n = (t: string | null | undefined) => {
    const v = parseChange(t ?? '')
    return v === null || Number.isNaN(v) ? 0 : v
  }
  const total = Math.round((n(a) + n(b)) * 100) / 100
  return total > 0 ? `+${total}` : String(total)
}

/**
 * "Add to {line} instead": a new line's amount moves onto an existing line's change, added to anything already
 * there. What reading filled in follows it, keeping the person's own part of the line apart.
 */
export function movedOnto(
  f: ModificationForm,
  filled: ReadFilled,
  key: string,
  lineId: string
): { form: ModificationForm; filled: ReadFilled } {
  const row = f.added.find((r) => r.key === key)
  if (!row) return { form: f, filled }
  const next = { ...filled }
  if (key in filled) {
    if (!(lineId in filled)) next[lineId] = f.changes[lineId] ?? null
  } else if (lineId in filled) next[lineId] = addedChange(filled[lineId], row.amount)
  delete next[key]
  return {
    form: {
      ...f,
      changes: { ...f.changes, [lineId]: addedChange(f.changes[lineId], row.amount) },
      added: f.added.filter((r) => r.key !== key),
    },
    filled: next,
  }
}

/**
 * A draft's new lines come back from the server with new row keys; this maps each old key to the new one, by the
 * line's name (a budget line's name is its key), so what the form tracks per row follows it.
 */
export function rowKeysAfterWrite(
  before: ModificationForm,
  after: ModificationForm
): Record<string, string> {
  const byName = new Map(after.added.map((r) => [r.name.trim().toLowerCase(), r.key]))
  const keys: Record<string, string> = {}
  for (const r of before.added) {
    const k = byName.get(r.name.trim().toLowerCase())
    if (k) keys[r.key] = k
  }
  return keys
}

/** A draft as the form shows it again: its date, description, each change and each new line. */
export function formOf(m: BudgetModificationDto): ModificationForm {
  const changes: Record<string, string> = {}
  const added: NewLineRow[] = []
  m.lines.forEach((l, i) => {
    if (l.budgetLineId) changes[l.budgetLineId] = String(l.delta)
    else
      added.push({
        key: `saved-${i}`,
        name: l.lineName,
        reportLine: l.newReportLine ?? '',
        amount: String(l.delta),
      })
  })
  return { effectiveDate: m.effectiveDate, description: m.description, changes, added }
}

/**
 * Every problem with the form at once, by field (`effectiveDate`, `description`, `document`, `lines`,
 * `change:<line id>`, `name:<row key>`, `reportLine:<row key>`, `amount:<row key>`). Saving needs the funder's
 * approval and at least one change; a draft needs neither, so it can be finished later.
 */
export function formProblems(
  f: ModificationForm,
  lines: Pick<Line, 'id' | 'name'>[],
  opts: { saving: boolean; hasDocument: boolean }
): Record<string, string> {
  const p: Record<string, string> = {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.effectiveDate))
    p.effectiveDate = 'Enter the date the funder approved it'
  if (!f.description.trim()) p.description = 'Say what the funder approved'
  else if (f.description.trim().length > 2000) p.description = 'Keep it under 2,000 characters'
  if (opts.saving && !opts.hasDocument) p.document = 'Attach the funder’s approval to save'
  let changes = 0
  for (const l of lines) {
    const n = parseChange(f.changes[l.id] ?? '')
    if (n === null) continue
    if (Number.isNaN(n)) p[`change:${l.id}`] = 'Enter an amount, like +500 or -1,200'
    else if (n !== 0) changes++
  }
  const taken = new Set(lines.map((l) => l.name.trim().toLowerCase()))
  const seen = new Set<string>()
  for (const r of f.added) {
    const name = r.name.trim()
    const key = name.toLowerCase()
    if (!name) p[`name:${r.key}`] = 'Name the new line'
    else if (taken.has(key))
      p[`name:${r.key}`] = 'The budget already has this line: change it above'
    else if (seen.has(key)) p[`name:${r.key}`] = 'This line is added twice'
    seen.add(key)
    if (!r.reportLine) p[`reportLine:${r.key}`] = 'Choose its monthly report line'
    const n = parseChange(r.amount)
    if (n === null || Number.isNaN(n) || n <= 0)
      p[`amount:${r.key}`] = 'Enter the amount the funder approved for it'
    else changes++
  }
  if (opts.saving && changes === 0) p.lines = 'Change at least one line, or add one'
  return p
}

/** The fields still to fix, in words, for the line at the top of the form. */
export function fieldsToFix(p: Record<string, string>): string[] {
  const keys = Object.keys(p)
  const has = (prefix: string) => keys.some((k) => k === prefix || k.startsWith(`${prefix}:`))
  return [
    has('effectiveDate') && 'the date',
    has('description') && 'the description',
    has('document') && 'the funder’s approval',
    (has('change') || has('lines')) && 'the changes',
    (has('name') || has('reportLine') || has('amount')) && 'the new lines',
  ].filter((x): x is string => !!x)
}

/** The form as the API takes it: only the lines with a change, and the new lines. */
export function inputOf(f: ModificationForm, documentId: string | null): BudgetModificationInput {
  return {
    effectiveDate: f.effectiveDate,
    description: f.description.trim(),
    documentId,
    lines: Object.entries(f.changes)
      .map(([budgetLineId, text]) => ({ budgetLineId, delta: parseChange(text) }))
      .filter((l): l is { budgetLineId: string; delta: number } => !!l.delta),
    newLines: f.added.map((r) => ({
      name: r.name.trim(),
      reportLine: r.reportLine as ReportLine,
      delta: parseChange(r.amount) ?? 0,
    })),
  }
}

/** A change as the screens show it: "+$500.00", "−$1,200.00". */
export function signedMoney(n: number): string {
  const abs = Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  return n < 0 ? `−${abs}` : `+${abs}`
}

/** The day a modification was approved, as the screens show it: "Mar 4, 2026". */
export const approvedOn = (m: Pick<BudgetModificationDto, 'effectiveDate'>) =>
  new Date(`${m.effectiveDate}T12:00:00.000Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })

/** The saved modifications that change a budget line (#193): a draft counts nowhere. */
export const modificationsOfLine = (mods: BudgetModificationDto[], lineId: string) =>
  mods.filter((m) => m.status === 'saved' && m.lines.some((l) => l.budgetLineId === lineId))

/**
 * What the Approved budget column says after a line's amount (#193): "(+$20,000.00 Mar 4, 2026)" for one modification,
 * "(+$15,000.00, 2 modifications)" for more, the change alone when the list is not known, '' when there is none.
 */
export function modificationNote(net: number, mods: BudgetModificationDto[]): string {
  if (!mods.length) return Math.abs(net) >= 0.005 ? `(${signedMoney(net)})` : ''
  if (mods.length === 1) return `(${signedMoney(net)} ${approvedOn(mods[0]!)})`
  return `(${signedMoney(net)}, ${mods.length} modifications)`
}

/** The step a modification opens at (#193): a new one at the start, a draft at its check, or its upload without a file. */
export const wizardStart = (draft: Pick<BudgetModificationDto, 'document'> | null): 0 | 1 | 2 =>
  !draft ? 0 : draft.document ? 2 : 1

/** The search's chips (#193): a budget line (its id) or a status. */
export interface ModificationFilter {
  field: 'line' | 'status' | (string & {})
  value: string
}

/**
 * The words a search matches, amounts as typed without $ and commas, as the month page's search does; the screen's
 * minus sign (−) reads as a hyphen, so "−$500.00" and "-500" find the same change.
 */
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[$,]/g, '')
    .replace(/\u2212/g, '-')

/**
 * Whether a modification shows under the search (#193): every chip holds (a budget line it changes, its status), and
 * every word typed is in its date (as typed or as shown), what the funder approved, its lines' names, an amount, the
 * file's name or who started it.
 */
export function matchesModification(
  m: BudgetModificationDto,
  filters: ModificationFilter[],
  text: string
): boolean {
  for (const f of filters) {
    if (f.field === 'line' && !m.lines.some((l) => l.budgetLineId === f.value)) return false
    if (f.field === 'status' && m.status !== f.value) return false
  }
  const words = plain(text).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  // Each amount with and without its sign, as the screen shows a change ("+$20,000.00", "−$500.00").
  const amount = (n: number) => {
    const sign = n < 0 ? '-' : '+'
    const abs = Math.abs(n)
    return `${abs.toFixed(2)} ${abs} ${sign}${abs.toFixed(2)} ${sign}${abs}`
  }
  const hay = plain(
    [
      m.effectiveDate,
      approvedOn(m),
      m.description,
      m.document?.fileName,
      m.createdByEmail,
      amount(m.total),
      ...m.lines.flatMap((l) => [l.lineName, amount(l.delta)]),
    ]
      .filter(Boolean)
      .join(' ')
  )
  return words.every((w) => hay.includes(w))
}

/** The order the funder's changes happened in: by the day approved, then the day saved. */
const happenedBefore = (a: BudgetModificationDto, b: BudgetModificationDto) =>
  a.effectiveDate < b.effectiveDate ||
  (a.effectiveDate === b.effectiveDate && (a.savedAt ?? '') < (b.savedAt ?? ''))

/**
 * A budget line before and after one modification (#193): a saved one from the approved amount plus the saved
 * modifications before it; a draft from the current budget, which it would change next. A draft's new line starts at 0.
 */
export function beforeAfter(
  mods: BudgetModificationDto[],
  m: BudgetModificationDto,
  change: BudgetModificationDto['lines'][number],
  lines: Pick<Line, 'id' | 'amount' | 'current'>[]
): { before: number; after: number } {
  const line = change.budgetLineId ? lines.find((l) => l.id === change.budgetLineId) : undefined
  let before = 0
  if (line && m.status === 'draft') before = line.current
  else if (line)
    before =
      line.amount +
      mods
        .filter((o) => o.id !== m.id && o.status === 'saved' && happenedBefore(o, m))
        .flatMap((o) => o.lines)
        .filter((l) => l.budgetLineId === line.id)
        .reduce((t, l) => t + l.delta, 0)
  return { before, after: before + change.delta }
}
