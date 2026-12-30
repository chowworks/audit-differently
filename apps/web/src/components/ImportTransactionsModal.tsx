import { Fragment, useState } from 'react'
import {
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  IMPORT_SKIP,
  aliasKey,
  lineKey,
  suggestAliases,
  PAYROLL_BUDGET_KIND_LABELS,
  REPORT_LINE_LABELS,
  type ImportCategories,
  type ImportColumns,
  type ImportField,
  type ImportFileDto,
  type ImportDuplicateDto,
  type ImportPayrollRowDto,
  type ImportPreviewDto,
  type ImportRequest,
  type ImportResultDto,
  type ImportRowDto,
  type ImportSuggestionDto,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { HandCard } from '@/components/HandCard'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Button, Chip, ErrorNote, Field, Modal, Stepper, inputClass } from '@/components/ui'

const STEPS = ['File', 'Columns', 'Payroll transactions', 'Maps to', 'Preview', 'Done'] as const
type Step = (typeof STEPS)[number]

// What each column is often called in an export, so the person finds it in their own file.
const FIELD_HINTS: Partial<Record<ImportField, string>> = {
  vendor: 'Often Name, Payee or Supplier in the file.',
  amount: 'Often Amount or Total; in a bank file, the money out column (Debit or Withdrawal).',
  reference: 'Often Num, Ref or Check no. Without one, each line gets IMP-1, IMP-2, …',
  category:
    "The file's category column (often Category or Split). You map each category to a budget category in the Maps to step.",
  memo: 'Often Memo or Description.',
  account: 'Often Account. An auditor uses it to match your ledger.',
}
const REQUIRED: ImportField[] = ['date', 'vendor', 'amount']
// The Add expense form's three groups, in its order.
const GROUPS: { title: string; optional?: boolean; fields: ImportField[] }[] = [
  {
    title: 'What was bought',
    // The file's money out and money in columns are another way to give the total cost, chosen under it.
    fields: ['vendor', 'date', 'amount', 'reference'],
  },
  { title: 'Where it is charged', fields: ['category'] },
  { title: 'Details', optional: true, fields: ['memo', 'account'] },
]
const WIDE: ImportField[] = ['vendor', 'reference', 'category']

/**
 * A sample file for a team that keeps no accounting system: its column names are ones the import recognises on its
 * own, so it maps itself. Fictional rows, meant to be replaced.
 */
const SAMPLE_CSV = [
  'Date,Reference,Vendor,Memo,Account,Category,Amount',
  '09/03/2026,INV-1042,Bright Path Office Supply,Printer paper and toner,6100 Office Supplies,Supplies,212.18',
  '09/08/2026,CHK-2201,Clearwater Bookkeeping LLC,September bookkeeping,6070 Accounting Fees,Contractual / Subawards,1250.00',
  '09/15/2026,CARD-0915,Lakeside Transit Co.,Bus passes for participants,6300 Program Costs,Participant / Training Costs,180.00',
].join('\r\n')

const SAMPLE_COLUMNS: [string, string][] = [
  ['Date', 'the day it was paid, as 09/03/2026 or 2026-09-03; it decides the month'],
  ['Reference', 'your invoice, check or transaction number'],
  ['Vendor', 'who was paid'],
  ['Memo', 'what it was for (optional)'],
  ['Account', 'the account in your books (optional)'],
  [
    'Category',
    'your own word for the cost; you map each one to a budget category in the Maps to step',
  ],
  ['Amount', 'what was spent, as a positive number'],
]

