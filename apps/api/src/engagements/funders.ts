import {
  FUNDER_FIELD_LABELS,
  fundersOf,
  PAYMENT_METHOD_LABELS,
  type AwardFunder,
  type FundedAward,
  type LoggedChange,
} from '@ad/types'
import { changesOf, dollars, type Fields } from '../core/changes'

/** One funder's facts in a line, for the access log and the audit package's README: "City Fund: 40%, $50,000.00". */
export function funderLine(f: AwardFunder): string {
  const facts = [
    f.percent == null ? null : `${f.percent}%`,
    f.amount == null ? null : `${dollars(f.amount)} committed`,
    f.awardNumber && `award number ${f.awardNumber}`,
    f.paymentMethod && PAYMENT_METHOD_LABELS[f.paymentMethod].toLowerCase(),
  ].filter(Boolean)
  return `${f.name}${facts.length ? `: ${facts.join(', ')}` : ''}`
}

/** A funder's own facts, whether it is the only one or not. The indirect rate and the contact are free text and people. */
const OWN: Fields = {
  paymentMethod: {
    label: FUNDER_FIELD_LABELS.paymentMethod,
    show: 'text',
    labels: PAYMENT_METHOD_LABELS,
  },
  city: { label: FUNDER_FIELD_LABELS.city, show: 'text' },
  state: { label: FUNDER_FIELD_LABELS.state, show: 'text' },
  country: { label: FUNDER_FIELD_LABELS.country, show: 'text' },
}
const SHARE: Fields = {
  percent: { label: FUNDER_FIELD_LABELS.percent, show: 'text' },
  amount: { label: FUNDER_FIELD_LABELS.amount, show: 'money' },
  awardNumber: { label: FUNDER_FIELD_LABELS.awardNumber, show: 'text' },
  indirectRate: { label: FUNDER_FIELD_LABELS.indirectRate },
}

/**
 * What a change to an award's funders says in the access log (#96): each one added or removed with its share, and each
 * changed field of the ones that stay. Their names and contacts are the engagement's own fields ("Funding
 * organization"), so a rename is logged there; a single funder's share is the award's.
 */
export function fundersChanges(before: FundedAward | null, after: FundedAward): LoggedChange[] {
  const was = before ? fundersOf(before) : []
  const now = fundersOf(after)
  const several = was.length > 1 || now.length > 1
  const fields = several ? { ...SHARE, ...OWN } : OWN
  const out: LoggedChange[] = []
  for (const f of was)
    if (several && !now.some((n) => n.id === f.id))
      out.push({ field: 'Funder removed', before: funderLine(f) })
  for (const f of now) {
    const old = was.find((w) => w.id === f.id)
    if (!old && several) out.push({ field: 'Funder added', after: funderLine(f) })
    else
      out.push(
        ...changesOf(
          (old ?? null) as unknown as Record<string, unknown> | null,
          f as unknown as Record<string, unknown>,
          fields
        ).map((c) => ({ ...c, field: `${f.name}: ${c.field}` }))
      )
  }
  return out
}
