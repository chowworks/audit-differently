import { useEffect, useRef, useState } from 'react'
import {
  amountsFromPercents,
  blankFunder,
  FUNDER_FIELD_LABELS,
  funderProblems,
  funderTotals,
  MAX_FUNDERS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type AwardFunder,
  type PaymentMethod,
} from '@ad/types'
import { Button, Field, MoneyInput, inputClass } from '@/components/ui'
import { money } from '@/lib/format'

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** A funder's percentage typed: its amount follows, once the award amount is known. */
export const withPercent = (f: AwardFunder, percent: number | null, award: number | null) => ({
  ...f,
  percent,
  amount: award == null ? f.amount : percent == null ? null : round2((award * percent) / 100),
})
/** A funder's amount typed: its percentage follows. */
export const withAmount = (f: AwardFunder, amount: number | null, award: number | null) => ({
  ...f,
  amount,
  percent: award == null ? f.percent : amount == null ? null : round2((amount / award) * 100),
})

/**
 * Funder `i` with a share typed. Of two funders the other takes what is left, unless its share was typed: `auto` is the
 * id of the funder filled this way, and the answer's `auto` the one filled now.
 */
export function withShare(
  funders: AwardFunder[],
  i: number,
  next: AwardFunder,
  award: number | null,
  auto: string | null
): { funders: AwardFunder[]; auto: string | null } {
  const list = funders.map((f, j) => (j === i ? next : f))
  const filled = auto === next.id ? null : auto
  const other = list.length === 2 ? list[1 - i]! : null
  if (!other || (other.id !== filled && (other.percent != null || other.amount != null)))
    return { funders: list, auto: filled }
  const left = next.percent != null && next.percent > 0 && next.percent < 100
  list[1 - i] = {
    ...other,
    percent: left ? round2(100 - next.percent!) : null,
    amount: left && award != null && next.amount != null ? round2(award - next.amount) : null,
  }
  return { funders: list, auto: left ? other.id : null }
}

/** The funders' fields still to fill in or fix, for the line at the top of the form. */
export function funderFieldNames(funders: AwardFunder[], award: number | null): string[] {
  const p = funderProblems(funders, award)
  return [
    ...p.rows.flatMap((row, i) =>
      (Object.keys(row) as (keyof typeof FUNDER_FIELD_LABELS)[]).map((k) =>
        funders.length > 1
          ? `${FUNDER_FIELD_LABELS[k]} (${funders[i]!.name.trim() || `funder ${i + 1}`})`
          : FUNDER_FIELD_LABELS[k]
      )
    ),
    ...(p.percentTotal ? ["the funders' total percentage"] : []),
    ...(p.amountTotal ? ["the funders' total amount"] : []),
  ]
}

/** A percentage typed as people write it ("33.34"), kept to two decimals. */
function PercentInput({
  value,
  onChange,
}: {
  value: number | null
  onChange: (v: number | null) => void
}) {
  const [text, setText] = useState(value == null ? '' : String(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(value == null ? '' : String(value))
  }, [value, focused])
  return (
    <input
      className={inputClass}
      inputMode="decimal"
      placeholder="%"
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const typed = e.target.value.replace(/[^0-9.]/g, '')
        setText(typed)
        const n = Number(typed)
        onChange(typed === '' || !Number.isFinite(n) ? null : round2(n))
      }}
    />
  )
}

/** What a funder's row holds folded under "More details". */
const DETAIL_FIELDS = [
  'awardNumber',
  'indirectRate',
  'paymentMethod',
  'city',
  'state',
  'country',
  'contactName',
  'contactEmail',
] as const