const downloadSample = () => {
  const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'transactions-sample.csv'
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Import transactions from a file the team exports (a QuickBooks report, or another CSV or Excel file): pick the
 * file, say which column holds what, map its categories to the engagement's budget lines, check the preview, import.
 * The file goes to the server again at each step and is never stored there.
 */
export function ImportTransactionsModal({
  engagementId,
  reportId,
  onClose,
  onImported,
}: {
  engagementId: string
  /** Opened from a month's page: the answer then carries that page. */
  reportId?: string
  onClose: () => void
  /** The engagement and the month as they now stand, so the page shows them without fetching again. */
  onImported: (result: ImportResultDto) => void
}) {
  const api = useApi()
  const [step, setStep] = useState<Step>('File')
  const [file, setFile] = useState<File | null>(null)
  const [info, setInfo] = useState<ImportFileDto | null>(null)
  const [columns, setColumns] = useState<ImportColumns>({})
  const [categories, setCategories] = useState<ImportCategories>({})
  const [preview, setPreview] = useState<ImportPreviewDto | null>(null)
  const [save, setSave] = useState(true)
  const [saveAs, setSaveAs] = useState('Books export mapping')
  const [result, setResult] = useState<ImportResultDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Asked each import: AI suggests the columns only when the person presses the button, and nothing remembers it.
  const [aiSuggested, setAiSuggested] = useState<'yes' | 'nothing' | null>(null)
  // A file with no budget-line column: each row's budget line, by its line in the file, set one by one or in bulk.
  const [rowLines, setRowLines] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState('')
  const [rowSearch, setRowSearch] = useState('')
  /** "Payroll transactions confirmation": the person's answers, by line in the file (true: payroll). */
  const [payroll, setPayroll] = useState<Record<string, boolean>>({})
  const [payrollSearch, setPayrollSearch] = useState('')
  // "Import anyway" on a possible duplicate of a line Month End Close saved, by line of the file read.
  const [importAnyway, setImportAnyway] = useState<Record<string, string>>({})
  const [duplicate, setDuplicate] = useState<ImportDuplicateDto | null>(null)
  const base = `/engagements/${engagementId}/imports`

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const form = (body?: ImportRequest) => {
    const f = new FormData()
    f.append('file', file!)
    if (body) f.append('mapping', JSON.stringify(body))
    return f
  }
  // A saved mapping is offered only when every column it names is in this file: one made for another file's columns
  // cannot be used here, so it is not listed.
  const fits = (m: ImportFileDto['mappings'][number], headers: string[]) =>
    IMPORT_FIELDS.every((f) => !m.columns[f] || headers.includes(m.columns[f] as string))
  const usable = info ? info.mappings.filter((m) => fits(m, info.headers)) : []
  // Every problem with the columns at once, beside its field, so nothing is found one at a time.
  const problems: Partial<Record<(typeof IMPORT_FIELDS)[number], string>> = {}
  if (info) {
    for (const f of IMPORT_FIELDS) {
      const v = columns[f]
      if (v && !info.headers.includes(v))
        problems[f] = `This file has no column "${v}". Choose one.`
    }
    if (!columns.date) problems.date ??= 'Choose the column that holds the date.'
    if (!columns.vendor) problems.vendor ??= 'Choose the column that holds the vendor.'
    if (!columns.amount)
      problems.amount ??= 'Choose the column that holds the total cost (in a bank file, money out).'
  }
  const problemCount = Object.keys(problems).length
  // Step 3 without a budget-line column: the rows the search finds (vendor, memo, date or amount), and those only are
  // what "Select all" selects.
  const q = rowSearch.trim().toLowerCase()
  const shownRows = !preview
    ? []
    : q
      ? preview.assignable.filter((r) =>
          [r.vendor, r.memo, r.date ?? '', r.amount == null ? '' : r.amount.toFixed(2)]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : preview.assignable
  const allShownPicked = shownRows.length > 0 && shownRows.every((r) => picked.has(String(r.line)))
  // Step 3: what still has no budget line (a value of the column, or a row of a file without one).
  const linesLeft = !preview
    ? 0
    : columns.category
      ? preview.categories.filter((c) => !categories[c.value]).length
      : preview.assignable.filter((r) => !rowLines[String(r.line)]).length
  const lineSelect = (
    value: string,
    onChange: (v: string) => void,
    label: string,
    skip = 'Skip (do not import)'
  ) =>
    info && (
      <select
        className={inputClass}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose…</option>
        {info.budgetOptions.map((i) => (
          <option key={i.key} value={i.key}>
            {i.label}
            {aliasKey(i.label) === aliasKey(REPORT_LINE_LABELS[i.reportLine])
              ? ''
              : ` (${REPORT_LINE_LABELS[i.reportLine]})`}
          </option>
        ))}
        <option value={IMPORT_SKIP}>{skip}</option>
      </select>
    )
  /**
   * "Is it the same as one of these?" (#132): names on the QuickBooks names list a value not on it may be, first those
   * this file no longer has (an account renamed in QuickBooks), each with the budget line it goes to here.
   */
  const sameAs = (value: string) => {
    if (!info || !preview || !value) return []
    const inFile = preview.categories.map((c) => c.value.trim())
    return suggestAliases(value.trim(), info.aliases, inFile, engagementId).flatMap((s) => {
      if (s.unallowable) return [{ name: s.name, key: IMPORT_SKIP, label: 'Unallowable' }]
      const o = info.budgetOptions.find((b) => lineKey(b.label) === lineKey(s.budgetLineName ?? ''))
      return o ? [{ name: s.name, key: o.key, label: o.label }] : []
    })
  }
  /** The Maps to step's top line: how many still need a budget category, and where the rest came from. */
  const lineSummary = (left: number, fromList: number, byName: number, what: 'value' | 'row') => {
    const done = [
      fromList ? `${fromList} from your financial categories list` : '',
      byName ? `${byName} matched by name` : '',
    ]
      .filter(Boolean)
      .join(', ')
    return left > 0 ? (
      <p className="ad-field-error-sum" role="status">
        {left}{' '}
        {what === 'value'
          ? left === 1
            ? 'value needs'
            : 'values need'
          : left === 1
            ? 'row needs'
            : 'rows need'}{' '}
        a Maps to choice before the next step.
        {done && <span className="text-soft"> {done}.</span>}
      </p>
    ) : (
      <p className="text-sm text-soft">
        Every {what} maps to a budget category.{done && ` ${done}.`}
      </p>
    )
  }
  /** One field's column picker: the file's columns, or "Not in this file". */
  const pick = (f: ImportField, label = IMPORT_FIELD_LABELS[f]) =>
    info && (
      <Field
        key={f}
        label={label}
        required={REQUIRED.includes(f)}
        hint={FIELD_HINTS[f]}
        error={problems[f]}
        className={WIDE.includes(f) ? 'sm:col-span-2' : ''}
      >
        <select
          className={inputClass}
          value={columns[f] ?? ''}
          onChange={(e) => setColumns({ ...columns, [f]: e.target.value || undefined })}
        >
          <option value="">Not in this file</option>
          {info.headers.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
      </Field>
    )

  // Only money paid out is imported: an older mapping's or AI's money-out column becomes the total cost.
  const outOnly = (c: ImportColumns): ImportColumns => {
    const next: ImportColumns = { ...c, amount: c.amount ?? c.debit }
    delete next.debit
    delete next.credit
    return next
  }
  const applyMapping = (id: string) => {
    const m = usable.find((x) => x.id === id)
    if (!m) return
    setColumns(outOnly(m.columns))
    setCategories(m.categories)
    setSaveAs(m.name)
  }

  const read = () =>
    run(async () => {
      const got = await api.upload<ImportFileDto>(`${base}/read`, form())
      setInfo(got)
      setAiSuggested(null)
      // The payroll answers are by line of the file read: a new file starts with none.
      setPayroll({})
      setPayrollSearch('')
      setImportAnyway({})
      setColumns(outOnly(got.guess))
      const saved = got.mappings.find((m) => m.id === got.mappingId)
      setCategories(saved?.categories ?? {})
      if (saved) setSaveAs(saved.name)
      setStep('Columns')
    })
  const suggest = () =>
    run(async () => {
      const got = await api.upload<ImportSuggestionDto>(`${base}/suggest`, form())
      if (got.columns) setColumns(outOnly({ ...got.columns, flipSign: columns.flipSign }))
      setAiSuggested(got.columns ? 'yes' : 'nothing')
    })
  const toCategories = () =>
    run(async () => {
      const got = await api.upload<ImportPreviewDto>(
        `${base}/preview`,
        form({
          columns,
          categories,
          lines: columns.category ? undefined : rowLines,
          payroll,
          importAnyway,
        })
      )
      // Values that name a budget line are pre-filled; the person confirms them and maps the rest.
      // Only this column's values: choices made for another column are dropped.
      setCategories((c) => {
        const next: typeof c = {}
        for (const v of got.categories) {
          const was = c[v.value]
          if (was) next[v.value] = was
          else if (v.match) next[v.value] = v.match
        }
        return next
      })
      setPreview(got)
      setStep(got.payroll.length ? 'Payroll transactions' : 'Maps to')
    })
  const toBudgetLines = () =>
    run(async () => {
      setPreview(
        await api.upload<ImportPreviewDto>(
          `${base}/preview`,
          form({
            columns,
            categories,
            lines: columns.category ? undefined : rowLines,
            payroll,
            importAnyway,
          })
        )
      )
      setStep('Maps to')
    })
  const toPreview = () =>
    run(async () => {
      setPreview(
        await api.upload<ImportPreviewDto>(
          `${base}/preview`,
          form({
            columns,
            categories,
            lines: columns.category ? undefined : rowLines,
            payroll,
            importAnyway,
          })
        )
      )
      setStep('Preview')
    })
  /** The person's answer on a possible duplicate's dialog (a reason imports it, null skips it): the preview is worked out again with it. */
  const chooseDuplicate = (line: number, reason: string | null) =>
    run(async () => {
      const next = { ...importAnyway }
      if (reason) next[line] = reason
      else delete next[line]
      setImportAnyway(next)
      setPreview(
        await api.upload<ImportPreviewDto>(
          `${base}/preview`,
          form({
            columns,
            categories,
            lines: columns.category ? undefined : rowLines,
            payroll,
            importAnyway: next,
          })
        )
      )
      setDuplicate(null)
    })
  const doImport = () =>
    run(async () => {
      const done = await api.upload<ImportResultDto>(
        base,
        form({
          columns,
          categories,
          lines: columns.category ? undefined : rowLines,
          payroll,
          importAnyway,
          reportId,
          aiSuggested: aiSuggested === 'yes',
          ...(save ? { saveAs } : {}),
        })
      )
      setResult(done)
      onImported(done)
      setStep('Done')
    })

  const dupLines = new Set((preview?.duplicates ?? []).map((d) => d.line))

  return (
    <Modal title="Import transactions" onClose={onClose} wide>
      <Stepper steps={STEPS} current={step} />
      <ErrorNote message={error} />

      {step === 'File' && (
        <div className="grid gap-4">
          <p className="text-sm text-soft">
            Export the transactions from your accounting system (for example, in QuickBooks:
            Reports, Transaction Report, then Export to CSV or Excel). Each row becomes an expense
            line in the month of its date. The file is read, never stored.
          </p>
          <details className="ad-import-sample">
            <summary>No accounting system? Start from a sample file</summary>
            <p className="text-sm text-soft">
              Fill one row per payment in a spreadsheet, save it as CSV, and choose it below. Keep
              these column names and the import matches them on its own:
            </p>
            <ul className="text-sm">
              {SAMPLE_COLUMNS.map(([name, what]) => (
                <li key={name}>
                  <b>{name}</b>: {what}
                </li>
              ))}
            </ul>
            <Button kind="navy" size="sm" onClick={downloadSample}>
              Download the sample (CSV)
            </Button>
            <p className="text-xs text-soft">
              Its three rows are examples: replace them with your own before you import.
            </p>
          </details>
          <Field label="File" hint="CSV or XLSX, up to 5 MB and 5,000 rows">
            <input
              type="file"
              accept=".csv,.xlsx"
              className="block w-full text-sm"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          <Actions onClose={onClose} busy={busy}>
            <Button kind="navy" onClick={read} disabled={!file || busy}>
              Next: columns
            </Button>
          </Actions>
        </div>
      )}

      {step === 'Columns' && info && (
        <div className="grid gap-4">
          {problemCount > 0 && (
            <p className="ad-field-error-sum" role="status">
              {problemCount === 1 ? '1 column needs' : `${problemCount} columns need`} a choice
              before the next step:{' '}
              {Object.keys(problems)
                .map((f) => IMPORT_FIELD_LABELS[f as (typeof IMPORT_FIELDS)[number]])
                .join(', ')}
              .
            </p>
          )}
          <p className="text-sm text-soft">
            {info.fileName}: {info.rowCount.toLocaleString('en-US')} rows.{' '}
            {aiSuggested === 'yes'
              ? 'AI suggested these from the column names alone. Check each one.'
              : info.guessedBy === 'saved'
                ? 'The columns come from your saved mapping.'
                : 'Guessed from the column names. Check each one.'}
          </p>
          {info.aiAvailable && (
            <div className="ad-ai-optin flex flex-wrap items-center gap-3">
              <span className="ad-ai-tag">✨ Optional AI Automation</span>
              <Button kind="secondary" size="sm" onClick={suggest} disabled={busy}>
                Suggest the mapping with AI
              </Button>
              <small className="text-soft">
                {aiSuggested === 'nothing'
                  ? 'AI had no suggestion; the columns are as they were.'
                  : 'Sends the column names to an AI model, not the rows. You still check each one.'}
              </small>
            </div>
          )}
          {usable.length > 0 && (
            <Field label="Saved mapping">
              <select
                className={inputClass}
                defaultValue={info.mappingId ?? ''}
                onChange={(e) => applyMapping(e.target.value)}
              >
                <option value="">None</option>
                {usable.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.matches ? ' (made for these columns)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="ad-entry">
            {GROUPS.map((g, gi) => (
              <fieldset key={g.title} className="ad-entry-group">
                <legend>
                  <b>{gi + 1}</b> {g.title}
                  {g.optional && <span className="text-soft"> (optional)</span>}
                </legend>
                {g.fields.map((f) =>
                  f === 'amount' ? (
                    <Fragment key={f}>
                      {pick('amount')}
                      <label className="ad-flip flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={!!columns.flipSign}
                          onChange={(e) => setColumns({ ...columns, flipSign: e.target.checked })}
                        />
                        Spending shows as negative amounts
                      </label>
                    </Fragment>
                  ) : (
                    pick(f)
                  )
                )}
              </fieldset>
            ))}
          </div>
          <div>
            <p className="ad-group-title">The first rows of the file</p>
            <div className="ad-tablewrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    {info.headers.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {info.sample.map((r, i) => (
                    <tr key={i}>
                      {r.map((c, j) => (
                        <td key={j}>{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Actions
            onClose={onClose}
            busy={busy}
            onBack={() => {
              setFile(null)
              setStep('File')
            }}
          >
            <Button kind="navy" onClick={toCategories} disabled={busy || problemCount > 0}>
              Next
            </Button>
          </Actions>
        </div>
      )}

      {step === 'Payroll transactions' && preview && (
        <PayrollConfirmation
          rows={preview.payroll}
          others={preview.assignable}
          answers={payroll}
          search={payrollSearch}
          onSearch={setPayrollSearch}
          onAnswer={(line, yes) => setPayroll((a) => ({ ...a, [line]: yes }))}
          onMark={(line) =>
            run(async () => {
              const next = { ...payroll, [line]: true }
              setPayroll(next)
              setPreview(
                await api.upload<ImportPreviewDto>(
                  `${base}/preview`,
                  form({
                    columns,
                    categories,
                    lines: columns.category ? undefined : rowLines,
                    payroll: next,
                    importAnyway,
                  })
                )
              )
            })
          }
        >
          <Actions onClose={onClose} busy={busy} onBack={() => setStep('Columns')}>
            <Button kind="navy" onClick={toBudgetLines} disabled={busy}>
              Next: budget lines
            </Button>
          </Actions>
        </PayrollConfirmation>
      )}

      {step === 'Maps to' && info && preview && (
        <div className="grid gap-4">
          {info.budgetOptions.length === 0 ? (
            <HandCard
              title="No budget lines yet"
              icon="📋"
              lead="Add the approved budget first, then import."
            >
              <p>
                The budget is step 4 of the engagement. Each imported line is charged to one of its
                lines.
              </p>
            </HandCard>
          ) : columns.category ? (
            <>
              {lineSummary(
                preview.categories.filter((c) => !categories[c.value]).length,
                preview.categories.filter(
                  (c) => c.match && c.from === 'list' && categories[c.value] === c.match
                ).length,
                preview.categories.filter(
                  (c) => c.match && c.from !== 'list' && categories[c.value] === c.match
                ).length,
                'value'
              )}
              <div className="ad-tablewrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>Financial Category</th>
                      <th className="ad-num">Rows</th>
                      <th className="ad-num">Amount</th>
                      <th>Maps to</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Unmatched first, by what the file brought: a row stays put while it is chosen. */}
                    {[...preview.categories]
                      .sort((a, b) => Number(!!a.match) - Number(!!b.match))
                      .map((c) => (
                        <tr key={c.value}>
                          <td>{c.value || <i>Blank</i>}</td>
                          <td className="ad-num">{c.rows}</td>
                          <td className="ad-num">{money(c.total)}</td>
                          <td>
                            {lineSelect(
                              categories[c.value] ?? '',
                              (v) => setCategories({ ...categories, [c.value]: v }),
                              `Budget line for ${c.value || 'blank rows'}`,
                              'Unallowable (not imported, not included in reports/budget)'
                            )}
                            {!categories[c.value] ? (
                              <>
                                <small className="ad-field-error">
                                  {c.value
                                    ? `"${c.value}" isn't on your financial categories list yet. Choose what it maps to.`
                                    : 'Choose a budget category, or Unallowable.'}
                                </small>
                                {sameAs(c.value).map((s) => (
                                  <button
                                    key={s.name}
                                    type="button"
                                    className="ad-chip ad-chip-info mr-1 mt-1"
                                    onClick={() =>
                                      setCategories({ ...categories, [c.value]: s.key })
                                    }
                                  >
                                    Same as {s.name} → {s.label}?
                                  </button>
                                ))}
                              </>
                            ) : c.match && categories[c.value] === c.match ? (
                              <small className="text-soft">
                                {c.from === 'list'
                                  ? '✓ Mapped in Workspace Settings'
                                  : '✓ Matched by name'}
                              </small>
                            ) : (
                              c.value && (
                                <small className="text-soft">
                                  Kept on your financial categories list when you import.
                                </small>
                              )
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              {lineSummary(
                preview.assignable.filter((r) => !rowLines[String(r.line)]).length,
                0,
                0,
                'row'
              )}
              <div className="ad-bulkbar">
                <label className="ad-search">
                  <svg
                    className="ad-search-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <circle cx="10.5" cy="10.5" r="6.5" />
                    <path d="M15.5 15.5 21 21" />
                  </svg>
                  <input
                    type="search"
                    placeholder="Search vendor, memo, date or amount"
                    aria-label="Search the rows"
                    value={rowSearch}
                    onChange={(e) => setRowSearch(e.target.value)}
                  />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={allShownPicked}
                    onChange={(e) => {
                      const next = new Set(picked)
                      for (const r of shownRows)
                        if (e.target.checked) next.add(String(r.line))
                        else next.delete(String(r.line))
                      setPicked(next)
                    }}
                  />
                  {q ? `Select all ${shownRows.length} found` : 'Select all'}
                </label>
                <span className="text-sm text-soft">{picked.size} selected</span>
                {lineSelect(bulk, setBulk, 'Budget line for the selected rows')}
                <Button
                  kind="navy"
                  size="sm"
                  disabled={!picked.size || !bulk}
                  onClick={() => {
                    const next = { ...rowLines }
                    for (const l of picked) next[l] = bulk
                    setRowLines(next)
                    setPicked(new Set())
                  }}
                >
                  Set for selected
                </Button>
              </div>
              <div className="ad-tablewrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>
                        <span className="sr-only">Select</span>
                      </th>
                      <th>Date</th>
                      <th>Vendor</th>
                      <th>Memo</th>
                      <th className="ad-num">Total cost</th>
                      <th>Maps to</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-soft">
                          No row matches &ldquo;{rowSearch}&rdquo;.
                        </td>
                      </tr>
                    )}
                    {shownRows.map((r) => {
                      const k = String(r.line)
                      return (
                        <tr key={k}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${r.vendor}`}
                              checked={picked.has(k)}
                              onChange={(e) => {
                                const next = new Set(picked)
                                if (e.target.checked) next.add(k)
                                else next.delete(k)
                                setPicked(next)
                              }}
                            />
                          </td>
                          <td className="whitespace-nowrap">{r.date ? shortDate(r.date) : ''}</td>
                          <td>{r.vendor}</td>
                          <td className="text-sm">{r.memo}</td>
                          <td className="ad-num">{r.amount == null ? '' : money(r.amount)}</td>
                          <td>
                            {lineSelect(
                              rowLines[k] ?? '',
                              (v) => setRowLines({ ...rowLines, [k]: v }),
                              `Budget line for ${r.vendor}`
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <Actions
            onClose={onClose}
            busy={busy}
            onBack={() => setStep(preview.payroll.length ? 'Payroll transactions' : 'Columns')}
          >
            <Button kind="navy" onClick={toPreview} disabled={busy || linesLeft > 0}>
              Next: preview
            </Button>
          </Actions>
        </div>
      )}

      {step === 'Preview' && preview && (
        <div className="grid gap-4">
          {/* A possible duplicate skipped is listed once, with its chip, not again under Not imported. */}
          {preview.months.length === 0 && preview.updates.length === 0 ? (
            <p className="ad-field-error-sum" role="status">
              No row is ready to import. Each one is listed below with why.
            </p>
          ) : preview.months.length === 0 ? null : (
            <div className="ad-tablewrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="ad-num">Transactions</th>
                    <th className="ad-num">Amount</th>
                    <th>
                      <span className="sr-only">Note</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.months.map((m) => (
                    <tr key={m.period}>
                      <td>{periodLabel(m.period)}</td>
                      <td className="ad-num">{m.rows}</td>
                      <td className="ad-num">{money(m.total)}</td>
                      <td>{m.isNew && <Chip tone="info">New month, started as a draft</Chip>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {preview.rows.length > 0 && <RowsTable title="To import" rows={preview.rows} />}
          {preview.updates.length > 0 && (
            <RowsTable
              title="Imported before: payroll choice changed"
              rows={preview.updates.map((u) => ({ ...u, reason: u.change }))}
            />
          )}
          {preview.duplicates.length > 0 && (
            <DuplicatesTable rows={preview.duplicates} onOpen={setDuplicate} />
          )}
          {preview.notImported.some((r) => !dupLines.has(r.line)) && (
            <RowsTable
              title="Not imported"
              rows={preview.notImported.filter((r) => !dupLines.has(r.line))}
            />
          )}
          {duplicate && (
            <DuplicateDialog
              row={duplicate}
              busy={busy}
              onClose={() => setDuplicate(null)}
              onChoose={(reason) => chooseDuplicate(duplicate.line, reason)}
            />
          )}
          <div className="grid gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
              Save this mapping for the next file
            </label>
            {save && (
              <Field label="Mapping name" hint="Saved on the workspace; the same name replaces it">
                <input
                  className={inputClass}
                  maxLength={60}
                  value={saveAs}
                  onChange={(e) => setSaveAs(e.target.value)}
                />
              </Field>
            )}
          </div>
          <Actions onClose={onClose} busy={busy} onBack={() => setStep('Maps to')}>
            <Button
              kind="navy"
              onClick={doImport}
              disabled={
                busy ||
                (preview.rows.length === 0 &&
                  preview.updates.length === 0 &&
                  !(columns.category && Object.keys(categories).length)) ||
                (save && !saveAs.trim())
              }
            >
              {preview.rows.length === 0 && preview.updates.length === 0
                ? 'Keep the category answers'
                : preview.rows.length === 0
                  ? `Change ${preview.updates.length} ${preview.updates.length === 1 ? 'line' : 'lines'}`
                  : `Import ${preview.rows.length} ${preview.rows.length === 1 ? 'transaction' : 'transactions'}${preview.updates.length ? `, change ${preview.updates.length}` : ''}`}
            </Button>
          </Actions>
        </div>
      )}

      {step === 'Done' && result && (
        <div className="grid gap-4">
          <div className="ad-done">
            <span className="ad-done-check" aria-hidden="true">
              ✓
            </span>
            <h3>
              {result.imported} {result.imported === 1 ? 'transaction' : 'transactions'} imported
            </h3>
            {result.months.length > 0 && (
              <p>into {result.months.map((m) => periodLabel(m.period)).join(', ')}</p>
            )}
          </div>
          <div className="ad-done-tiles">
            <div className="ad-tile ad-tile-ok">
              <span className="ad-tile-label">Imported</span>
              <span className="ad-tile-value">{result.imported}</span>
            </div>
            <div className="ad-tile ad-tile-ok">
              <span className="ad-tile-label">Total</span>
              <span className="ad-tile-value">{money(result.total)}</span>
            </div>
            {result.updated > 0 && (
              <div className="ad-tile ad-tile-ok">
                <span className="ad-tile-label">Payroll choice changed</span>
                <span className="ad-tile-value">{result.updated}</span>
              </div>
            )}
            <div className={`ad-tile ${result.notImported ? 'ad-tile-warn' : ''}`}>
              <span className="ad-tile-label">Not imported</span>
              <span className="ad-tile-value">{result.notImported}</span>
            </div>
          </div>
          <HandCard
            title="What to do next"
            icon="📎"
            lead="Attach the invoice and proof of payment to each new line."
          >
            <p>
              Each line now goes through its month&apos;s checks; the month page shows what is
              missing.
            </p>
          </HandCard>
          <div className="ad-actions justify-end">
            <Button kind="navy" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

function Actions({
  onClose,
  onBack,
  busy,
  children,
}: {
  onClose: () => void
  onBack?: () => void
  busy: boolean
  children: React.ReactNode
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <div>
        {onBack && (
          <Button kind="ghost" onClick={onBack} disabled={busy}>
            Back
          </Button>
        )}
      </div>
      <div className="ad-actions">
        <Button kind="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {children}
      </div>
    </div>
  )
}

/** The rows of the preview, the first 200 shown. A left-out row says why. */
function RowsTable({ title, rows }: { title: string; rows: ImportRowDto[] }) {
  const shown = rows.slice(0, 200)
  const out = rows.some((r) => r.reason)
  return (
    <div>
      <p className="ad-group-title">
        {title} ({rows.length})
      </p>
      <div className="ad-tablewrap ad-import-rows">
        <table className="ad-table">
          <thead>
            <tr>
              <th className="ad-num">Line</th>
              <th>Date</th>
              <th>Payee</th>
              <th className="ad-num">Amount</th>
              {out ? <th>Why</th> : <th>Item</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.line}>
                <td className="ad-num">{r.line}</td>
                <td>{r.date ? shortDate(r.date) : ''}</td>
                <td>{r.vendor}</td>
                <td className="ad-num">
                  {r.amount == null ? '' : money(r.amount)}
                  {r.shareOf != null && (
                    <small className="block text-soft">of {money(r.shareOf)}, shared</small>
                  )}
                </td>
                <td>{r.reason ?? r.itemNumber}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown.length && (
        <p className="mt-1 text-sm text-soft">And {rows.length - shown.length} more.</p>
      )}
    </div>
  )
}

/**
 * Rows that may be lines Month End Close already saved from the books (same date, amount and payee, or the books' same
 * transaction with another amount): skipped unless the person chooses "Import anyway" on the chip's dialog, so a cost is
 * not counted twice (2026-12-30). Each check is a chip that opens its dialog (owner's rule, 2026-12-30): yellow while
 * skipped, green once imported anyway, to see why and change it.
 */
function DuplicatesTable({
  rows,
  onOpen,
}: {
  rows: ImportDuplicateDto[]
  onOpen: (row: ImportDuplicateDto) => void
}) {
  return (
    <div>
      <p className="ad-group-title">Possible duplicates ({rows.length})</p>
      <p className="mb-2 text-sm text-soft">
        Month End Close already saved a line from the books with the same date, payee and amount.
        These rows are skipped so the cost is not counted twice. Click a chip to compare and import
        one that is a separate purchase.
      </p>
      <div className="ad-tablewrap ad-import-rows">
        <table className="ad-table">
          <thead>
            <tr>
              <th className="ad-num">Line</th>
              <th>Date</th>
              <th>Payee</th>
              <th className="ad-num">Amount</th>
              <th>Check</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.line}>
                <td className="ad-num">{r.line}</td>
                <td>{r.date ? shortDate(r.date) : ''}</td>
                <td>{r.vendor}</td>
                <td className="ad-num">{r.amount == null ? '' : money(r.amount)}</td>
                <td>
                  <Chip tone={r.importAnyway ? 'ok' : 'warn'} fill>
                    <button type="button" className="sr-chipbtn" onClick={() => onOpen(r)}>
                      {r.importAnyway ? '✓ Importing anyway' : '⚠️ Possible duplicate'}
                    </button>
                  </Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * A possible duplicate beside the line Month End Close saved. "Import anyway" asks why it is a separate purchase: the
 * reason is kept on the line it writes, so the month shows that duplicate as explained (chip rule, 2026-12-30: yellow
 * until an explanation justifies it; green shows that explanation and lets the person change it).
 */
function DuplicateDialog({
  row,
  busy,
  onClose,
  onChoose,
}: {
  row: ImportDuplicateDto
  busy: boolean
  onClose: () => void
  /** A reason imports the row; null skips it. */
  onChoose: (reason: string | null) => void
}) {
  const { saved } = row
  const [reason, setReason] = useState(row.reason ?? '')
  const facts: [string, string, string][] = [
    ['Date', row.date ? shortDate(row.date) : '', shortDate(saved.date)],
    ['Payee', row.vendor, saved.vendor],
    ['Amount', row.amount == null ? '' : money(row.amount), money(saved.amount)],
    ['Description', row.memo, saved.memo],
  ]
  const typed = reason.trim()
  return (
    <Modal title="Possible duplicate" onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-sm">
          {row.importAnyway
            ? 'You are importing this row as a separate purchase, for the reason below. It is kept on the line, and the month shows this duplicate as explained.'
            : `Month End Close already saved ${saved.itemNumber} on ${periodLabel(saved.period)} from the books, with the same date, payee and amount. Importing this row too counts the cost twice, unless it is a separate purchase.`}
        </p>
        <div className="ad-tablewrap">
          <table className="ad-table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">Detail</span>
                </th>
                <th>This file, line {row.line}</th>
                <th>Saved by Month End Close, {saved.itemNumber}</th>
              </tr>
            </thead>
            <tbody>
              {facts
                .filter(([, a, b]) => a || b)
                .map(([label, a, b]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{a}</td>
                    <td>{b}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <Field
          label="Why is this a separate purchase?"
          required
          hint="Needed to import it. Kept on the line for the auditor, e.g. a second order the same day"
        >
          <textarea
            className={inputClass}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <div className="ad-actions justify-end">
          {row.importAnyway ? (
            <>
              <Button kind="ghost" onClick={() => onChoose(null)} disabled={busy}>
                Skip it after all
              </Button>
              <Button
                kind="navy"
                onClick={() => onChoose(typed)}
                disabled={busy || !typed || typed === row.reason}
              >
                Save the reason
              </Button>
            </>
          ) : (
            <>
              <Button kind="ghost" onClick={onClose} disabled={busy}>
                Keep it skipped
              </Button>
              <Button kind="navy" onClick={() => onChoose(typed)} disabled={busy || !typed}>
                Import anyway
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

/**
 * "Payroll transactions confirmation" (owner's decisions, 2026-10-20): the rows that look like payroll (salaries,
 * payroll taxes, benefits, work-experience pay, by their account or category). They are kept out of expenses and
 * tracked for payroll reconciliation, so the pay is not counted twice: each goes to the budget line ticked for its kind
 * and counts there only until the payroll match covers the month. The person unticks any that are not payroll, and can
 * mark more.
 */
function PayrollConfirmation({
  rows,
  others,
  answers,
  search,
  onSearch,
  onAnswer,
  onMark,
  children,
}: {
  rows: ImportPayrollRowDto[]
  others: ImportRowDto[]
  answers: Record<string, boolean>
  search: string
  onSearch: (q: string) => void
  onAnswer: (line: number, yes: boolean) => void
  /** Another row marked as payroll: it joins the list. */
  onMark: (line: number) => void
  children: React.ReactNode
}) {
  const on = (r: ImportPayrollRowDto) => answers[String(r.line)] ?? r.included
  const counted = rows.filter(on)
  const q = search.trim().toLowerCase()
  const more = q
    ? others
        .filter((r) =>
          [r.vendor, r.memo, r.category, r.date ?? '', r.amount == null ? '' : r.amount.toFixed(2)]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
        .slice(0, 20)
    : []
  return (
    <div className="grid gap-4">
      <p className="text-sm">
        <b>
          These look like payroll, so they are not imported as expenses: they are tracked for
          payroll reconciliation, and the pay is never counted twice.
        </b>{' '}
        Until the month&apos;s payroll is matched, each counts on the budget line that holds its
        kind of payroll. Untick any that are not payroll.
      </p>
      <p className="text-sm text-soft">
        {counted.length} of {rows.length} counted as payroll ·{' '}
        {money(counted.reduce((t, r) => t + (r.amount ?? 0), 0))}
      </p>
      <div className="ad-tablewrap ad-import-rows">
        <table className="ad-table">
          <thead>
            <tr>
              <th>Payroll</th>
              <th>Date</th>
              <th>Payee</th>
              <th>Account</th>
              <th className="ad-num">Amount</th>
              <th>Counts on</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.line}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Line ${r.line} is payroll`}
                    checked={on(r)}
                    onChange={(e) => onAnswer(r.line, e.target.checked)}
                  />
                </td>
                <td className="whitespace-nowrap">{r.date ? shortDate(r.date) : ''}</td>
                <td>{r.vendor}</td>
                <td className="text-sm">
                  {r.account ?? r.category}
                  <span className="ad-table-sub">{PAYROLL_BUDGET_KIND_LABELS[r.kind]}</span>
                </td>
                <td className="ad-num">{r.amount == null ? '' : money(r.amount)}</td>
                <td className="text-sm">
                  {r.budgetLineName ?? (
                    <span className="text-danger">
                      No budget line holds {PAYROLL_BUDGET_KIND_LABELS[r.kind].toLowerCase()}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="ss-help">
        <summary>Mark another row as payroll</summary>
        <div className="mt-2 grid gap-2">
          <input
            className={inputClass}
            placeholder="Search payee, description, category or amount"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
          {more.length > 0 && (
            <ul className="grid gap-1 text-sm">
              {more.map((r) => (
                <li key={r.line} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {r.date ? shortDate(r.date) : ''} · {r.vendor} ·{' '}
                    {r.amount == null ? '' : money(r.amount)}
                  </span>
                  <Button size="sm" kind="navy" onClick={() => onMark(r.line)}>
                    Payroll
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
      {children}
    </div>
  )
}
