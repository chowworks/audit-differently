/**
 * The funders of an award (GitHub issue #96; owner's decisions, 2026-12-23): a short list on the engagement, each with
 * its share. A record only: one monthly form, spending is not split by funder, no funder is primary, and no amount paid
 * is kept. How it is paid is one per award (owner's decision, 2026-12-24): the ready-made custom field.
 */

/** The most funders an award may have until a platform admin sets another number (Admin tools → System settings). */
export const DEFAULT_MAX_FUNDERS = 10
/** What that number may be. The database refuses a list above `max` too (migration 20261231000100). */
export const MAX_FUNDERS_RANGE = { min: 2, max: 50 }

/** Admin tools → System settings: the numbers that hold for every workspace, and each change, newest first. */
export interface SystemSettingsDto {
  maxFunders: number
  history: { changedAt: string; changedByEmail: string | null; before: number; after: number }[]
}

export interface AwardFunder {
  /** Never changes, so a renamed funder is still the same one in the access log. */
  id: string
  name: string
  /**
   * The four facts below are the award's own while it has one funder (`fundersOf` fills them in): they are kept with
   * the funder only when there are several.
   */
  awardNumber: string | null
  /** The amount this funder committed. */
  amount: number | null
  /** Its percentage of the award, to two decimals. */
  percent: number | null
  /** Its indirect rate, in words as the award states it: "10% de minimis", "none". */
  indirectRate: string | null
  city: string | null
  state: string | null
  country: string | null
  contactName: string | null
  /** What ties a funder's monitor to the award (#237, phase 2). */
  contactEmail: string | null
}

export const FUNDER_FIELD_LABELS: Record<Exclude<keyof AwardFunder, 'id'>, string> = {
  name: 'Funding organization',
  awardNumber: 'Award number',
  amount: 'Amount committed',
  percent: 'Percentage of the award',
  indirectRate: 'Indirect rate',
  city: 'City',
  state: 'State',
  country: 'Country',
  contactName: 'Contact name',
  contactEmail: 'Contact email',
}

/** The engagement a list of funders is on: its own text and figures, which a single funder's are. */
export interface FundedAward {
  funders?: unknown
  funder?: string | null
  funderContact?: string | null
  number?: string | null
  awardAmount?: unknown
  indirectTerms?: string | null
}

const FUNDER_TEXT = [
  'awardNumber',
  'indirectRate',
  'city',
  'state',
  'country',
  'contactName',
  'contactEmail',
] as const

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const textOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const numberOf = (v: unknown) => {
  if (v == null || (typeof v === 'string' && !v.trim())) return null
  const n = Number(v)
  return Number.isFinite(n) ? round2(n) : null
}

export const blankFunder = (id: string): AwardFunder => ({
  id,
  name: '',
  awardNumber: null,
  amount: null,
  percent: null,
  indirectRate: null,
  city: null,
  state: null,
  country: null,
  contactName: null,
  contactEmail: null,
})

/** Whether anything was entered for a funder. */
export const isBlankFunder = (f: AwardFunder) =>
  Object.entries(f).every(([k, v]) => k === 'id' || v == null || v === '')

/** One funder alone keeps no number, amount, percentage or indirect rate: they are the award's. */
const withoutShare = (f: AwardFunder): AwardFunder => ({
  ...f,
  awardNumber: null,
  amount: null,
  percent: null,
  indirectRate: null,
})

/**
 * A list of funders as it is stored, from a row or a request: text trimmed, figures to two decimals, each with an id of
 * its own. One funder alone keeps no number, amount, percentage or indirect rate (they are the award's), and one with
 * nothing entered is no funder.
 */
export function cleanFunders(value: unknown): AwardFunder[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  const list = value
    .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v))
    .map((v, i) => {
      let id = typeof v.id === 'string' && /^[\w-]{1,40}$/.test(v.id) ? v.id : `funder-${i + 1}`
      for (let n = 1; ids.has(id); n++) id = `funder-${i + 1}-${n}`
      ids.add(id)
      const f = blankFunder(id)
      f.name = textOf(v.name) ?? ''
      for (const k of FUNDER_TEXT) f[k] = textOf(v[k])
      f.amount = numberOf(v.amount)
      f.percent = numberOf(v.percent)
      return f
    })
  if (list.length !== 1) return list
  const only = withoutShare(list[0]!)
  return isBlankFunder(only) ? [] : [only]
}

