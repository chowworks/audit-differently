import { awardTermsProblems, RULE_SET_IDS, SYSTEM_SETTINGS, type EngagementInput } from '@ad/types'
import { BodyReader } from '../core/body'

const TEXT_FIELDS = [
  'funder',
  'funderContact',
  'solicitation',
  'number',
  'code',
  'indirectTerms',
  'reportTo',
  'submissionMethod',
  'preparerName',
  'preparerOrganization',
  'authorizerName',
  'authorizerOrganization',
  'proposalSubmittedOn',
  'awardedOn',
  'periodStart',
  'periodEnd',
] as const
const NUMBER_FIELDS = [
  'requestedAmount',
  'awardAmount',
  'reportDueDay',
  'graceBefore',
  'graceAfter',
] as const

/**
 * The body of POST /engagements (`partial` false) or PATCH /engagements/:id (`partial` true), with the type of each
 * field checked. A partial body keeps only the fields it has, so the update changes only those. The workspace is
 * read on a new engagement only: an engagement never moves to another workspace.
 */
export function parseEngagementBody(body: unknown, partial: false): EngagementInput
export function parseEngagementBody(body: unknown, partial: true): Partial<EngagementInput>
export function parseEngagementBody(body: unknown, partial: boolean): Partial<EngagementInput> {
  const r = new BodyReader(body)
  const out: Record<string, unknown> = {}
  const optional = { optional: true, nullable: true }
  if (!partial) out.workspaceId = r.string('workspaceId')
  for (const k of ['kind', 'name'] as const)
    if (!partial || r.has(k)) out[k] = r.string(k, { optional: partial })
  for (const k of TEXT_FIELDS) if (r.has(k)) out[k] = r.string(k, optional)
  for (const k of NUMBER_FIELDS) if (r.has(k)) out[k] = r.numberLike(k, optional)
  if (r.has('funders')) out.funders = fundersBody(r)
  if (r.has('tracks')) out.tracks = r.strings('tracks', { optional: true })
  if (r.has('waivers')) out.waivers = r.textMap('waivers', optional)
  // cleanTags checks that each tag is one of the workspace's; here only that it is a list of text (null clears).
  if (r.has('tags')) out.tags = r.strings('tags', optional)
  if (r.has('eligibilityItems')) out.eligibilityItems = checklist(r)
  if (r.has('ruleSets')) {
    const sets = r.strings('ruleSets', optional)
    if (sets?.some((s) => !(RULE_SET_IDS as readonly string[]).includes(s)))
      r.problem('ruleSets', 'Choose rule sets from the list')
    out.ruleSets = sets
  }
  // Keep its own list instead of the workspace's (#116).
  if (r.has('ownRuleSets')) out.ownRuleSets = r.boolean('ownRuleSets') ?? false
  if (r.has('awardTerms')) out.awardTerms = awardTermsBody(r)
  // Checked against the workspace's fields (cleanCustomValues); left out, a change keeps the values it has.
  if (r.has('customValues')) out.customValues = r.any('customValues')
  r.done()
  return out as Partial<EngagementInput>
}

/**
 * The award's funders (#96): a list of objects, with the type of each field checked. Their values (a name missing, the totals) are checked with the award's amount by the service.
 */
function fundersBody(r: BodyReader): unknown {
  const list = r.any('funders')
  if (!Array.isArray(list)) {
    r.problem('funders', 'funders must be a list')
    return list
  }
  // The limit in force is the service's to check: an award from before it was lowered keeps its own.
  if (list.length > SYSTEM_SETTINGS['max-funders'].max)
    r.problem('funders', `At most ${SYSTEM_SETTINGS['max-funders'].max} funders`)
  list.forEach((item: unknown, i) => {
    const at = `funders[${i}]`
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      r.problem(at, `${at} must be an object`)
      return
    }
    const f = item as Record<string, unknown>
    for (const k of [
      'id',
      'name',
      'awardNumber',
      'indirectRate',
      'city',
      'state',
      'country',
      'contactName',
      'contactEmail',
    ])
      if (f[k] != null && typeof f[k] !== 'string')
        r.problem(`${at}.${k}`, `${at}.${k} must be text`)
    for (const k of ['amount', 'percent'])
      if (
        f[k] != null &&
        !((typeof f[k] === 'number' || typeof f[k] === 'string') && Number.isFinite(Number(f[k])))
      )
        r.problem(`${at}.${k}`, `${at}.${k} must be a number`)
  })
  return list
}

/** The body of POST /engagements/:id/reports. */
export function parseReportBody(body: unknown): { period: string } {
  const r = new BodyReader(body)
  const period = r.string('period')
  r.done()
  return { period }
}

/** The body of POST /engagements/:id/participants. */
export function parseParticipantBody(body: unknown): {
  participantId: string
  displayName: string
  enrollmentStatus?: string
  tags?: unknown
} {
  const r = new BodyReader(body)
  const participantId = r.string('participantId')
  const displayName = r.string('displayName')
  const enrollmentStatus =
    r.string('enrollmentStatus', { optional: true, nullable: true }) ?? undefined
  const tags = r.strings('tags', { optional: true, nullable: true })
  r.done()
  return { participantId, displayName, enrollmentStatus, tags }
}

/**
 * The eligibility checklist: a list of objects whose `label` and `key` are text and `required` is true or false.
 * cleanEligibilityItems turns any value into text or a boolean, so a label of 123 or a `required` of "false" would
 * be saved as a different checklist. Each item is checked on its own, so one try names every problem. A property
 * left out keeps its default there (the key from the label, not required); the values (a label's length, the number
 * of items) are still checked there.
 */
