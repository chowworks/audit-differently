import { useMemo, useRef, useState } from 'react'
import {
  FORECAST_MIN_MONTHS,
  awardForecast,
  type ReportLine,
  type SharedFunderReport,
  type SharedReport,
} from '@ad/types'
import { transactions } from '@/lib/final-report'
import { localDate, money, periodLabel, shortDate } from '@/lib/format'
import { Button, Card, Empty, ErrorNote, Modal, Tile } from '@/components/ui'
import { DocumentViewer } from '@/components/DocumentViewer'
import { ChartTable } from '@/components/ChartTable'
import { ProgressBars } from '@/components/ProgressBars'
import { Icon } from '@/components/icons'
import { ReportForm } from '../ReportFormPage'
import { TransactionView } from '../final-report/TransactionView'
import { SharedEvidence, type OpenItem } from './SharedEvidence'

/**
 * A funder link's page, and a monitor's page of an engagement (#237): the month's form on top, the transactions behind
 * it below. A line clicked on the form narrows the list to what makes it up. Then the burn down: spent against budget and the forecast.
 */
export function FunderReport({
  base,
  download: send,
  r,
  funder,
  failed,
  onError,
  onRetry,
}: {
  /** Where the page's documents are: `/shared/<token>`, or a monitor's `/monitor/engagements/<id>`. */
  base: string
  /** Fetches the zip as whoever is reading: the link's session, or the signed-in monitor. */
  download: (path: string, fileName: string) => Promise<unknown>
  r: SharedReport
  funder: SharedFunderReport
  /** What went wrong last on this page (a download), in words. */
  failed: string | null
  onError: (e: unknown) => void
  /** Clears `failed`, as the download is tried again. */
  onRetry: () => void
}) {
  const [period, setPeriod] = useState(funder.months[0]?.period ?? '')
  const [line, setLine] = useState<ReportLine | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<OpenItem | null>(null)
  const [signed, setSigned] = useState(false)
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const month = funder.months.find((m) => m.period === period)
  const items = useMemo(() => r.items.filter((i) => i.period === period), [r, period])
  const listed = useMemo(
    () => transactions(items, { from, to, line, q }),
    [items, from, to, line, q]
  )
  const withItems = useMemo(() => new Set(items.map((i) => i.line)), [items])
  const lineName = r.lineLabels.find((l) => l.line === line)?.label
  const billed = month?.form.lines.find((l) => l.line === line)?.billedThisPeriod

  // Each choice on the form starts the list afresh, so nothing typed before hides part of what makes a line up.
  const show = (l: ReportLine | '') => {
    setLine(l)
    setFrom('')
    setTo('')
    setQ('')
    setOpen(null)
  }
  // The list is below the whole form: brought into view with the keyboard's place, or the click seems to do nothing.
  const toList = () => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    list.current?.focus({ preventScroll: true })
    list.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth' })
  }
  const download = async () => {
    setBusy(true)
    onRetry()
    try {
      await send(
        `${base}/export`,
        `${r.engagement.name} - ${r.expiresAt ? 'shared ' : ''}transactions.zip`
      )
    } catch (e) {
      onError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={open ? 'fr-room' : undefined}>
      <div className="sh-head">
        <p className="aud-eyebrow">Shared by {r.workspaceName}</p>
        <h1 className="aud-h1">{r.engagement.name}</h1>
        <p className="text-sm text-soft">
          {[r.engagement.funder, r.engagement.number].filter(Boolean).join(' · ')}
        </p>
      </div>
      <details className="ss-help sh-how">
        <summary>
          <span className="ss-help-i">
            <Icon name="info" size={20} />
          </span>
          How to use this page?
        </summary>
        <ol>
          <li>
            Pick a month, then click a line on its form: the list below shows what makes it up.
          </li>
          <li>Click a transaction for its documents. They open at the bottom of the page.</li>
          <li>
            {r.expiresAt && <>The link works until {localDate(r.expiresAt)}. </>}Every data access
            is logged for {r.workspaceName}.
          </li>
        </ol>
      </details>
      {!month ? (
        <Empty>
          No month {r.expiresAt ? 'on this link ' : ''}is submitted right now. A month being
          corrected comes back once it is submitted again.
        </Empty>
      ) : (
        <>
          <Card
            title="Monthly report"
            aside={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="aud-input aud-select !w-auto"
                  aria-label="Month"
                  value={period}
                  onChange={(ev) => {
                    setPeriod(ev.target.value)
                    show('')
                  }}
                >
                  {funder.months.map((m) => (
                    <option key={m.period} value={m.period}>
                      {periodLabel(m.period)}
                    </option>
                  ))}
                </select>
                {month.signedCopy && (
                  <Button kind="navy" size="sm" onClick={() => setSigned(true)}>
                    View signed copy
                  </Button>
                )}
              </div>
            }
          >
            <div className="sh-form">
              <ReportForm
                r={month.form}
                pick={{
                  line,
                  canOpen: (l) => withItems.has(l),
                  onPick: (l) => {
                    show(l === line ? '' : l)
                    if (l !== line) toList()
                  },
                }}
              />
            </div>
          </Card>
          <div
            className="mt-4"
            ref={list}
            tabIndex={-1}
            role="region"
            aria-label={`${lineName ?? 'Transactions'}, ${periodLabel(period)}`}
          >
            <Card
              title={
                lineName
                  ? `${lineName}, ${periodLabel(period)}`
                  : `Transactions of ${periodLabel(period)}`
              }
              aside={
                <Button kind="navy" size="sm" onClick={download} disabled={busy}>
                  {busy ? 'Preparing…' : '⬇ Download all months (zip)'}
                </Button>
              }
            >
              <ErrorNote message={failed} />
              {line && (
                <p className="mb-3 text-sm">
                  <b>{money(billed ?? 0)}</b> billed on this line.{' '}
                  <button
                    type="button"
                    className="sh-link"
                    onClick={() => {
                      show('')
                      list.current?.focus({ preventScroll: true })
                    }}
                  >
                    Show the whole month
                  </button>
                </p>
              )}
              <TransactionView
                items={listed}
                lines={r.lineLabels}
                q={q}
                setQ={setQ}
                filters={{ from, setFrom, to, setTo, line, setLine }}
                sel={open?.item.key ?? null}
                onPick={(i, at) => setOpen({ item: i, at: at ? at - 1 : 0 })}
              />
            </Card>
          </div>
        </>
      )}
      {funder.burn && <BurnDown burn={funder.burn} />}
      {open && (
        <SharedEvidence
          base={base}
          list={listed.length ? listed : items}
          lines={r.lineLabels}
          open={open}
          setOpen={setOpen}
        />
      )}
      {signed && month?.signedCopy && (
        <Modal
          title={`Signed copy, ${periodLabel(period)}`}
          onClose={() => setSigned(false)}
          full
          className="fr-doc-modal"
        >
          <DocumentViewer
            file={month.signedCopy}
            doc={month.signedCopy}
            src={`${base}/documents/${month.signedCopy.id}/file`}
          />
        </Modal>
      )}
    </div>
  )
}