/** Whether two lists say the same once stored: an unchanged list is neither checked nor written. */
export const sameFunders = (a: unknown, b: unknown) =>
  JSON.stringify(cleanFunders(a)) === JSON.stringify(cleanFunders(b))

// No two parts of these can match the same characters, so a long or odd contact cannot stall them.
const EMAIL = /^[^\s@<>(),;]+@[^\s@<>(),;.]+(?:\.[^\s@<>(),;.]+)+$/
const BETWEEN_WORDS = /[\s,;<>()]/

/** The text without the spaces, punctuation and brackets around it. */
function trimmed(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && BETWEEN_WORDS.test(text[start]!)) start++
  while (end > start && BETWEEN_WORDS.test(text[end - 1]!)) end--
  return text.slice(start, end)
}

/** A contact without its email and the brackets around it: "Dana Reyes (dana@…), Officer" is "Dana Reyes, Officer". */
function withoutEmail(contact: string, word: string): string {
  const bracketed = [`(${word})`, `<${word}>`].find((w) => contact.includes(w))
  const parts = contact
    .replace(bracketed ?? word, () => '')
    .split(',')
    .map((part) => part.split(/\s/).filter(Boolean).join(' '))
  return trimmed(parts.filter(Boolean).join(', '))
}

/** The one funder an engagement names in its own text (every award before #96, and a new one), or none. */
function namedFunder(e: FundedAward): AwardFunder[] {
  const contact = e.funderContact?.trim() ?? ''
  if (!e.funder?.trim() && !contact) return []
  // The first word that is an email address, a sentence's full stop after it aside.
  const bare = (word: string) => (word.endsWith('.') ? word.slice(0, -1) : word)
  const word = contact.split(BETWEEN_WORDS).find((w) => EMAIL.test(bare(w)))
  const email = word ? bare(word) : null
  const name = word ? withoutEmail(contact, word) : contact
  return [
    {
      ...blankFunder('funder-1'),
      name: e.funder?.trim() ?? '',
      contactName: name || null,
      contactEmail: email,
    },
  ]
}

/** The funders of an engagement as they are stored, or as its own text names the one it has. */
export function storedFunders(e: FundedAward): AwardFunder[] {
  const list = cleanFunders(e.funders)
  return list.length ? list : namedFunder(e)
}

/** The funders of an engagement as its page shows them: one alone has the award's number, amount and terms, and all of it. */
export function fundersOf(e: FundedAward): AwardFunder[] {
  const list = storedFunders(e)
  if (list.length !== 1) return list
  return [
    {
      ...list[0]!,
      awardNumber: textOf(e.number),
      amount: numberOf(e.awardAmount),
      percent: 100,
      indirectRate: textOf(e.indirectTerms),
    },
  ]
}