function checklist(r: BodyReader): unknown {
  const items = r.any('eligibilityItems')
  if (!Array.isArray(items)) {
    r.problem('eligibilityItems', 'eligibilityItems must be a list')
    return items
  }
  items.forEach((item: unknown, i) => {
    const at = `eligibilityItems[${i}]`
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      r.problem(at, `${at} must be an object`)
      return
    }
    const entry = item as Record<string, unknown>
    for (const k of ['label', 'key'] as const)
      if (entry[k] !== undefined && typeof entry[k] !== 'string')
        r.problem(`${at}.${k}`, `${at}.${k} must be text`)
    if (entry.required !== undefined && typeof entry.required !== 'boolean')
      r.problem(`${at}.required`, `${at}.required must be true or false`)
  })
  return items
}

/**
 * The award's own terms (Rule set 7, #14): checks types (object shape, scalars, list items) and the values
 * cleanAwardTerms would otherwise drop (awardTermsProblems) in one pass, so a bad payload never fails with a 500 or
 * hides later field problems. Value cleaning happens in cleanAwardTerms.
 */
function awardTermsBody(r: BodyReader): unknown {
  const raw = r.any('awardTerms')
  if (raw === null || raw === undefined) return raw
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    r.problem('awardTerms', 'awardTerms must be an object')
    return raw
  }
  const o = raw as Record<string, unknown>
  if (
    o.adminCapPct !== undefined &&
    o.adminCapPct !== null &&
    typeof o.adminCapPct !== 'number' &&
    typeof o.adminCapPct !== 'string'
  )
    r.problem('awardTerms.adminCapPct', 'awardTerms.adminCapPct must be a number')
  if (
    o.foreignTravelAllowed !== undefined &&
    o.foreignTravelAllowed !== null &&
    typeof o.foreignTravelAllowed !== 'boolean'
  )
    r.problem(
      'awardTerms.foreignTravelAllowed',
      'awardTerms.foreignTravelAllowed must be true or false'
    )
  if (
    o.reportingForms !== undefined &&
    o.reportingForms !== null &&
    typeof o.reportingForms !== 'string'
  )
    r.problem('awardTerms.reportingForms', 'awardTerms.reportingForms must be text')

  // cleanAwardTerms keeps the first 50 rows of each list; more is refused rather than dropped.
  const most = {
    waivedApprovals: 'waived approvals',
    dailyCaps: 'dollar caps',
    customTerms: 'award terms',
  }
  const checkList = (key: 'waivedApprovals' | 'dailyCaps' | 'customTerms') => {
    const val = o[key]
    if (val === undefined || val === null) return
    if (!Array.isArray(val)) {
      r.problem(`awardTerms.${key}`, `awardTerms.${key} must be a list`)
      return
    }
    if (val.length > 50) r.problem(`awardTerms.${key}`, `At most 50 ${most[key]}`)
    val.forEach((item: unknown, i) => {
      const at = `awardTerms.${key}[${i}]`
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        r.problem(at, `${at} must be an object`)
        return
      }
      const e = item as Record<string, unknown>
      if (key === 'waivedApprovals') {
        if (typeof e.ruleId !== 'string') r.problem(`${at}.ruleId`, `${at}.ruleId must be text`)
        // cleanAwardTerms skips a waiver with no rule, and its citation and note with it.
        else if (
          e.ruleId.trim() === '' &&
          [e.citation, e.note].some((v) => typeof v === 'string' && v.trim() !== '')
        )
          r.problem(`${at}.ruleId`, `Waived approval ${i + 1}: choose the rule it waives`)
        for (const k of ['citation', 'note'] as const)
          if (e[k] !== undefined && e[k] !== null && typeof e[k] !== 'string')
            r.problem(`${at}.${k}`, `${at}.${k} must be text`)
      } else if (key === 'dailyCaps') {
        for (const k of ['label', 'unit', 'citation', 'outcome'] as const)
          if (e[k] !== undefined && e[k] !== null && typeof e[k] !== 'string')
            r.problem(`${at}.${k}`, `${at}.${k} must be text`)
        if (
          e.amount !== undefined &&
          e.amount !== null &&
          typeof e.amount !== 'number' &&
          typeof e.amount !== 'string'
        )
          r.problem(`${at}.amount`, `${at}.amount must be a number`)
      } else {
        for (const k of [
          'id',
          'citation',
          'covers',
          'outcome',
          'plain',
          'overridesRuleId',
        ] as const)
          if (e[k] !== undefined && e[k] !== null && typeof e[k] !== 'string')
            r.problem(`${at}.${k}`, `${at}.${k} must be text`)
      }
    })
  }
  checkList('waivedApprovals')
  checkList('dailyCaps')
  checkList('customTerms')
  // The values cleanAwardTerms would drop without a word, refused here as the form says them.
  const p = awardTermsProblems(raw)
  if (p.adminCapPct)
    r.problem('awardTerms.adminCapPct', `Administrative cost cap: ${p.adminCapPct}`)
  if (p.reportingForms)
    r.problem('awardTerms.reportingForms', `Reporting forms & cadence: ${p.reportingForms}`)
  // Each row's problems, field by field, in the form's words.
  const each = (list: Record<string, string | undefined>[], key: string, name: string) =>
    list.forEach((row, i) => {
      for (const [field, message] of Object.entries(row))
        if (message) r.problem(`awardTerms.${key}[${i}].${field}`, `${name} ${i + 1}: ${message}`)
    })
  each(p.waivers, 'waivedApprovals', 'Waived approval')
  each(p.caps, 'dailyCaps', 'Dollar cap')
  each(p.custom, 'customTerms', 'Award term')
  return raw
}
