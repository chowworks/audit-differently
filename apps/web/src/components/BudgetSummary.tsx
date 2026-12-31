import { Link } from 'react-router-dom'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  PAYROLL_BUDGET_KIND_LABELS,
  REPORT_LINE_LABELS,
  type BudgetModificationDto,
  type EngagementDetail,
} from '@ad/types'
import { DocumentLink } from '@/components/DocumentLink'
import { canView, DocumentViewer } from '@/components/DocumentViewer'
import { useLoad } from '@/hooks/useApi'
import {
  approvedOn,
  beforeAfter,
  matchesModification,
  modificationNote,
  modificationsOfLine,
  signedMoney,
} from '@/lib/budget-modification'
import { money, shortDate } from '@/lib/format'
import {
  FilterBar,
  searchOf,
  type FieldChoices,
  type FilterToken,
} from '@/pages/report-layouts/FilterBar'
import '@/pages/report-layouts/report-layouts.css'
import { Button, Chip, Empty, ErrorNote, Modal } from '@/components/ui'

type Line = EngagementDetail['budgetLines'][number]

const total = (lines: Line[], f: (l: Line) => number) => lines.reduce((t, l) => t + f(l), 0)

/** A modification's net change, in its colour; a dash when there is none. */
const Mod = ({ n }: { n: number }) =>
  n ? <span className="aud-mod">{signedMoney(n)}</span> : <span className="text-soft">–</span>

/**
 * The lines as one table (GitHub issue #193): approved, then the current budget with the funder's modifications beside
 * it ("$92,000.00 (+$20,000.00 Mar 4, 2026)"), spent to date and what is left, with totals. With `onLine`, a line's
 * modifications narrow the list below to that line.
 */
