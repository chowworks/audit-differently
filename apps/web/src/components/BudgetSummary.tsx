import {
  PAYROLL_BUDGET_KIND_LABELS,
  REPORT_LINE_LABELS,
  type BudgetModificationDto,
  type EngagementDetail,
} from '@ad/types'
import { DocumentLink } from '@/components/DocumentLink'
import { useLoad } from '@/hooks/useApi'
import { signedMoney } from '@/lib/budget-modification'
import { money, shortDate } from '@/lib/format'
import { Button, Chip, ErrorNote, Modal } from '@/components/ui'

type Line = EngagementDetail['budgetLines'][number]

const total = (lines: Line[], f: (l: Line) => number) => lines.reduce((t, l) => t + f(l), 0)

/** A modification's net change, in its colour; a dash when there is none. */
const Mod = ({ n }: { n: number }) =>
  n ? <span className="ad-mod">{signedMoney(n)}</span> : <span className="text-soft">–</span>

/**
 * The lines as one table: approved, the funder's modifications and the current budget (GitHub issue #93, B-06), then
 * spent to date and what is left of the current budget, with totals. With `showList`, a modified amount scrolls to
 * the modifications behind it.
 */
function LinesTable({ lines, showList }: { lines: Line[]; showList: boolean }) {
  return (
    <div className="ad-tablewrap">
      <table className="ad-table">
        <thead>
          <tr>
            <th>Budget line</th>
            <th>Rolls up to</th>
            <th className="ad-num">Approved</th>
            <th className="ad-num">Modifications</th>
            <th className="ad-num">Current</th>
            <th className="ad-num">Spent</th>
            <th className="ad-num">Left</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const left = l.current - l.spent
            return (
              <tr key={l.id}>
                <td>
                  <span className="font-semibold">{l.name}</span>
                  {l.narrative && <span className="ad-table-sub">{l.narrative}</span>}
                  {l.payroll.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {l.payroll.map((k) => (
                        <span key={k} className="ad-chip ad-chip-muted">
                          {PAYROLL_BUDGET_KIND_LABELS[k]}
                        </span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="text-sm">{REPORT_LINE_LABELS[l.reportLine]}</td>
                <td className="ad-num">{money(l.amount)}</td>
                <td className="ad-num">
                  {l.modifications && showList ? (
                    <button
                      type="button"
                      className="cursor-pointer border-0 bg-transparent p-0 hover:underline"
                      title="See the modifications"
                      onClick={() =>
                        document
                          .getElementById('budget-modifications')
                          ?.scrollIntoView({ behavior: 'smooth' })
                      }
                    >
                      <Mod n={l.modifications} />
                    </button>
                  ) : (
                    <Mod n={l.modifications} />
                  )}
                </td>
                <td className="ad-num font-semibold">{money(l.current)}</td>
                <td className="ad-num">{money(l.spent)}</td>
                <td className={`ad-num ${left < 0 ? 'text-danger font-bold' : ''}`}>
                  {money(left)}
                </td>
              </tr>
            )
          })}
          <tr>
            <td className="font-bold">Total</td>
            <td></td>
            <td className="ad-num font-bold">{money(total(lines, (l) => l.amount))}</td>
            <td className="ad-num font-bold">
              <Mod n={total(lines, (l) => l.modifications)} />
            </td>
            <td className="ad-num font-bold">{money(total(lines, (l) => l.current))}</td>
            <td className="ad-num font-bold">{money(total(lines, (l) => l.spent))}</td>
            <td className="ad-num font-bold">{money(total(lines, (l) => l.current - l.spent))}</td>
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
    <div className="ad-progress ad-budget-bar">
      {current > approved && (
        <>
          <i
            className="ad-bar-mod"
            style={{ left: pct(approved), width: pct(current - approved) }}
          />
          <i className="ad-bar-mod-spent" style={{ left: pct(approved), width: pct(spentMod) }} />
        </>
      )}
      {current < approved && (
        <i className="ad-bar-cut" style={{ left: pct(current), width: pct(approved - current) }} />
      )}
      <i className="ad-bar-spent" style={{ left: 0, width: pct(spentBase) }} />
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
  /** An auditor: the approved budget only, without spending or over-budget warnings, the team's to act on (#186). */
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
            {quiet ? (
              <p className="mb-1 text-sm">
                <b>
                  {money(current)} approved · {lines.length} budget line
                  {lines.length === 1 ? '' : 's'}
                </b>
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
              </>
            )}
            {Math.abs(modified) >= 0.005 && (
              <p className="mt-1 text-xs text-soft">
                Approved {money(approved)} ·{' '}
                <span className="ad-mod">
                  <span className="ad-swatch" style={{ background: 'var(--modified)' }} />
                  Modified {signedMoney(modified)}
                </span>
              </p>
            )}
            {over.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="ad-check-dot bad" aria-hidden="true">
                  !
                </span>
                <span className="text-xs font-bold text-danger">Over budget</span>
                {over.map((l) =>
                  onManage ? (
                    <button
                      key={l.id}
                      type="button"
                      className="ad-chip ad-chip-danger"
                      onClick={onManage}
                    >
                      {l.name} · {money(l.spent - l.current)} over
                    </button>
                  ) : (
                    <span key={l.id} className="ad-chip ad-chip-danger">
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
 * The funder's budget modifications, newest first (GitHub issue #93, B-06): each with its date, what it changed line
 * by line, and the funder's approval, which opens in the viewer. A draft counts nowhere and is finished from here.
 */
function ModificationsList({
  c,
  onModify,
}: {
  c: EngagementDetail
  onModify: (draft: BudgetModificationDto | null) => void
}) {
  const { data: mods, error } = useLoad<BudgetModificationDto[]>(
    `/engagements/${c.id}/budget-modifications`
  )
  return (
    <section id="budget-modifications" className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="ad-group-title m-0">Budget modifications</h3>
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
      {mods && mods.length > 0 && (
        <ul className="mt-3 grid gap-3">
          {mods.map((m) => {
            const doc = m.document && c.documents.find((d) => d.id === m.document!.id)
            return (
              <li key={m.id} className="rounded-card border border-line p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <b>{shortDate(`${m.effectiveDate}T12:00:00.000Z`)}</b>
                  {m.status === 'draft' ? (
                    <Chip tone="muted" fill>
                      Draft
                    </Chip>
                  ) : (
                    <Chip tone="ok">Saved</Chip>
                  )}
                  <Mod n={m.total} />
                  <span className="ml-auto text-sm">
                    {doc ? (
                      <DocumentLink doc={doc}>Funder&apos;s approval</DocumentLink>
                    ) : (
                      <span className="text-soft">No approval attached yet</span>
                    )}
                  </span>
                </div>
                <p className="m-0 mt-1 text-sm">{m.description}</p>
                <p className="m-0 mt-1 text-xs text-soft">
                  {m.lines
                    .map(
                      (l) =>
                        `${l.lineName}${l.newReportLine ? ' (new line)' : ''} ${signedMoney(l.delta)}`
                    )
                    .join(' · ') || 'No lines changed yet'}
                  {' · '}
                  started by {m.createdByEmail}
                </p>
                {m.status === 'draft' && (
                  <Button kind="navy" size="sm" className="mt-2" onClick={() => onModify(m)}>
                    Finish it
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/**
 * Manage Budget: every line with approved, modifications, current, spent and left. Owners and bookkeepers set the
 * approved budget from an Excel file only (GitHub issue #98): Upload budget, and Budget history for the files saved
 * before. A change the funder approves later is a budget modification (#93), listed under the lines.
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
  return (
    <Modal title="Manage Budget" onClose={onClose} wide>
      {lines.length === 0 ? (
        <p className="text-sm text-soft">
          No budget lines yet.
          {c.canManage && ' Download the budget template, fill it in, and upload it.'}
        </p>
      ) : (
        <LinesTable lines={lines} showList={c.canManage} />
      )}
      {c.canManage && (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button kind="navy" size="sm" onClick={onUpload}>
            Upload budget
          </Button>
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
      {c.canManage && lines.length > 0 && <ModificationsList c={c} onModify={onModify} />}
    </Modal>
  )
}
