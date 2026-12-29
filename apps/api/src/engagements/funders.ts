import {
  FUNDER_FIELD_LABELS,
  fundersOf,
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
  ].filter(Boolean)
  return `${f.name}${facts.length ? `: ${facts.join(', ')}` : ''}`
}

/** A funder's own facts, whether it is the only one or not. The indirect rate and the contact are free text and people. */
const OWN: Fields = {
  city: { label: FUNDER_FIELD_LABELS.city, show: 'text' },
  state: { label: FUNDER_FIELD_LABELS.state, show: 'text' },
  country: { label: FUNDER_FIELD_LABELS.country, show: 'text' },
}
/** On a new engagement the engagement's own contact field says it. */
const CONTACT: Fields = {
  contactName: { label: FUNDER_FIELD_LABELS.contactName },
  contactEmail: { label: FUNDER_FIELD_LABELS.contactEmail },
}
const SHARE: Fields = {
  percent: { label: FUNDER_FIELD_LABELS.percent, show: 'text' },
  amount: { label: FUNDER_FIELD_LABELS.amount, show: 'money' },
  awardNumber: { label: FUNDER_FIELD_LABELS.awardNumber, show: 'text' },
  indirectRate: { label: FUNDER_FIELD_LABELS.indirectRate },
}

/**
 * What a change to an award's funders says in the access log (#96): each one added or removed with its share, and each
 * changed field of the ones that stay, a contact by its field's name alone. Their names are the engagement's own field
 * ("Funding organization"), so a rename is logged there; a single funder's share is the award's.
 */
export function fundersChanges(before: FundedAward | null, after: FundedAward): LoggedChange[] {
  const was = before ? fundersOf(before) : []
  const now = fundersOf(after)
  const several = was.length > 1 || now.length > 1
  const fields = { ...(several ? SHARE : {}), ...OWN, ...(before ? CONTACT : {}) }
  const out: LoggedChange[] = []
  // An old award may have a contact and no funder named.
  const named = (f: AwardFunder, changes: LoggedChange[]) =>
    changes.map((c) => ({ ...c, field: f.name ? `${f.name}: ${c.field}` : c.field }))
  // The only funder cleared: its name is the engagement's own field, the rest is said here.
  if (!several && was[0] && !now.length)
    out.push(
      ...named(was[0], changesOf(was[0] as unknown as Record<string, unknown>, null, fields))
    )
  for (const f of was)
    if (several && !now.some((n) => n.id === f.id))
      out.push({ field: 'Funder removed', before: funderLine(f) })
  for (const f of now) {
    // One funder in place of one is a change to it, whatever its id.
    const old = was.find((w) => w.id === f.id) ?? (several ? undefined : was[0])
    if (!old && several) out.push({ field: 'Funder added', after: funderLine(f) })
    else
      out.push(
        ...named(
          f,
          changesOf(
            (old ?? null) as unknown as Record<string, unknown> | null,
            f as unknown as Record<string, unknown>,
            fields
          )
        )
      )
  }
  return out
}