/** Spent against budget and the forecast, as the team's Burn rate page works them out, from submitted months alone. */
function BurnDown({ burn }: { burn: NonNullable<SharedFunderReport['burn']> }) {
  const f = awardForecast(burn)
  const last = burn.counted[burn.counted.length - 1]
  if (!last) return null
  const end = shortDate(burn.engagement.periodEnd)
  const { total } = f
  return (
    <div className="mt-4 sh-burn">
      <Card
        title="Spending against the budget"
        aside={<span>Every submitted month, to {periodLabel(last)}</span>}
      >
        <div className="aud-tiles">
          <Tile
            label="Spent to date"
            value={money(total.spent)}
            note={`of ${money(total.budget)} approved`}
          />
          <Tile label="Left to spend" value={money(total.budget - total.spent)} />
          {!f.notReady && (
            <>
              <Tile
                label="Burn rate"
                value={total.rate == null ? '—' : money(total.rate)}
                note="a month, on average"
              />
              <Tile
                label={`Projected at ${end}`}
                value={total.projected == null ? '—' : money(total.projected)}
                warn={total.status === 'over'}
              />
            </>
          )}
        </div>
        {f.notReady && (
          <p className="mb-3 text-sm text-soft">
            {f.notReady === 'no-dates'
              ? 'No forecast: the award has no start and end dates here.'
              : `The forecast starts once ${FORECAST_MIN_MONTHS} months are submitted.`}
          </p>
        )}
        <ProgressBars
          rows={f.lines.map((l) => ({
            id: l.id,
            name: l.name,
            sub: `${money(l.budget)} approved`,
            budget: l.budget,
            spent: l.spent,
            // No `pace`: without a spend plan (#233), an even pace could mislead a funder about uneven spending.
            ...(f.notReady ? {} : { forecast: { ...l, last, end } }),
          }))}
          projectedLabel={f.notReady ? undefined : `Projected to ${end}`}
          openLabel=""
          canOpen={() => false}
          onOpen={() => undefined}
        />
        <ChartTable
          caption={`Spending against the budget, to ${periodLabel(last)}`}
          head={[
            'Budget line',
            'Approved',
            'Spent',
            'Left to spend',
            ...(f.notReady ? [] : ['Burn rate', `Projected at ${end}`, 'Left at end', 'Runs out']),
          ]}
          rows={[...f.lines, { ...total, name: 'Total' }].map((l) => [
            l.name,
            money(l.budget),
            money(l.spent),
            money(l.budget - l.spent),
            ...(f.notReady
              ? []
              : [
                  l.rate == null ? '—' : `${money(l.rate)} a month`,
                  l.projected == null ? '—' : money(l.projected),
                  l.left == null ? '—' : money(l.left),
                  l.status !== 'over'
                    ? '—'
                    : l.spent >= l.budget
                      ? 'Over budget now'
                      : l.runsOut
                        ? periodLabel(l.runsOut)
                        : '—',
                ]),
          ])}
        />
      </Card>
    </div>
  )
}
