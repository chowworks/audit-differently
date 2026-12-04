import { BadRequestException, ConflictException } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import {
  CUSTOM_FIELD_TYPES,
  CUSTOM_FIELD_TYPE_LABELS,
  ENGAGEMENT_KINDS,
  ENGAGEMENT_KIND_LABELS,
  missingCustomFields,
  type CustomField,
  type CustomFieldType,
  type CustomValue,
  type CustomValues,
  type EngagementKind,
  type TagValue,
} from '@ad/types'

const bad = (m: string) => new BadRequestException(m)
/** Names the portfolio's search uses for its own filters, so a field of the same name could never be picked there. */
const RESERVED_LABELS = ['award type']

/**
 * The workspace's custom fields as they stand, held still until the transaction ends: a save of the fields and a save
 * of an engagement's values each take the same lock (an advisory lock, parameterized), so a value is never written
 * against fields another save has just changed. A caller that checked against other fields refuses with STALE_FIELDS.
 */
export async function lockedCustomFields(
  tx: Prisma.TransactionClient,
  workspaceId: string
): Promise<CustomField[]> {
  await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`custom-fields:${workspaceId}`}))`
  const w = await tx.workspace.findFirst({
    where: { id: workspaceId },
    select: { customFields: true },
  })
  return customFieldsOf(w ?? {})
}

/** More engagements have a value being removed than the owner was warned of: nothing is saved. */
export const staleValues = () =>
  new ConflictException(
    'Since this page was opened, more engagements were given a value you are removing. Reload the page to see how many, then try again.'
  )

/** The custom fields changed between the check and the save: nothing is saved. */
export const staleFields = () =>
  new ConflictException(
    "The workspace's custom fields changed while you were saving. Reload the page and try again."
  )

/**
 * The same fields, compared whole and in order (key, name, type, kinds, required, values), property by property:
 * the database's JSON keeps no order of properties.
 */
export const sameFields = (a: CustomField[], b: CustomField[]) => {
  const flat = (fs: CustomField[]) =>
    JSON.stringify(
      // Read loosely: one side may be the list a page sent back.
      fs.map((raw) => {
        const f = (raw ?? {}) as Partial<CustomField>
        return [
          f.key,
          f.label,
          f.type,
          f.kinds,
          f.required === true,
          f.onOverview === true,
          Array.isArray(f.options) ? f.options.map((o) => [o?.key, o?.label]) : [],
        ]
      })
    )
  return flat(a) === flat(b)
}
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** A workspace's custom fields as stored (a JSON column, empty until its owners add one). */
export function customFieldsOf(w: { customFields?: unknown }): CustomField[] {
  return Array.isArray(w.customFields) ? (w.customFields as CustomField[]) : []
}

/** An engagement's custom values as stored. */
export function customValuesOf(c: { customValues?: unknown }): CustomValues {
  const v = c.customValues
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as CustomValues) : {}
}

/** A field as the access log shows it: "Program officer (Text, required; Grant, Contract)". Owners' words. */
export const customFieldWords = (f: CustomField) =>
  `${f.label} (${CUSTOM_FIELD_TYPE_LABELS[f.type]}${f.required ? ', required' : ''}${f.onOverview ? ', on overview cards' : ''}; ${f.kinds
    .map((k) => ENGAGEMENT_KIND_LABELS[k])
    .join(
      ', '
    )})${f.type === 'list' || f.type === 'multi' ? `: ${f.options.map((o) => o.label).join(', ')}` : ''}`

/** A new key made from a label, with a random tail so it never takes the key of one removed earlier. */
function newKey(label: string, taken: (k: string) => boolean): string {
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'field'
  let key: string
  do key = `${slug}-${randomBytes(2).toString('hex')}`
  while (taken(key))
  return key
}

function labelOf(given: unknown, what: string): string {
  const label = typeof given === 'string' ? given.trim() : ''
  if (!label) throw bad(`Each ${what} needs a name`)
  if (label.length > 60) throw bad(`Keep each ${what} under 60 characters`)
  return label
}

/**
 * The custom fields an owner saved, checked against the list they replace. A field that names a key keeps it (and its
 * type: a new type is a new field), so a rename keeps every engagement's value; one without a key is new. A field or a
 * list value left out is removed (`removedCustomValues`): the caller clears it from every engagement in the same
 * transaction.
 */
export function cleanCustomFields(given: unknown, before: CustomField[]): CustomField[] {
  if (!Array.isArray(given)) throw bad('customFields must be a list')
  if (given.length > 30) throw bad('Up to 30 custom fields')
  const known = new Map(before.map((f) => [f.key, f]))
  const keys = new Set<string>()
  const labels = new Set<string>()
  return given.map((raw) => {
    const f = (raw ?? {}) as Partial<CustomField>
    const label = labelOf(f.label, 'field')
    if (RESERVED_LABELS.includes(label.toLowerCase()))
      throw bad(`${label} is a name the engagements search uses already; choose another`)
    if (labels.has(label.toLowerCase())) throw bad(`${label} is in the list twice`)
    labels.add(label.toLowerCase())
    let was: CustomField | undefined
    if (f.key !== undefined && f.key !== null) {
      was = known.get(String(f.key))
      if (!was) throw bad(`${label} is not a field of this list`)
      if (keys.has(was.key)) throw bad(`${label} uses another field's key; each field once`)
    }
    const type = (was?.type ?? f.type) as CustomFieldType
    if (!CUSTOM_FIELD_TYPES.includes(type))
      throw bad(`Choose the type of ${label}: text, number, date, checkbox or a list`)
    if (was && f.type !== undefined && f.type !== was.type)
      throw bad(
        `${label} is a ${CUSTOM_FIELD_TYPE_LABELS[was.type].toLowerCase()} field; add a new field for another type`
      )
    if (
      !Array.isArray(f.kinds) ||
      f.kinds.some((k) => !ENGAGEMENT_KINDS.includes(k as EngagementKind))
    )
      throw bad(`Choose which kinds of engagement show ${label}`)
    const kinds = ENGAGEMENT_KINDS.filter((k) => f.kinds!.includes(k))
    if (kinds.length === 0) throw bad(`Choose which kinds of engagement show ${label}`)
    if (f.required !== undefined && typeof f.required !== 'boolean')
      throw bad(`Say whether ${label} is required: true or false`)
    if (f.onOverview !== undefined && typeof f.onOverview !== 'boolean')
      throw bad(`Say whether ${label} shows on the overview cards: true or false`)
    const key = was?.key ?? newKey(label, (k) => known.has(k) || keys.has(k))
    keys.add(key)
    return {
      key,
      label,
      type,
      kinds,
      // A checkbox always has an answer, ticked or not: it is never required.
      required: type !== 'checkbox' && f.required === true,
      options:
        type === 'list' || type === 'multi'
          ? cleanOptions(f.options, was?.options ?? [], label)
          : [],
      onOverview: f.onOverview === true,
    }
  })
}