/** The funders in words, kept as the engagement's `funder`: "Harbor Board, City Fund and Elm Trust". */
export function funderNames(list: AwardFunder[]): string {
  const names = list.map((f) => f.name).filter(Boolean)
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** Several funders as the monthly report's form names them: "Harbor Board, City Fund & Elm Trust". */
export const submittedTo = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`

/** The funders' contacts in words, kept as the engagement's `funderContact`. */
export const funderContacts = (list: AwardFunder[]) =>
  list
    .map((f) => [f.contactName, f.contactEmail].filter(Boolean).join(', '))
    .filter(Boolean)
    .join('; ')

export type FunderProblems = {
  /** What is wrong with each funder, by field. */
  rows: Partial<Record<keyof AwardFunder, string>>[]
  /** What is wrong with their totals. */
  percentTotal: string | null
  amountTotal: string | null
}

const dollars = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The funders' percentages and amounts added up. */
export const funderTotals = (list: AwardFunder[]) => ({
  percent: round2(list.reduce((t, f) => t + (f.percent ?? 0), 0)),
  amount: round2(list.reduce((t, f) => t + (f.amount ?? 0), 0)),
})

/** Whether an amount is its percentage of the award, give or take the list's rounding, in hundredths or in cents. */
const agrees = (f: AwardFunder, award: number, count: number) =>
  Math.abs(f.amount! - (award * f.percent!) / 100) <=
  Math.max(award / 100, 1) * count * 0.005 + 1e-9

/** The funder that takes a list's rounding: the largest share (the last of equals), which it can never use up. */
const largest = (list: AwardFunder[], k: 'percent' | 'amount') =>
  list.reduce((top, f, i) => ((f[k] ?? 0) >= (list[top]![k] ?? 0) ? i : top), 0)

/**
 * Amounts that make up the award exactly, whose percentages miss 100% by rounding alone (three equal thirds are 33.33%
 * each): the largest share takes the leftover hundredths. Anything else is left as it is.
 */
export function settlePercents(list: AwardFunder[], awardAmount: number | null): AwardFunder[] {
  const { percent, amount } = funderTotals(list)
  if (
    list.length < 2 ||
    list.some((f) => f.percent == null || f.amount == null) ||
    amount !== awardAmount ||
    percent === 100 ||
    Math.abs(100 - percent) > list.length * 0.005 + 1e-9
  )
    return list
  const top = largest(list, 'percent')
  return list.map((f, i) => (i === top ? { ...f, percent: round2(f.percent! + 100 - percent) } : f))
}

/**
 * Everything wrong with an award's funders, for the form and the API alike. The percentages total 100% and the amounts
 * the award's; until the award amount is known, no funder has an amount.
 */
export function funderProblems(given: AwardFunder[], awardAmount: unknown): FunderProblems {
  // An award of $0 is one whose amount is not known yet, as the forms show it.
  const award = numberOf(awardAmount) || null
  const several = given.length > 1
  const names = given.map((f) => f.name.trim().toLowerCase())
  const rows = given.map((f, i) => {
    const p: FunderProblems['rows'][number] = {}
    if (!f.name.trim()) {
      if (several || !isBlankFunder(withoutShare(f))) p.name = 'Name the funding organization'
    } else if (names.indexOf(names[i]!) !== i) p.name = 'This funder is already on the list'
    for (const k of ['name', ...FUNDER_TEXT] as const)
      // One funder's number and rate are the award's own, not entered here.
      if (!several && (k === 'awardNumber' || k === 'indirectRate')) continue
      else if ((f[k] ?? '').length > 200) p[k] = 'At most 200 characters'
    if (f.contactEmail && !EMAIL.test(f.contactEmail.trim()))
      p.contactEmail = 'Enter an email address, like name@example.org'
    if (!several) return p
    if (f.percent == null) p.percent = 'Enter its percentage of the award'
    else if (f.percent <= 0 || f.percent > 100) p.percent = 'Enter a percentage above 0, up to 100'
    if (award == null) {
      if (f.amount != null) p.amount = 'Enter the award amount first, or clear this'
    } else if (f.amount == null) p.amount = 'Enter the amount it committed'
    else if (f.amount <= 0) p.amount = 'Enter an amount above $0'
    else if (!p.percent && !agrees(f, award, given.length))
      p.percent = `${dollars(f.amount)} is ${round2((f.amount / award) * 100)}% of the award, not ${f.percent}%`
    return p
  })
  const total = funderTotals(given)
  return {
    rows,
    percentTotal:
      several && given.every((f) => f.percent != null) && total.percent !== 100
        ? `The percentages total ${total.percent}%; they must total 100%`
        : null,
    amountTotal:
      several && award != null && given.every((f) => f.amount != null) && total.amount !== award
        ? `The amounts total ${dollars(total.amount)}; the award is ${dollars(award)}`
        : null,
  }
}

/** The same problems as sentences, each naming its funder: the API's refusal. */
export function funderProblemWords(list: AwardFunder[], awardAmount: unknown): string[] {
  const p = funderProblems(list, awardAmount)
  return [
    ...p.rows.flatMap((row, i) =>
      Object.values(row).map((m) => `${list[i]!.name.trim() || `Funder ${i + 1}`}: ${m}`)
    ),
    ...[p.percentTotal, p.amountTotal].filter((m): m is string => !!m),
  ]
}

/** What each percentage comes to, to the cent; the largest takes the rounding, so they add up to the award. */
export function amountsFromPercents(list: AwardFunder[], awardAmount: number): AwardFunder[] {
  const split = list.map((f) => ({ ...f, amount: round2((awardAmount * (f.percent ?? 0)) / 100) }))
  const top = largest(split, 'amount')
  const left = awardAmount - funderTotals(split).amount
  return split.map((f, i) => (i === top ? { ...f, amount: round2(f.amount + left) } : f))
}
