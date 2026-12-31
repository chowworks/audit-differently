import { useEffect, useRef, useState } from 'react'
import {
  amountsFromPercents,
  blankFunder,
  FUNDER_FIELD_LABELS,
  funderProblems,
  funderTotals,
  isBlankFunder,
  settlePercents,
  type AwardFunder,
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
export const withAmount = (f: AwardFunder, typed: number | null, award: number | null) => {
  // To the cent, as it is saved: the totals on screen are the ones the API will check.
  const amount = typed == null ? null : round2(typed)
  return {
    ...f,
    amount,
    percent: award == null ? f.percent : amount == null ? null : round2((amount / award) * 100),
  }
}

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
    return { funders: settlePercents(list, award), auto: filled }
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
    ...(p.percentTotal || p.amountTotal ? ["the funders' total"] : []),
  ]
}

/** The one line at the top of a form that names what is left to fix; what is wrong is said beside each. */
export const fixLine = (names: string[]) =>
  `Fill in or fix ${names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`} before saving`

/** The shares added up, and what they miss: the one place that says so. */
export function totalsLine(funders: AwardFunder[], award: number | null): string {
  const total = funderTotals(funders)
  const percent = round2(100 - total.percent)
  const amount = award == null ? 0 : round2(award - total.amount)
  return [
    `Total ${total.percent}%`,
    award != null && `${money(total.amount)} of ${money(award)}`,
    percent > 0 && `${percent}% still to assign`,
    percent < 0 && `${-percent}% over`,
    percent === 0 && amount > 0 && `${money(amount)} still to assign`,
    percent === 0 && amount < 0 && `${money(-amount)} over`,
  ]
    .filter(Boolean)
    .join(' · ')
    .concat(percent === 0 && amount === 0 ? ' ✓' : '')
}

/**
 * What becomes of the number and rate of a funder left alone (#96): the award's own count then, so its own are kept
 * only where the award has none.
 */
export const loneFunderNotes = (
  f: AwardFunder,
  award: { number: string; indirectTerms: string }
): string[] =>
  (
    [
      ['award number', f.awardNumber, 'contract number is', award.number],
      ['indirect rate', f.indirectRate, 'indirect terms are', award.indirectTerms],
    ] as const
  ).flatMap(([what, own, theirs, kept]) => {
    if (!own?.trim() || own.trim() === kept.trim()) return []
    return kept.trim()
      ? `${f.name.trim() || 'This funder'}'s ${what}, ${own.trim()}, will not be kept: the award's ${theirs} ${kept.trim()}.`
      : `${own.trim()} will become the award's ${theirs.split(' ').slice(0, 2).join(' ')}.`
  })