function LinesTable({
  lines,
  mods,
  onLine,
}: {
  lines: Line[]
  /** The modifications, when this person may list them; null shows each change without its date. */
  mods: BudgetModificationDto[] | null
  onLine?: (l: Line) => void
}) {
  const totalNote = modificationNote(
    total(lines, (l) => l.modifications),
    []
  )
  return (
    <div className="aud-tablewrap">
      <table className="aud-table">
        <thead>
          <tr>
            <th>Budget line</th>
            <th>Rolls up to</th>
            <th className="aud-num">Approved budget</th>
            <th className="aud-num">Spent</th>
            <th className="aud-num">Left</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const left = l.current - l.spent
            const behind = mods ? modificationsOfLine(mods, l.id) : []
            const note = modificationNote(l.modifications, behind)
            return (
              <tr key={l.id}>
                <td>
                  <span className="font-semibold">{l.name}</span>
                  {l.narrative && <span className="aud-table-sub">{l.narrative}</span>}
                  {l.payroll.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {l.payroll.map((k) => (
                        <span key={k} className="aud-chip aud-chip-muted">
                          {PAYROLL_BUDGET_KIND_LABELS[k]}
                        </span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="text-sm">{REPORT_LINE_LABELS[l.reportLine]}</td>
                <td className="aud-num">
                  <span className="font-semibold">{money(l.current)}</span>
                  {note && (
                    <span className="aud-table-sub">
                      {onLine && behind.length ? (
                        <button
                          type="button"
                          className="aud-mod cursor-pointer border-0 bg-transparent p-0 hover:underline"
                          title={`See ${behind.length === 1 ? 'the modification' : 'the modifications'} to ${l.name}`}
                          onClick={() => onLine(l)}
                        >
                          {note}
                        </button>
                      ) : (
                        <span className="aud-mod">{note}</span>
                      )}
                    </span>
                  )}
                </td>
                <td className="aud-num">{money(l.spent)}</td>
                <td className={`aud-num ${left < 0 ? 'text-danger font-bold' : ''}`}>
                  {money(left)}
                </td>
              </tr>
            )
          })}
          <tr>
            <td className="font-bold">Total</td>
            <td></td>
            <td className="aud-num font-bold">
              {money(total(lines, (l) => l.current))}
              {totalNote && <span className="aud-table-sub aud-mod">{totalNote}</span>}
            </td>
            <td className="aud-num font-bold">{money(total(lines, (l) => l.spent))}</td>
            <td className="aud-num font-bold">{money(total(lines, (l) => l.current - l.spent))}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/**
 * The budget as one bar (GitHub issue #93): spent against the current budget, with what a modification added in its
 * own colour (spent darker, left lighter) and what one took away struck through past the end of the current budget.
 */
export function BudgetBar({
  approved,
  current,
  spent,
}: {
  approved: number
  current: number
  spent: number
}) {
  const scale = Math.max(approved, current) || 1
  const pct = (n: number) => `${Math.max(0, Math.min(100, (n / scale) * 100))}%`
  const base = Math.min(approved, current)
  const spentBase = Math.min(spent, base)
  const spentMod = Math.max(0, Math.min(spent, current) - approved)
  return (
    <div className="aud-progress aud-budget-bar">
      {current > approved && (
        <>
          <i
            className="aud-bar-mod"
            style={{ left: pct(approved), width: pct(current - approved) }}
          />
          <i className="aud-bar-mod-spent" style={{ left: pct(approved), width: pct(spentMod) }} />
        </>
      )}
      {current < approved && (
        <i className="aud-bar-cut" style={{ left: pct(current), width: pct(approved - current) }} />
      )}
      <i className="aud-bar-spent" style={{ left: 0, width: pct(spentBase) }} />
    </div>
  )
}

/**
 * Step 4's budget at a glance, as the participants and months steps show theirs: spent against the current budget,
 * the funder's modifications in their own colour, and the lines over budget. The lines themselves are in Manage Budget.
 */
export function BudgetSummary({
  lines,
  onManage,
  quiet = false,
}: {
  lines: Line[]
  /** Opens Manage Budget; none for an auditor, who sees the budget here only (#186). */
  onManage?: () => void
  /** An auditor: the figures, spending included, without flagging a line over budget (#186). */
  quiet?: boolean
}) {
  const approved = total(lines, (l) => l.amount)
  const current = total(lines, (l) => l.current)
  const modified = current - approved
  const spent = total(lines, (l) => l.spent)
  const pct = current ? Math.min(100, Math.round((spent / current) * 100)) : 0
  const over = quiet ? [] : lines.filter((l) => l.spent > l.current)
  return (
    <div id="budget" className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="min-w-[220px] flex-1">
        {lines.length === 0 ? (
          <p className="text-sm text-soft">
            No approved budget yet. Add one line per line of the monthly report it uses.
          </p>
        ) : (
          <>
            <div className="mb-1 flex justify-between text-sm">
              <b>
                {money(spent)} of {money(current)} spent · {lines.length} budget line
                {lines.length === 1 ? '' : 's'}
              </b>
              <span className="text-soft">{pct}%</span>
            </div>
            <BudgetBar approved={approved} current={current} spent={spent} />
            {Math.abs(modified) >= 0.005 && (
              <p className="mt-1 text-xs text-soft">
                Approved {money(approved)} ·{' '}
                <span className="aud-mod">
                  <span className="aud-swatch" style={{ background: 'var(--modified)' }} />
                  Modified {signedMoney(modified)}
                </span>
              </p>
            )}
            {over.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="aud-check-dot bad" aria-hidden="true">
                  !
                </span>
                <span className="text-xs font-bold text-danger">Over budget</span>
                {over.map((l) =>
                  onManage ? (
                    <button
                      key={l.id}
                      type="button"
                      className="aud-chip aud-chip-danger"
                      onClick={onManage}
                    >
                      {l.name} · {money(l.spent - l.current)} over
                    </button>
                  ) : (
                    <span key={l.id} className="aud-chip aud-chip-danger">
                      {l.name} · {money(l.spent - l.current)} over
                    </span>
                  )
                )}
              </div>
            )}
          </>
        )}
      </div>
      {onManage && (
        <Button size="sm" onClick={onManage}>
          Manage Budget
        </Button>
      )}
    </div>
  )
}

/**
 * One modification in full (GitHub issue #193): what the funder approved, each line before and after it, who started
 * and saved it, beside the funder's approval in the app's viewer. A draft is finished from here.
 */
function ModificationDetail({
  c,
  mods,
  m,
  onModify,
  onClose,
}: {
  c: EngagementDetail
  mods: BudgetModificationDto[]
  m: BudgetModificationDto
  onModify: (draft: BudgetModificationDto) => void
  onClose: () => void
}) {
  const doc = m.document && c.documents.find((d) => d.id === m.document!.id)
  return createPortal(
    <Modal title={`Budget modification approved ${approvedOn(m)}`} onClose={onClose} full>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {m.status === 'draft' ? (
              <Chip tone="muted" fill>
                Draft: counts nowhere yet
              </Chip>
            ) : (
              <Chip tone="ok">Saved</Chip>
            )}
            <span className="text-sm">
              Net change <Mod n={m.total} />
            </span>
          </div>
          <div>
            <h3 className="aud-group-title m-0">What the funder approved</h3>
            <p className="m-0 mt-1 text-sm">{m.description}</p>
          </div>
          {m.lines.length === 0 ? (
            <p className="m-0 text-sm text-soft">No lines changed yet.</p>
          ) : (
            <div className="aud-tablewrap">
              <table className="aud-table">
                <thead>
                  <tr>
                    <th>Budget line</th>
                    <th className="aud-num">Before</th>
                    <th className="aud-num">Change</th>
                    <th className="aud-num">After</th>
                  </tr>
                </thead>
                <tbody>
                  {m.lines.map((l, i) => {
                    const { before, after } = beforeAfter(mods, m, l, c.budgetLines)
                    return (
                      <tr key={l.budgetLineId ?? `new-${i}`}>
                        <td className="font-semibold">
                          {l.lineName}
                          {l.newReportLine && <span className="aud-table-sub">New line</span>}
                        </td>
                        <td className="aud-num">{money(before)}</td>
                        <td className="aud-num">
                          <Mod n={l.delta} />
                        </td>
                        <td className="aud-num font-semibold">{money(after)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="m-0 text-xs text-soft">
            Started by {m.createdByEmail}
            {m.savedAt ? ` · saved ${shortDate(m.savedAt)}` : ''}
          </p>
          <div className="flex flex-wrap gap-3">
            {m.status === 'draft' && (
              <Button kind="navy" onClick={() => onModify(m)}>
                Finish it
              </Button>
            )}
            <Button kind="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
        <div>
          <h3 className="aud-group-title m-0 mb-2">The funder&apos;s approval</h3>
          {!doc ? (
            <Empty>No approval attached yet.</Empty>
          ) : canView(doc) ? (
            <DocumentViewer file={doc} doc={doc} src={`/documents/${doc.id}/file`} />
          ) : (
            <DocumentLink doc={doc} />
          )}
        </div>
      </div>
    </Modal>,
    document.body
  )
}

/** "Showing 2 of 7 modifications · budget line: Supplies · Clear filter", when anything filters the list. */
function FilterNote({
  shown,
  all,
  tokens,
  text,
  onClear,
}: {
  shown: number
  all: number
  tokens: FilterToken[]
  text: string
  onClear: () => void
}) {
  if (!tokens.length && !text) return null
  const parts = [
    ...tokens.map((t) => `${t.field === 'line' ? 'budget line' : t.field}: ${t.label}`),
    text && `matching "${text}"`,
  ].filter(Boolean)
  return (
    <div className="rl-c-filternote" role="status">
      <span>
        Showing <strong>{shown}</strong> of {all} modification{all === 1 ? '' : 's'}
        {parts.length ? ` · ${parts.join(' · ')}` : ''}
      </span>
      <Button size="sm" kind="navy" onClick={onClear}>
        Clear filter
      </Button>
    </div>
  )
}

/**
 * The funder's budget modifications, newest first (GitHub issue #193): one row each, searched as the month's expenses
 * are, and opened in full beside the funder's approval. A draft counts nowhere and is finished from its row.
 */
function ModificationsList({
  c,
  mods,
  error,
  tokens,
  onTokens,
  text,
  onText,
  onModify,
}: {
  c: EngagementDetail
  mods: BudgetModificationDto[] | null
  error: string | null
  tokens: FilterToken[]
  onTokens: (t: FilterToken[]) => void
  text: string
  onText: (t: string) => void
  onModify: (draft: BudgetModificationDto | null) => void
}) {
  const [open, setOpen] = useState<BudgetModificationDto | null>(null)
  const all = mods ?? []
  const lineOptions = new Map<string, string>()
  for (const m of all)
    for (const l of m.lines) if (l.budgetLineId) lineOptions.set(l.budgetLineId, l.lineName)
  const fields: FieldChoices[] = [
    {
      field: 'line',
      hint: 'a budget line',
      options: [...lineOptions].map(([value, label]) => ({ value, label })),
    },
    {
      field: 'status',
      word: 'status',
      hint: 'draft or saved',
      options: [
        { value: 'draft', label: 'Draft' },
        { value: 'saved', label: 'Saved' },
      ].filter((o) => all.some((m) => m.status === o.value)),
    },
  ]
  const search = searchOf(text, fields)
  const rows = all.filter((m) => matchesModification(m, tokens, search))
  return (
    <section id="budget-modifications" className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="aud-group-title m-0">Budget modifications</h3>
        <Button kind="primary" size="sm" onClick={() => onModify(null)}>
          + Add a modification
        </Button>
      </div>
      <ErrorNote message={error} />
      {mods && mods.length === 0 && (
        <p className="mt-2 text-sm text-soft">
          None yet. When the funder approves a change to the budget, add it here with their
          approval: the approved budget stays as it was.
        </p>
      )}
      {all.length > 0 && (
        <div className="mt-3">
          <FilterBar
            fields={fields}
            tokens={tokens}
            onTokens={onTokens}
            text={text}
            onText={onText}
            placeholder="Search date, what was approved, amount or file · type budget line: or status:"
          />
          <FilterNote
            shown={rows.length}
            all={all.length}
            tokens={tokens}
            text={search}
            onClear={() => {
              onTokens([])
              onText('')
            }}
          />
          {rows.length === 0 ? (
            <Empty>No modification matches this filter.</Empty>
          ) : (
            <div className="aud-tablewrap">
              <table className="aud-table">
                <thead>
                  <tr>
                    <th>Approved on</th>
                    <th>What the funder approved</th>
                    <th>Lines changed</th>
                    <th className="aud-num">Net change</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m) => (
                    <tr
                      key={m.id}
                      className="cursor-pointer hover:bg-alt"
                      onClick={() => setOpen(m)}
                    >
                      <td className="whitespace-nowrap">
                        <button
                          type="button"
                          className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-accent hover:underline"
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpen(m)
                          }}
                        >
                          {approvedOn(m)}
                        </button>
                      </td>
                      <td className="max-w-[360px] truncate text-sm" title={m.description}>
                        {m.description}
                      </td>
                      <td className="text-sm">
                        {m.lines.map((l) => l.lineName).join(', ') || (
                          <span className="text-soft">None yet</span>
                        )}
                      </td>
                      <td className="aud-num">
                        <Mod n={m.total} />
                      </td>
                      <td>
                        {m.status === 'draft' ? (
                          <Chip tone="muted" fill>
                            Draft
                          </Chip>
                        ) : (
                          <Chip tone="ok">Saved</Chip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {open && (
        <ModificationDetail
          c={c}
          mods={all}
          m={open}
          onModify={(d) => {
            setOpen(null)
            onModify(d)
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}

/**
 * Manage Budget: every line with approved, current (with the funder's modifications beside it), spent and left.
 * Owners and bookkeepers set the approved budget from an Excel file only (GitHub issue #98): Upload budget, and Budget
 * history for the files saved before. A change the funder approves later is a budget modification (#93, #193), listed
 * under the lines one row each.
 */
export function ManageBudgetModal({
  engagement: c,
  onUpload,
  onHistory,
  onDraft,
  onModify,
  onClose,
}: {
  engagement: EngagementDetail
  onUpload: () => void
  onHistory: () => void
  /** Opens "Draft from document" (#113); the button is hidden when the server cannot read documents. */
  onDraft: () => void
  /** Opens a new modification (null) or a draft to finish. */
  onModify: (draft: BudgetModificationDto | null) => void
  onClose: () => void
}) {
  const lines = c.budgetLines
  const listed = c.canManage && lines.length > 0
  const { data: mods, error } = useLoad<BudgetModificationDto[]>(
    listed ? `/engagements/${c.id}/budget-modifications` : null
  )
  const [tokens, setTokens] = useState<FilterToken[]>([])
  const [text, setText] = useState('')
  const showLine = (l: Line) => {
    setTokens([{ field: 'line', value: l.id, label: l.name }])
    setText('')
    document.getElementById('budget-modifications')?.scrollIntoView({ behavior: 'smooth' })
  }
  return (
    <Modal title="Manage Budget" onClose={onClose} wide>
      {lines.length === 0 ? (
        <p className="text-sm text-soft">
          No budget lines yet.
          {c.canManage && ' Download the budget template, fill it in, and upload it.'}
        </p>
      ) : (
        <LinesTable lines={lines} mods={mods} onLine={listed ? showLine : undefined} />
      )}
      {c.canManage && (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button kind="navy" size="sm" onClick={onUpload}>
            Upload budget
          </Button>
          {lines.length > 0 && (
            <Link
              className="aud-btn aud-btn-navy aud-btn-sm"
              to={`/engagements/${c.id}/budget`}
              onClick={onClose}
            >
              Burn rate and forecast →
            </Link>
          )}
          <Button size="sm" onClick={onHistory}>
            Budget history
          </Button>
          {/* #113 prefill (surface 2) — only when the server can read documents. */}
          {c.aiAvailable && (
            <Button size="sm" onClick={onDraft}>
              ✨ Draft from document
            </Button>
          )}
        </div>
      )}
      {listed && (
        <ModificationsList
          c={c}
          mods={mods}
          error={error}
          tokens={tokens}
          onTokens={setTokens}
          text={text}
          onText={setText}
          onModify={onModify}
        />
      )}
    </Modal>
  )
}