/** The folded fields already filled in, for the line that opens them. */
function detailSummary(f: AwardFunder, several: boolean): string {
  return [
    several && f.awardNumber,
    several && f.indirectRate,
    f.paymentMethod && PAYMENT_METHOD_LABELS[f.paymentMethod],
    [f.city, f.state, f.country].filter(Boolean).join(', '),
    f.contactName || f.contactEmail,
    f.name.trim() && !f.contactEmail?.trim() && 'No contact email',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The funders of an award (#96), one short row each, the rest folded under "More details". One alone is asked for its
 * name: its number, amount and indirect terms are the award's. With several, each has its own share.
 */
export function FundersField({
  funders,
  onChange,
  awardAmount,
  awardNumber,
  indirectTerms,
  showErrors,
}: {
  funders: AwardFunder[]
  onChange: (v: AwardFunder[]) => void
  awardAmount: number | null
  /** The award's own, which its first funder starts with once there is a second. */
  awardNumber: string
  indirectTerms: string
  showErrors: boolean
}) {
  const several = funders.length > 1
  const problems = funderProblems(funders, awardAmount)
  const total = funderTotals(funders)
  const left = round2(100 - total.percent)
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  // The funder whose share was filled in from the other's: it keeps following until someone types it.
  const auto = useRef<string | null>(null)
  const change = (i: number, next: Partial<AwardFunder>) =>
    onChange(funders.map((f, j) => (j === i ? { ...f, ...next } : f)))
  const share = (i: number, next: AwardFunder) => {
    const result = withShare(funders, i, next, awardAmount, auto.current)
    auto.current = result.auto
    onChange(result.funders)
  }
  const add = () => {
    const now = several
      ? funders
      : funders.map((f) => ({
          ...f,
          awardNumber: awardNumber.trim() || null,
          indirectRate: indirectTerms.trim() || null,
          // One funder's share is the whole award: with a second, both are entered.
          amount: null,
          percent: null,
        }))
    onChange([...now, blankFunder(crypto.randomUUID())])
  }
  const text = (
    i: number,
    k: Exclude<keyof AwardFunder, 'id' | 'amount' | 'percent' | 'paymentMethod'>,
    hint?: string,
    className?: string
  ) => (
    <Field
      label={FUNDER_FIELD_LABELS[k]}
      hint={hint}
      error={showErrors ? problems.rows[i]?.[k] : undefined}
      className={className}
    >
      <input
        className={inputClass}
        value={funders[i]![k] ?? ''}
        onChange={(e) => change(i, { [k]: e.target.value })}
      />
    </Field>
  )
  // A row with something to fix under "More details" opens, and stays open while it is being fixed.
  const toOpen = showErrors
    ? funders.filter((f, i) => !opened[f.id] && DETAIL_FIELDS.some((k) => problems.rows[i]?.[k]))
    : []
  if (toOpen.length)
    setOpened((o) => ({ ...o, ...Object.fromEntries(toOpen.map((f) => [f.id, true])) }))
  return (
    <div className="grid gap-3 sm:col-span-2">
      {funders.map((f, i) => {
        const open = !!opened[f.id]
        const summary = detailSummary(f, several)
        const label = f.name.trim() || `funder ${i + 1}`
        return (
          <div key={f.id} className="grid gap-3 rounded-lg border border-line p-3.5">
            <div
              className={
                several
                  ? 'grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_11rem_11rem]'
                  : 'grid gap-3'
              }
            >
              {text(
                i,
                'name',
                several ? undefined : 'Who awards it and audits it',
                several ? 'col-span-2 sm:col-span-1' : undefined
              )}
              {several && (
                <>
                  <Field
                    label={FUNDER_FIELD_LABELS.percent}
                    error={showErrors ? problems.rows[i]?.percent : undefined}
                  >
                    <PercentInput
                      value={f.percent}
                      onChange={(v) => share(i, withPercent(f, v, awardAmount))}
                    />
                  </Field>
                  <Field
                    label={FUNDER_FIELD_LABELS.amount}
                    hint={awardAmount == null ? 'Once the award amount is entered' : undefined}
                    error={showErrors ? problems.rows[i]?.amount : undefined}
                  >
                    <MoneyInput
                      value={f.amount}
                      onChange={(v) => {
                        // Leaving the field reports the amount again: only a new one moves the percentage.
                        if (v !== f.amount) share(i, withAmount(f, v, awardAmount))
                      }}
                    />
                  </Field>
                </>
              )}
            </div>
            <div className="flex items-start justify-between gap-3 text-sm">
              <button
                type="button"
                aria-expanded={open}
                className="min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left"
                onClick={() => setOpened((o) => ({ ...o, [f.id]: !open }))}
              >
                <span className="font-semibold text-navy">
                  <span aria-hidden="true">{open ? '▾' : '▸'}</span> More details
                </span>
                {!open && summary && <span className="text-soft"> · {summary}</span>}
              </button>
              {several && (
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-danger hover:underline"
                  onClick={() => onChange(funders.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              )}
            </div>
            {open && (
              <div className="grid gap-4 sm:grid-cols-6">
                {several && (
                  <>
                    {text(i, 'awardNumber', 'As this funder wrote it', 'sm:col-span-3')}
                    {text(i, 'indirectRate', 'e.g. 10% de minimis, or none', 'sm:col-span-3')}
                  </>
                )}
                <Field
                  label={FUNDER_FIELD_LABELS.paymentMethod}
                  hint="Recorded only: nothing is billed or drawn down"
                  className="sm:col-span-6"
                >
                  <select
                    className={inputClass}
                    value={f.paymentMethod ?? ''}
                    onChange={(e) =>
                      change(i, {
                        paymentMethod: (e.target.value || null) as PaymentMethod | null,
                      })
                    }
                  >
                    <option value="">Not chosen</option>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_METHOD_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </Field>
                {text(i, 'city', undefined, 'sm:col-span-2')}
                {text(i, 'state', undefined, 'sm:col-span-2')}
                {text(i, 'country', undefined, 'sm:col-span-2')}
                {text(i, 'contactName', undefined, 'sm:col-span-3')}
                {text(i, 'contactEmail', undefined, 'sm:col-span-3')}
              </div>
            )}
          </div>
        )
      })}
      {several && showErrors && (problems.percentTotal || problems.amountTotal) && (
        <div className="ad-field">
          {[problems.percentTotal, problems.amountTotal].filter(Boolean).map((m) => (
            <small key={m} className="ad-field-error" role="alert">
              {m}
            </small>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {funders.length < MAX_FUNDERS && (
          <Button kind="navy" size="sm" onClick={add}>
            + Add another funder
          </Button>
        )}
        {several ? (
          <span className="text-sm font-semibold">
            Total {total.percent}%
            {awardAmount != null && ` · ${money(total.amount)} of ${money(awardAmount)}`}
            {left > 0 && ` · ${left}% still to assign`}
            {left < 0 && ` · ${round2(-left)}% over`}
            {left === 0 && (awardAmount == null || total.amount === awardAmount) && ' ✓'}
          </span>
        ) : (
          <small className="text-soft">
            With one funder, the contract number, award amount and indirect terms are its own.
          </small>
        )}
      </div>
      {several && awardAmount != null && total.percent === 100 && total.amount !== awardAmount && (
        <div>
          <Button size="sm" onClick={() => onChange(amountsFromPercents(funders, awardAmount))}>
            Work out the amounts from the percentages
          </Button>
        </div>
      )}
    </div>
  )
}

/** An award's funders on its page (#96): who committed how much, and how each pays. */
export function FundersSummary({
  funders,
  onEdit,
}: {
  funders: AwardFunder[]
  onEdit?: () => void
}) {
  if (funders.length === 0) return null
  const total = funderTotals(funders)
  return (
    <div className="mt-3 grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="ad-group-title !m-0">{funders.length > 1 ? 'Funders' : 'Funder'}</p>
        {onEdit && (
          <Button size="sm" onClick={onEdit}>
            Edit funders
          </Button>
        )}
      </div>
      <div className="ad-tablewrap">
        <table className="ad-table">
          <thead>
            <tr>
              <th>Funder</th>
              <th>Award number</th>
              <th className="ad-num">Share</th>
              <th className="ad-num">Committed</th>
              <th>Indirect rate</th>
              <th>Paid by</th>
            </tr>
          </thead>
          <tbody>
            {funders.map((f) => (
              <tr key={f.id}>
                <td>
                  <b>{f.name || 'Not named'}</b>
                  {[
                    [f.city, f.state, f.country].filter(Boolean).join(', '),
                    [f.contactName, f.contactEmail].filter(Boolean).join(', '),
                  ]
                    .filter(Boolean)
                    .map((line) => (
                      <span key={line} className="ad-table-sub">
                        {line}
                      </span>
                    ))}
                </td>
                <td className="ad-mono">{f.awardNumber ?? '—'}</td>
                <td className="ad-num">{f.percent == null ? '—' : `${f.percent}%`}</td>
                <td className="ad-num">{f.amount == null ? '—' : money(f.amount)}</td>
                <td>{f.indirectRate ?? '—'}</td>
                <td>{f.paymentMethod ? PAYMENT_METHOD_LABELS[f.paymentMethod] : '—'}</td>
              </tr>
            ))}
          </tbody>
          {funders.length > 1 && (
            <tfoot>
              <tr>
                <td colSpan={2}>Total</td>
                <td className="ad-num">{total.percent}%</td>
                <td className="ad-num">
                  {funders.some((f) => f.amount != null) ? money(total.amount) : '—'}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}
