import { useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type {
  EngagementSummary,
  ForecastWatch,
  ReceiptsInboxDto,
  ReportDetail,
  WorkspaceDetail,
} from '@ad/types'
import { Fold } from '@/components/Fold'
import { EmailInBox } from '@/components/ReceiptsInbox'
import { Card, Chip, FullDemoChip } from '@/components/ui'
import { useLoad } from '@/hooks/useApi'
import { useDataChanged } from '@/hooks/useChanged'
import { useMonths } from '@/hooks/useMonths'
import { chipMoney } from '@/lib/forecast'
import { nextPeriod, periodLabel, shortDate } from '@/lib/format'
import {
  closingMonth,
  dueOf,
  inMonth,
  monthPath,
  monthState,
  otherOpenMonths,
  readyToClose,
  workspacePath,
} from '@/nav/places'
import {
  BudgetChip,
  ForecastBar,
  budgetWords,
  EngagementsTable,
  overNow,
} from '@/pages/EngagementsTable'
import { closingsOf } from '@/pages/closings'
import { useMonthModal } from '@/pages/MonthModal'
import { AddEngagement } from '@/pages/WorkspacePage'
import { useOwnerActions } from '@/pages/WorkspaceActions'
import { expenseRows, monthPayrollRows } from '@/pages/workspace-reconcile'
import { WorkspaceSetup } from '@/pages/WorkspaceSetup'
import './owner-home.css'

const monthWord = (period: string) => periodLabel(period).split(' ')[0]!
const shortDay = (iso: string) => shortDate(iso).replace(/, \d{4}$/, '')
const few = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const listed = (parts: string[]) =>
  parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

/** Every open award's budget and forecast in this workspace (#97); null while it loads. */
export function useWatch(workspaceId: string | null): ForecastWatch[] | null {
  const { data, reload } = useLoad<ForecastWatch[]>(workspaceId ? '/forecasts' : null)
  useDataChanged(() => {
    if (workspaceId) void reload()
  })
  return useMemo(
    () => data?.filter((w) => w.workspaceId === workspaceId) ?? null,
    [data, workspaceId]
  )
}

/** How many of a month's charges have every proof on file, and how many there are: the rows its page shows, counted. */
export function proofOf(r: ReportDetail): { ok: number; all: number } {
  const rows = [...expenseRows(null, [r]), ...monthPayrollRows([r])]
  return { ok: rows.filter((x) => 'missing' in x && !x.missing.length).length, all: rows.length }
}

/**
 * An owner's Home in a workspace: the month being closed, what each engagement needs this month, the budgets to look at
 * and every engagement. It stays on a month until every report for it is submitted or its due day has passed.
 */
export function OwnerHome({
  w,
  engagements,
}: {
  w: WorkspaceDetail
  engagements: EngagementSummary[]
}) {
  const today = new Date()
  const period = closingMonth(engagements, today)
  const month = monthWord(period)
  const { months } = useMonthsById(w.id, period)
  const watch = useWatch(w.id)
  const { data: inbox } = useLoad<ReceiptsInboxDto>(`/workspaces/${w.id}/receipts-inbox`)
  const actions = useOwnerActions(w.id, w.bookkeepersSeeStaffPayroll !== false)
  const { openMonth, monthModal } = useMonthModal()

  const closings = closingsOf(engagements, period, months, today)
  const { all: of, toApprove, unmatched, approved, working, submitted: done } = closings
  const ready = [...toApprove, ...unmatched]
  const fixes = working.reduce((n, x) => n + (x.s.report?.openBlockers ?? 0), 0)
  const matched = !!closings.matched
  const payrollKnown = !!months
  const due = of.length ? of.map((x) => dueOf(x.c, period)).sort()[0]! : null

  // Over already comes first, open months counted; the rest are what the forecast projects.
  const gone = (watch ?? []).filter(overNow)
  const projected = (watch ?? []).filter((f) => !f.notReady && !overNow(f))
  const early = (watch?.length ?? 0) - projected.length - gone.length
  const out = projected
    .filter((f) => f.total.status === 'over')
    .sort((a, b) => (a.total.left ?? 0) - (b.total.left ?? 0))
  const under = projected
    .filter((f) => f.total.status === 'under')
    .sort((a, b) => (b.total.left ?? 0) - (a.total.left ?? 0))
  const red = [...gone, ...out]
  const look = [...red, ...under.slice(0, Math.max(0, 4 - red.length))]
  const others = under.length + red.length - look.length

  const waits = [
    toApprove.length &&
      `${few(toApprove.length, 'closing')} ${toApprove.length === 1 ? 'is' : 'are'} ready for you`,
    unmatched.length &&
      `${few(unmatched.length, 'closing')} ${unmatched.length === 1 ? 'waits' : 'wait'} on payroll`,
    approved.length &&
      `${few(approved.length, 'month')} ${approved.length === 1 ? 'is' : 'are'} approved and ready to sign`,
    working.length &&
      `${few(working.length, 'engagement')} still ${working.length === 1 ? 'needs' : 'need'} work`,
    gone.length && `${few(gone.length, 'budget')} ${gone.length === 1 ? 'is' : 'are'} over`,
    out.length && `${few(out.length, 'budget')} will run out early`,
  ].filter((x): x is string => !!x)

  const steps = [
    {
      name: 'Match payroll & timecards',
      note: !payrollKnown ? ' ' : matched ? 'Matched' : 'Next: one zip for the workspace',
      done: matched,
    },
    {
      name: 'Review expenses',
      note: fixes
        ? `${fixes} to fix in ${few(working.filter((x) => x.s.report?.openBlockers).length, 'engagement')}`
        : working.length
          ? `${few(working.length, 'engagement')} not finished`
          : 'Nothing left to fix',
      done: of.length > 0 && !working.length,
    },
    {
      name: 'Approve each closing',
      note: `${approved.length + done.length} approved · ${ready.length} ready`,
      done: of.length > 0 && !working.length && !ready.length,
    },
    {
      name: 'Sign & submit',
      note: `${done.length} of ${of.length} submitted${due ? ` · due ${shortDay(due)}` : ''}`,
      done: of.length > 0 && done.length === of.length,
    },
  ]
  const at = steps.findIndex((s) => !s.done)
  const close = `${workspacePath(w.id, 'close')}?period=${period}`
  const others12 = otherOpenMonths(engagements, period, today)
  const toFile = (inbox?.items ?? []).filter(
    (i) => i.status === 'unmatched' || i.status === 'failed'
  ).length
  // The rest of what waits on an owner; emailed documents and the month's payroll have their own places on this page.
  const also = actions.filter((a) => a.key === 'staffing')

  const row = (
    x: (typeof of)[number],
    note: ReactNode,
    action: ReactNode,
    /** Before the payroll match, a month's charges are its expenses alone. */
    before = false
  ) => {
    const r = x.s.report
    const p = r && months?.get(r.id)
    const proof = p && proofOf(p)
    const cells = (
      <>
        <span className="oh-who">
          <b className="aud-name2">{x.c.name}</b>
          <small className={x.s.late ? 'text-danger' : ''}>{note}</small>
        </span>
        <span className="oh-num">
          {r && (
            <>
              {chipMoney(r.billedThisPeriod)}
              <small>{before ? 'before payroll' : 'charged'}</small>
            </>
          )}
        </span>
        <span className="oh-num">
          {proof && proof.all > 0 && (
            <>
              {proof.ok} of {proof.all}
              <small>have proof</small>
            </>
          )}
        </span>
        <span className="oh-act">{action}</span>
      </>
    )
    return (
      <li key={x.c.id} data-zoom={`eng:${x.c.id}${r ? ` report:${r.id}` : ''}`}>
        {r ? (
          <button type="button" className="oh-row" onClick={() => openMonth(r.id)}>
            {cells}
          </button>
        ) : (
          <Link to={monthPath(x.c, period)} className="oh-row">
            {cells}
          </Link>
        )}
      </li>
    )
  }
  const press = (words: string) => <span className="aud-btn aud-btn-navy aud-btn-sm">{words}</span>
  const see = (words: string) => <span className="aud-linkbtn">{words}</span>

  const left =
    toApprove.length + unmatched.length + approved.length + working.length + also.length > 0
  const submittedRows = (
    <ul>
      {done.map((x) =>
        row(
          x,
          `Submitted ${shortDay(x.s.report!.submittedAt ?? '')}`,
          <Chip tone="ok">Submitted</Chip>
        )
      )}
    </ul>
  )
  // The next three dates: this month's reports still due, then what comingUp finds.
  const soon = [
    ...(due && done.length < of.length
      ? [
          {
            on: due,
            text: `${month} reports due for ${few(of.length - done.length, 'engagement')}`,
          },
        ]
      : []),
    ...comingUp(engagements, period, today),
  ]
    .sort((a, b) => a.on.localeCompare(b.on))
    .slice(0, 3)

  return (
    <>
      <div className="aud-head">
        <div>
          <p className="aud-eyebrow">
            {w.name} ·{' '}
            {today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}{' '}
            {w.featuredDemo && <FullDemoChip />}
          </p>
          <h1 className="aud-h1">Close {periodLabel(period)}</h1>
          <p className="aud-sub">
            {of.length === 0
              ? `No engagement has a report for ${month}.`
              : done.length === of.length
                ? `Every ${month} report is submitted.`
                : `${of.length - done.length} of ${of.length} ${month} reports are still to submit${due ? ` by ${shortDay(due)}` : ''}.`}{' '}
            {waits.length ? `${capital(listed(waits))}.` : ''}
          </p>
        </div>
      </div>

      <section className="aud-card oh-hero">
        {others12
          .filter((p) => p < period)
          .map((p) => (
            <OpenMonth key={p} w={w} engagements={engagements} period={p} today={today} />
          ))}
        <div className="oh-close">
          <div className="oh-close-head">
            <div>
              <h2>Month End Close for {month}</h2>
              <p>
                Match the workspace&apos;s payroll, review expenses, then approve each
                engagement&apos;s closing.
              </p>
            </div>
            <Link to={close} className="aud-btn aud-btn-navy">
              {matched || approved.length + done.length ? 'Continue' : 'Start'} Month End Close →
            </Link>
          </div>
          <ol className="oh-track">
            {steps.map((s, i) => (
              <li
                key={s.name}
                className={s.done ? 'is-done' : i === at ? 'is-now' : ''}
                aria-current={i === at ? 'step' : undefined}
              >
                <i aria-hidden="true">{s.done ? '✓' : i + 1}</i>
                <span>
                  <b>{s.name}</b>
                  <small>{s.note}</small>
                </span>
              </li>
            ))}
          </ol>
        </div>
        {others12
          .filter((p) => p > period)
          .map((p) => (
            <OpenMonth key={p} w={w} engagements={engagements} period={p} today={today} />
          ))}
      </section>

      <div className="oh-stack">
        {left ? (
          <Card title={`${month} actions by engagement`} className="oh-list">
            {toApprove.length > 0 && (
              <>
                <h3>Ready for your approval</h3>
                <ul>
                  {toApprove.map((x) =>
                    row(
                      x,
                      x.s.report!.openAttention
                        ? `${few(x.s.report!.openAttention, 'thing')} to check`
                        : 'Nothing left to fix',
                      press('Review and approve')
                    )
                  )}
                </ul>
              </>
            )}
            {unmatched.length > 0 && (
              <>
                <h3>Waiting on payroll</h3>
                <ul>
                  {unmatched.map((x) =>
                    row(x, 'Nothing else left to fix', <Chip tone="warn">Needs payroll</Chip>, true)
                  )}
                </ul>
              </>
            )}
            {approved.length > 0 && (
              <>
                <h3>Approved, ready to sign</h3>
                <ul>
                  {approved.map((x) => {
                    const m = months?.get(x.s.report!.id)
                    return row(
                      x,
                      m?.signedCopy
                        ? `Signed ${shortDay(m.signedCopy.uploadedAt)}`
                        : m?.authorizedAt
                          ? `Approved ${shortDay(m.authorizedAt)}`
                          : 'Approved',
                      press(m?.signedCopy ? 'Submit' : 'Sign & Finalize')
                    )
                  })}
                </ul>
              </>
            )}
            {working.length > 0 && (
              <>
                <h3>Still being worked on</h3>
                <ul>
                  {working.map((x) => {
                    const n = x.s.report?.openBlockers ?? 0
                    return row(
                      x,
                      !x.s.report
                        ? 'Not started'
                        : n
                          ? `${n} to fix before it can be approved`
                          : 'Nothing recorded yet',
                      see(x.s.report ? (n ? `See ${n} to fix` : 'Open') : `Start ${month}`)
                    )
                  })}
                </ul>
              </>
            )}
            {also.length > 0 && (
              <>
                <h3>For the workspace</h3>
                <ul>
                  {also.map((a) => (
                    <li key={a.key}>
                      <Link to={a.href} className="oh-row">
                        <span className="oh-who">
                          <b>{a.title}</b>
                          <small>{a.line}</small>
                        </span>
                        <span />
                        <span />
                        <span className="oh-act">{see(a.action)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {done.length > 0 && (
              <Fold
                className="oh-sent"
                head={`${month} reports submitted to the funder`}
                aside={String(done.length)}
              >
                {submittedRows}
              </Fold>
            )}
          </Card>
        ) : (
          // Nothing left: one line, not an empty card.
          <section className="aud-card oh-clear">
            {done.length > 0 ? (
              <Fold
                head={<span className="text-ok">✓ Nothing left to do for {month}</span>}
                aside={`${few(done.length, 'report')} submitted`}
              >
                {submittedRows}
              </Fold>
            ) : (
              <p className="text-soft">Nothing to do for {month}.</p>
            )}
          </section>
        )}
        <div className="oh-pair">
          <Card title="Coming up">
            {soon.length ? (
              <ul className="oh-dates">
                {soon.map((d) => (
                  <li key={d.on + d.text}>
                    <b>{shortDay(d.on)}</b> · {d.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-soft">
                Nothing coming up: no reports due and no months to start.
              </p>
            )}
          </Card>
          <Card title="Budgets to look at">
            {watch &&
              look.length === 0 &&
              (!watch.length ? (
                <p className="text-sm text-soft">No engagement has an approved budget yet.</p>
              ) : early ? (
                <p className="text-sm text-soft">
                  {few(early, 'budget')} can&apos;t be projected yet: too few closed months, or no
                  award dates.
                  {early < watch.length && ' The others are on track.'}
                </p>
              ) : (
                <p className="text-sm font-semibold text-ok">✓ Every budget is on track.</p>
              ))}
            <ul className="oh-budgets">
              {look.map((f) => (
                <li key={f.engagementId} data-zoom={`eng:${f.engagementId}`}>
                  <Link to={`/engagements/${f.engagementId}/budget`}>
                    <span className="oh-budget-head">
                      <b className="aud-name2">{f.name}</b>
                      <BudgetChip w={f} />
                    </span>
                    <ForecastBar w={f} />
                    <small>{budgetWords(f)} charged</small>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="oh-foot">
              <span>{others > 0 && `${few(others, 'other')} set to underspend by less`}</span>
              <Link to={workspacePath(w.id, 'budgets')}>See every budget →</Link>
            </p>
          </Card>
        </div>
        <WorkspaceSetup w={w} />
      </div>

      <Card
        title="This workspace"
        className="mt-4"
        aside={
          <>
            <span>
              {few(engagements.length, 'engagement')} ·{' '}
              {engagements.filter((c) => c.status === 'active').length} active ·{' '}
              {chipMoney(engagements.reduce((n, c) => n + (c.awardAmount ?? 0), 0))} awarded
            </span>
            <AddEngagement workspaceId={w.id} />
          </>
        }
      >
        <EngagementsTable
          key={w.id}
          workspaceId={w.id}
          role={w.myRole}
          engagements={engagements}
          fields={w.customFields ?? []}
          watch={watch}
        />
      </Card>

      <div className="mt-4 grid gap-3">
        <EmailInBox address={w.receiptsEmail} />
        <p className="oh-foot aud-card !px-5 !py-3">
          <span>
            {toFile
              ? `${few(toFile, 'emailed document')} to file`
              : 'Every emailed document is filed'}
          </span>
          <Link to={workspacePath(w.id, 'files')}>{toFile ? 'File them' : 'See them'} →</Link>
        </p>
      </div>

      <details className="ss-help !mt-5">
        <summary>
          <span className="ss-help-i" aria-hidden="true">
            ?
          </span>
          What&apos;s displayed here?
        </summary>
        <ul>
          <li>
            <b>The month at the top:</b> this page stays on one month until every report for it is
            submitted, or until its due date has passed. Then it moves to the next month.
          </li>
          <li>
            <b>Overdue reports:</b> a report not submitted by its due date keeps its month open
            until it is.
          </li>
          <li>
            <b>Other open months:</b> a month can be started as soon as it begins. Every other month
            still open has its row in the Month End Close card, late ones first.
          </li>
          <li>
            <b>Budget colors:</b> based on spending so far. Red runs out before the contract ends.
            Yellow is set to leave money unspent.
          </li>
          <li>
            <b>Audit readiness:</b> which of the eight steps each engagement is on, from the
            proposal to the final audit package.
          </li>
        </ul>
      </details>

      {monthModal}
    </>
  )
}

/** The months of a period by their report's id, once they are read. */
function useMonthsById(workspaceId: string, period: string) {
  const { data } = useMonths(workspaceId, period)
  const months = useMemo(
    () =>
      data && (!data[0] || data[0].period === period) ? new Map(data.map((r) => [r.id, r])) : null,
    [data, period]
  )
  return { months }
}

/** The dates after this one: when the next month begins, and when its reports are due. */
function comingUp(engagements: EngagementSummary[], period: string, today: Date) {
  const now = today.toISOString().slice(0, 7)
  const next = nextPeriod(now)
  const out: { on: string; text: string }[] = []
  if (inMonth(engagements, next).length)
    out.push({ on: `${next}-01`, text: `${monthWord(next)}'s months can be started` })
  const after = nextPeriod(period)
  const n = inMonth(engagements, after).length
  if (n) {
    const due = inMonth(engagements, after)
      .map((c) => dueOf(c, after))
      .sort()[0]!
    out.push({ on: due, text: `${monthWord(after)} reports due for ${few(n, 'engagement')}` })
  }
  return out
}

/** Another month still open, in one row over or under the one being closed: what is late, or what can be started. */
function OpenMonth({
  w,
  engagements,
  period,
  today,
}: {
  w: WorkspaceDetail
  engagements: EngagementSummary[]
  period: string
  today: Date
}) {
  const of = inMonth(engagements, period).map((c) => ({ c, s: monthState(c, period, today) }))
  const left = of.filter((x) => x.s.key !== 'submitted')
  if (!left.length) return null
  const day = today.toISOString().slice(0, 10)
  const due = left.map((x) => dueOf(x.c, period)).sort()[0]!
  const late = due < day
  const started = left.filter((x) => x.s.report)
  const parts = [
    left.reduce((n, x) => n + (x.s.report?.openBlockers ?? 0), 0),
    left.filter((x) => x.s.report && readyToClose(x.s.report)).length,
    left.filter((x) => x.s.key === 'closed').length,
  ]
  const words = [
    parts[0] && `${parts[0]} to fix`,
    parts[1] && `${parts[1]} ready for your approval`,
    parts[2] && `${parts[2]} ready to sign`,
    started.length < left.length && `${left.length - started.length} not started`,
  ].filter(Boolean)
  return (
    <Link to={`${workspacePath(w.id, 'close')}?period=${period}`} className="oh-row oh-open">
      <span className="oh-who">
        <b>{periodLabel(period)}</b>
        <small>
          {late ? (
            <span className="text-danger">
              {few(left.length, 'report')} overdue since {shortDay(due)}
            </span>
          ) : (
            `Reports due ${shortDay(due)}`
          )}
          {words.length > 0 && ` · ${words.join(' · ')}`}
        </small>
      </span>
      <span className="oh-num">
        {started.length > 0 && (
          <>
            {chipMoney(left.reduce((n, x) => n + (x.s.report?.billedThisPeriod ?? 0), 0))}
            <small>charged</small>
          </>
        )}
      </span>
      <span />
      <span className="oh-act aud-linkbtn">
        {late
          ? `See ${left.length} overdue`
          : started.length
            ? 'Open'
            : `Start ${monthWord(period)}`}
      </span>
    </Link>
  )
}