function cleanOptions(given: unknown, before: TagValue[], field: string): TagValue[] {
  if (!Array.isArray(given) || given.length === 0) throw bad(`Give ${field} at least one value`)
  if (given.length > 50) throw bad(`Up to 50 values for ${field}`)
  const known = new Map(before.map((v) => [v.key, v]))
  const keys = new Set<string>()
  const labels = new Set<string>()
  return given.map((raw) => {
    const v = (raw ?? {}) as Partial<TagValue>
    const label = labelOf(v.label, 'value')
    if (labels.has(label.toLowerCase())) throw bad(`${label} is in ${field} twice`)
    labels.add(label.toLowerCase())
    let key: string
    if (v.key !== undefined && v.key !== null) {
      if (!known.has(String(v.key))) throw bad(`${label} is not a value of ${field}`)
      key = String(v.key)
      if (keys.has(key)) throw bad(`${label} uses another value's key in ${field}; each value once`)
    } else key = newKey(label, (k) => known.has(k) || keys.has(k))
    keys.add(key)
    return { key, label }
  })
}

/**
 * What saving `after` over `before` takes off engagements: a removed field (`option` null) clears its value
 * everywhere, a removed list value clears the value of the engagements that chose it.
 */
export function removedCustomValues(
  before: CustomField[],
  after: CustomField[]
): { field: CustomField; option: TagValue | null }[] {
  const now = new Map(after.map((f) => [f.key, f]))
  return before.flatMap((f): { field: CustomField; option: TagValue | null }[] => {
    const kept = now.get(f.key)
    if (!kept) return [{ field: f, option: null }]
    return f.options
      .filter((o) => !kept.options.some((k) => k.key === o.key))
      .map((o) => ({ field: f, option: o }))
  })
}

