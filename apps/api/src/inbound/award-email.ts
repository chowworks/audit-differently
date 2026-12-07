import {
  AWARD_FIELD_LABELS,
  type AwardField,
  type AwardPrefillResult,
  type DocumentKind,
  type EmailedReadValue,
  type EngagementInput,
  type SetupFlag,
} from '@ad/types'

/** The kinds an emailed award document is filed as on its new engagement (#156); anything else is filed as Other. */
export const AWARD_DOCUMENT_KINDS: readonly DocumentKind[] = [
  'award-letter',
  'contract',
  'proposal',
  'budget-narrative',
]

/** The facts a person needs most to run an engagement: when the reader finds none of one, the review says so. */
const NEEDED: AwardField[] = ['name', 'funder', 'number', 'awardAmount', 'periodStart', 'periodEnd']

const DAY = /^\d{4}-\d{2}-\d{2}$/
const amountOk = (n: number | null): n is number =>
  n != null && Number.isFinite(n) && n > 0 && n < 1e10

/** The name an engagement takes when its documents state none: the email's subject without the routing words. */
export function nameFromSubject(subject: string | null): string {
  const rest = (subject ?? '')
    .replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '')
    .replace(/(^|[^a-z0-9-])(new\s+engagement|awards?)(?=$|[^a-z0-9-])/gi, '$1')
    .replace(/^[\s:,;\-–—]+|[\s:,;\-–—]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .slice(0, 120)
  return rest || 'New engagement from email'
}

/**
 * The new engagement as an email's documents state it (#156): every value the reader found, kept only where the
 * screen would take it, so the engagement is always made. A value dropped (an amount that is not one, a date the
 * wrong way round) is returned to be flagged.
 */
export function engagementFromRead(
  read: AwardPrefillResult,
  workspaceId: string,
  subject: string | null
): { input: EngagementInput; dropped: AwardField[] } {
  const f = read.fields
  const dropped: AwardField[] = []
  const day = (k: 'proposalSubmittedOn' | 'awardedOn' | 'periodStart' | 'periodEnd') => {
    const v = f[k]
    if (v == null) return null
    if (DAY.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) return v
    dropped.push(k)
    return null
  }
  const amount = (k: 'requestedAmount' | 'awardAmount') => {
    const v = f[k]
    if (v == null) return null
    if (amountOk(v)) return v
    dropped.push(k)
    return null
  }
  let periodStart = day('periodStart')
  let periodEnd = day('periodEnd')
  if (periodStart && periodEnd && periodEnd < periodStart) {
    dropped.push('periodStart', 'periodEnd')
    periodStart = null
    periodEnd = null
  }
  const due = f.reportDueDay
  const reportDueDay = due != null && Number.isInteger(due) && due >= 1 && due <= 28 ? due : null
  if (due != null && reportDueDay == null) dropped.push('reportDueDay')
  const name = f.name?.trim() || nameFromSubject(subject)
  return {
    input: {
      workspaceId,
      kind: f.kind ?? 'grant',
      name: name.slice(0, 200),
      funder: f.funder,
      funderContact: f.funderContact,
      solicitation: f.solicitation,
      requestedAmount: amount('requestedAmount'),
      proposalSubmittedOn: day('proposalSubmittedOn'),
      awardedOn: day('awardedOn'),
      awardAmount: amount('awardAmount'),
      number: f.number?.trim() || null,
      periodStart,
      periodEnd,
      ...(reportDueDay != null && { reportDueDay }),
      indirectTerms: f.indirectTerms,
      reportTo: f.reportTo,
      preparerName: f.preparerName,
      authorizerName: f.authorizerName,
    },
    dropped,
  }
}

/**
 * What the person reviewing an engagement an email made must check (#156), each in one sentence with what to do: the
 * facts not found, the ones the reader was unsure of or that could not be used, the files it could not read or place,
 * and the budget.
 */
export function setupFlags(read: AwardPrefillResult, dropped: AwardField[]): SetupFlag[] {
  const flags: SetupFlag[] = []
  const label = (k: AwardField) => AWARD_FIELD_LABELS[k]
  const list = (ks: AwardField[]) => ks.map(label).join(', ')
  const missing = NEEDED.filter((k) => read.fields[k] == null)
  // Nothing read at all is the reading failing, not the documents being silent: never "not found".
  if (Object.values(read.fields).every((v) => v == null))
    flags.push({
      text: 'The AI could not read the award details from the documents. Enter them in Details.',
    })
  else if (missing.length)
    flags.push({ text: `Not found in the documents: ${list(missing)}. Add them in Details.` })
  const unsure = read.unsure.filter((k) => !dropped.includes(k))
  if (unsure.length)
    flags.push({ text: `Read but not certain: ${list(unsure)}. Check them in Details.` })
  const unused = [...new Set(dropped)]
  if (unused.length)
    flags.push({ text: `Read but not usable: ${list(unused)}. Enter them in Details.` })
  for (const d of read.documents) {
    if (d.kind == null)
      flags.push({
        text: `${d.fileName} could not be read. It is filed as Other; upload a clearer copy (a PDF or Word file from the funder works best).`,
        fileName: d.fileName,
      })
    else if (!AWARD_DOCUMENT_KINDS.includes(d.kind))
      flags.push({
        text: `${d.fileName} does not look like an award, contract, proposal or budget. It is filed as Other.`,
        fileName: d.fileName,
      })
  }
  if (!read.budget?.lines.length)
    flags.push({ text: 'No budget was found in the documents. Set it up on the Budget step.' })
  else if (read.budget.unplaceable.length)
    flags.push({
      text: `${read.budget.unplaceable.length} budget ${read.budget.unplaceable.length === 1 ? 'row' : 'rows'} could not be placed on a report line. Add ${read.budget.unplaceable.length === 1 ? 'it' : 'them'} on the Budget step.`,
    })
  return flags
}

/** The kind a document is filed as: what the reader said, when it is one of an award's; else Other. */
export const filedKind = (kind: DocumentKind | null): DocumentKind =>
  kind && AWARD_DOCUMENT_KINDS.includes(kind) ? kind : 'other'

/** Whether the email held any award document at all: else nothing is made, and the reply says what a receipt takes. */
export const hasAwardDocument = (read: AwardPrefillResult) =>
  read.documents.some((d) => d.kind != null && AWARD_DOCUMENT_KINDS.includes(d.kind))

/** A contract or award number as two documents may write it: case and spacing aside. */
export const sameNumber = (a: string, b: string) =>
  a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase()

/**
 * What the AI read, value by value, as the engagement keeps it (#156): each value it found, with the file, page and words
 * it came from, whether it was unsure, and whether it was dropped as one the screen would refuse.
 */
export function readRecord(read: AwardPrefillResult, dropped: AwardField[]): EmailedReadValue[] {
  return (Object.keys(AWARD_FIELD_LABELS) as AwardField[]).flatMap((field) => {
    const value = read.fields[field]
    if (value == null || value === '') return []
    const cite = read.sources[field]
    return [
      {
        field,
        value,
        fileName: cite ? (read.documents[cite.doc]?.fileName ?? null) : null,
        page: cite?.page ?? null,
        quote: cite?.quote ?? null,
        unsure: read.unsure.includes(field),
        dropped: dropped.includes(field),
      },
    ]
  })
}
