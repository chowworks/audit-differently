import {
  AWARD_FIELD_LABELS,
  awardTermsSummary,
  ruleSetById,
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
  // Values the reader gave but could not use (a due day of 31): never in the engagement, always flagged.
  for (const k of Object.keys(read.rejected ?? {}) as AwardField[])
    if (f[k] == null && !dropped.includes(k)) dropped.push(k)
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
  const missing = NEEDED.filter((k) => read.fields[k] == null && !dropped.includes(k))
  // Nothing read at all is the reading failing, not the documents being silent: never "not found".
  if (Object.values(read.fields).every((v) => v == null) && !dropped.length)
    flags.push({
      text: 'The AI could not read the award details from the documents. Enter them in Details.',
    })
  else if (missing.length)
    flags.push({ text: `Not found in the documents: ${list(missing)}. Add them in Details.` })
  // Made as a grant when no type was read (engagementFromRead): its required fields are a grant's, so it is said.
  // Not when the AI gave no answer for some file: then nothing was read to find it in, which the flags below say.
  if (read.fields.kind == null && !read.documents.some((d) => d.noAnswer))
    flags.push({
      text: 'The engagement type was not found in the documents, so it is set to Grant. Change it in Details if needed.',
    })
  const unsure = read.unsure.filter((k) => !dropped.includes(k))
  if (unsure.length)
    flags.push({ text: `Read but not certain: ${list(unsure)}. Check them in Details.` })
  const unused = [...new Set(dropped)]
  if (unused.length)
    flags.push({ text: `Read but not usable: ${list(unused)}. Enter them in Details.` })
  for (const d of read.documents) {
    // The AI gave no answer at the email's last try: said so, never blamed on the file.
    if (d.kind == null && d.noAnswer)
      flags.push({
        text: `${d.fileName} could not be read by the AI just now. It is filed as Other; check it and change its type if needed.`,
      })
    else if (d.kind == null)
      flags.push({
        text: `${d.fileName} could not be read. It is filed as Other; upload a clearer copy (a PDF or Word file from the funder works best).`,
        fileName: d.fileName,
      })
    else if (!AWARD_DOCUMENT_KINDS.includes(d.kind))
      flags.push({
        // Filed as it is, so no copy to upload: the reviewer changes its kind if it is one.
        text: `${d.fileName} does not look like an award, contract, proposal or budget. It is filed as Other.`,
      })
  }
  // The reader's rule sets and award terms are never filed from an email: a person checks them against the award first.
  const sets = (read.suggestedRuleSets ?? []).map((id) => ruleSetById(id)?.name ?? id)
  const terms = awardTermsSummary(read.suggestedAwardTerms)
  if (sets.length || terms.length) {
    const found = [
      ...(sets.length ? [`rule sets: ${sets.join('; ')}`] : []),
      ...(terms.length ? [`award terms: ${terms.join('; ')}`] : []),
    ]
    flags.push({
      text: `The documents suggest ${found.join(', and ')}. Not applied: check them against the award and set them under Rule sets & award's own terms in Details.`,
    })
  }
  if (!read.budget?.lines.length)
    flags.push({
      text: read.documents.some((d) => d.noAnswer)
        ? 'The budget could not be read from the documents just now. Set it up on the Budget step.'
        : 'No budget was found in the documents. Set it up on the Budget step.',
    })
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
export function readRecord(
  read: AwardPrefillResult,
  dropped: AwardField[],
  // The provider's id of each document read, in the reading's order: a value's link opens the document filed from it.
  attachmentIds: string[] = []
): EmailedReadValue[] {
  return (Object.keys(AWARD_FIELD_LABELS) as AwardField[]).flatMap((field) => {
    // A value the reader gave but could not use is shown as it wrote it, with its source.
    const rejected = read.fields[field] == null ? read.rejected?.[field] : undefined
    const value = rejected ? rejected.value : read.fields[field]
    if (value == null || value === '') return []
    const cite = rejected ?? read.sources[field]
    return [
      {
        field,
        value,
        fileName: cite ? (read.documents[cite.doc]?.fileName ?? null) : null,
        ...(cite && attachmentIds[cite.doc] && { attachmentId: attachmentIds[cite.doc] }),
        page: cite?.page ?? null,
        quote: cite?.quote ?? null,
        unsure: !rejected && read.unsure.includes(field),
        dropped: !!rejected || dropped.includes(field),
      },
    ]
  })
}

/**
 * A flag for each attachment the email could not read at all (too large, a type the reader does not take, past the tenth
 * file), as the inbox lists them: "name (why)". The reviewer uploads it on the engagement's page.
 */
export function skippedFlags(skipped: string[]): SetupFlag[] {
  return skipped.map((s) => {
    const m = /^(.*) \(([^()]*)\)$/.exec(s)
    const fileName = m?.[1] ?? s
    return {
      text: `${fileName} was not read${m ? ` (${m[2]})` : ''}. Upload it on this engagement's page.`,
      fileName,
    }
  })
}

/** The file names two or more attachments share (#156): which document a detail came from can't be told apart. */
export function sharedNames(names: string[]): string[] {
  const seen = new Map<string, number>()
  for (const n of names) seen.set(n.toLowerCase(), (seen.get(n.toLowerCase()) ?? 0) + 1)
  return [...new Set(names.filter((n) => seen.get(n.toLowerCase())! > 1))]
}