/**
 * An engagement's custom values, checked against the workspace's fields: each a field of the workspace, of its type
 * (a list's value one of its own), empty ones left out; then every required field of `kind` filled, or one message
 * naming each that is not. A value of a field that does not apply to `kind` is kept, so changing the kind back finds it.
 */
export function cleanCustomValues(
  given: unknown,
  fields: CustomField[],
  kind: EngagementKind
): CustomValues {
  if (given === undefined || given === null) given = {}
  if (typeof given !== 'object' || Array.isArray(given))
    throw bad('customValues must be an object of field keys')
  const byKey = new Map(fields.map((f) => [f.key, f]))
  const out: CustomValues = {}
  const problems: string[] = []
  const wrong = new Set<string>()
  for (const [key, raw] of Object.entries(given as Record<string, unknown>)) {
    const f = byKey.get(key)
    if (!f) {
      problems.push(`${key} is not a custom field of this workspace`)
      continue
    }
    const v = valueOf(f, raw)
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      problems.push(v.problem)
      wrong.add(key)
    } else if (v !== null) out[key] = v
  }
  // Every problem in one answer; a required field whose value is wrong is named once, for its value.
  const missing = missingCustomFields(fields, kind, out).filter((f) => !wrong.has(f.key))
  if (missing.length)
    problems.push(
      `Fill in ${missing.length === 1 ? 'the required field' : 'the required fields'} ${missing
        .map((f) => f.label)
        .join(', ')}`
    )
  if (problems.length) throw bad(problems.join('. '))
  // In the owners' order, so a Save that changes nothing compares equal.
  return Object.fromEntries(fields.filter((f) => f.key in out).map((f) => [f.key, out[f.key]!]))
}

/** One value checked: the value to keep, null for none, or what is wrong with it. */
function valueOf(f: CustomField, raw: unknown): CustomValue | null | { problem: string } {
  if (raw === null || raw === undefined || raw === '') return null
  switch (f.type) {
    case 'text': {
      if (typeof raw !== 'string') return { problem: `${f.label} must be text` }
      const t = raw.trim()
      if (t.length > 500) return { problem: `Keep ${f.label} under 500 characters` }
      return t || null
    }
    case 'number': {
      // Spaces alone are no number: Number('') would read them as 0.
      if (typeof raw === 'string' && raw.trim() === '') return null
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN
      if (!Number.isFinite(n) || Math.abs(n) >= 1e12)
        return { problem: `${f.label} must be a number` }
      return n
    }
    case 'date':
      // Date.parse rolls 2026-02-30 over to March 2: the day must come back as given.
      if (
        typeof raw !== 'string' ||
        !DAY.test(raw) ||
        Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) ||
        new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) !== raw
      )
        return { problem: `${f.label} must be a date, YYYY-MM-DD` }
      return raw
    case 'checkbox':
      if (typeof raw !== 'boolean') return { problem: `${f.label} must be true or false` }
      return raw || null
    case 'list':
      if (typeof raw !== 'string' || !f.options.some((o) => o.key === raw))
        return { problem: `${f.label} must be one of its values` }
      return raw
    case 'multi': {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string'))
        return { problem: `${f.label} must be a list of its values` }
      if (raw.some((x) => !f.options.some((o) => o.key === x)))
        return { problem: `${f.label} must hold only its own values` }
      // Each once, in the list's order, so a Save that changes nothing compares equal.
      const keys = f.options.map((o) => o.key).filter((k) => (raw as string[]).includes(k))
      return keys.length ? keys : null
    }
  }
}