/** A percentage typed as people write it ("33.34"), kept to two decimals. */
function PercentInput({
  value,
  onChange,
  onLeave,
}: {
  value: number | null
  onChange: (v: number | null) => void
  onLeave: () => void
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
      onBlur={() => {
        setFocused(false)
        onLeave()
      }}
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
  maxFunders,
  showErrors,
}: {
  funders: AwardFunder[]
  onChange: (v: AwardFunder[]) => void
  awardAmount: number | null
  /** The award's own, which its first funder starts with once there is a second. */
  awardNumber: string
  indirectTerms: string
  /** The most an award may have, as a platform admin set it. */
  maxFunders: number
  showErrors: boolean
}) {
  const several = funders.length > 1
  const problems = funderProblems(funders, awardAmount)
  const total = funderTotals(funders)
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  // The funder whose share was filled in from the other's: it keeps following until someone types it.
  const auto = useRef<string | null>(null)
  // One funder left after a removal: the award's own number and terms count again.
  const [leftAlone, setLeftAlone] = useState(false)
  // The funder whose removal is being asked about.
  const [removing, setRemoving] = useState<string | null>(null)
  // A field's problem shows once the person leaves it, and every one once Save was pressed.
  const [left, setLeft] = useState<Record<string, boolean>>({})
  const leave = (i: number, k: keyof AwardFunder) => {
    const key = `${funders[i]!.id}:${k}`
    // After the click that left the field: a message appearing under it would move the button from under the pointer.
    setTimeout(() => setLeft((l) => (l[key] ? l : { ...l, [key]: true })), 200)
  }
  const wrong = (i: number, k: keyof AwardFunder) =>
    showErrors || left[`${funders[i]!.id}:${k}`] ? problems.rows[i]?.[k] : undefined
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
          // One just left alone still has its own.
          awardNumber: (leftAlone && f.awardNumber) || awardNumber.trim() || null,
          indirectRate: (leftAlone && f.indirectRate) || indirectTerms.trim() || null,
          // One funder's share is the whole award: with a second, both are entered.
          amount: null,
          percent: null,
        }))
    setLeftAlone(false)
    onChange([...now, blankFunder(crypto.randomUUID())])
  }
  const remove = (id: string) => {
    setRemoving(null)
    setLeftAlone(funders.length === 2)
    onChange(funders.filter((f) => f.id !== id))
  }
  const text = (
    i: number,
    k: Exclude<keyof AwardFunder, 'id' | 'amount' | 'percent'>,
    hint?: string,
    className?: string
  ) => (
    <Field label={FUNDER_FIELD_LABELS[k]} hint={hint} error={wrong(i, k)} className={className}>
      <input
        className={inputClass}
        value={funders[i]![k] ?? ''}
        onChange={(e) => change(i, { [k]: e.target.value })}
        onBlur={() => leave(i, k)}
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
          <div
            key={f.id}
            role="group"
            aria-label={f.name.trim() || `Funder ${i + 1}`}
            className="grid gap-3 rounded-lg border border-line p-3.5"
          >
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
                  <Field label={FUNDER_FIELD_LABELS.percent} error={wrong(i, 'percent')}>
                    <PercentInput
                      value={f.percent}
                      onChange={(v) => share(i, withPercent(f, v, awardAmount))}
                      onLeave={() => leave(i, 'percent')}
                    />
                  </Field>
                  <Field
                    label={FUNDER_FIELD_LABELS.amount}
                    hint={awardAmount == null ? 'Once the award amount is entered' : undefined}
                    error={wrong(i, 'amount')}
                  >
                    <MoneyInput
                      value={f.amount}
                      onBlurCapture={() => leave(i, 'amount')}
                      onChange={(v) => {
                        // Leaving the field reports the amount again: only a new one moves the percentage.
                        const next = withAmount(f, v, awardAmount)
                        if (next.amount !== f.amount) share(i, next)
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
              {several && removing === f.id && (
                <span className="flex flex-wrap items-center justify-end gap-2">
                  <b>Remove {label}?</b>
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-danger hover:underline"
                    onClick={() => remove(f.id)}
                  >
                    Yes, remove
                  </button>
                  <Button kind="ghost" size="sm" autoFocus onClick={() => setRemoving(null)}>
                    Keep
                  </Button>
                </span>
              )}
              {several && removing !== f.id && (
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-danger hover:underline"
                  // A row with nothing entered yet has nothing to lose.
                  onClick={() => (isBlankFunder(f) ? remove(f.id) : setRemoving(f.id))}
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
      {leftAlone &&
        funders.length === 1 &&
        loneFunderNotes(funders[0]!, { number: awardNumber, indirectTerms }).map((note) => (
          <p key={note} className="text-sm font-semibold" role="status">
            <span aria-hidden="true">⚠️</span> {note}
          </p>
        ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {funders.length < maxFunders ? (
          <Button kind="navy" size="sm" onClick={add}>
            + Add another funder
          </Button>
        ) : (
          <small className="text-soft" role="status">
            No more funders can be added: the limit is {maxFunders} on one award.
          </small>
        )}
        {several ? (
          // Red once every share is in and they still miss the award.
          <span
            className={`text-sm font-semibold ${
              problems.percentTotal || problems.amountTotal ? 'text-danger' : ''
            }`}
            aria-live="polite"
          >
            {totalsLine(funders, awardAmount)}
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

/** An award's funders on its page (#96): who committed how much. */
export function FundersSummary({
  funders,
  onEdit,
}: {
  funders: AwardFunder[]
  onEdit?: () => void
}) {
  if (funders.length === 0)
    return onEdit ? (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-soft">No funder named yet.</p>
        <Button size="sm" onClick={onEdit}>
          Add a funder
        </Button>
      </div>
    ) : null
  const total = funderTotals(funders)
  return (
    <div className="mt-3 grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="aud-group-title !m-0">{funders.length > 1 ? 'Funders' : 'Funder'}</p>
        {onEdit && (
          <Button size="sm" onClick={onEdit}>
            Edit funders
          </Button>
        )}
      </div>
      <div className="aud-tablewrap">
        <table className="aud-table">
          <thead>
            <tr>
              <th>Funder</th>
              <th>Award number</th>
              <th className="aud-num">Share</th>
              <th className="aud-num">Committed</th>
              <th>Indirect rate</th>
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
                      <span key={line} className="aud-table-sub">
                        {line}
                      </span>
                    ))}
                </td>
                <td className="aud-mono">{f.awardNumber ?? '—'}</td>
                <td className="aud-num">{f.percent == null ? '—' : `${f.percent}%`}</td>
                <td className="aud-num">{f.amount == null ? '—' : money(f.amount)}</td>
                <td>{f.indirectRate ?? '—'}</td>
              </tr>
            ))}
          </tbody>
          {funders.length > 1 && (
            <tfoot>
              <tr>
                <td colSpan={2}>Total</td>
                <td className="aud-num">{total.percent}%</td>
                <td className="aud-num">
                  {funders.some((f) => f.amount != null) ? money(total.amount) : '—'}
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}
