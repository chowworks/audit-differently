import type { CreateWorkspaceRequest, Role } from '@ad/types'
import { BodyReader } from '../core/body'

/**
 * The bodies of the workspace routes and the platform admin's (GitHub issue #107), with the type of each field checked
 * before the service reads it. The service still checks the values (an email's form, a role of the list, a name's
 * length). A field the service asks for in plain words when it is missing ("An email address is needed") is optional
 * here, so it keeps that message.
 */

const optional = { optional: true, nullable: true }

/** POST /workspaces (platform admins): the workspace's name, and its first owner by email. */
export function parseCreateWorkspaceBody(body: unknown): CreateWorkspaceRequest {
  const r = new BodyReader(body)
  const name = r.string('name', optional) ?? ''
  const ownerEmail = r.string('ownerEmail', optional) ?? ''
  const ownerName = r.string('ownerName', optional) ?? undefined
  r.done()
  return { name, ownerEmail, ownerName }
}

/** PATCH /workspaces/:id and /admin/workspaces/:id: the new name. */
export function parseRenameBody(body: unknown): string {
  const r = new BodyReader(body)
  const name = r.string('name', optional) ?? ''
  r.done()
  return name
}

/** The fields a lists card may send; each card sends only its own. */
interface ListsBody {
  tagTypes?: unknown
  customFields?: unknown
  /** The custom fields as the page read them, sent with a change of them. */
  customFieldsBase?: unknown
  /** How many engagement values the owner agreed to clear: a save that would clear more is refused. */
  customFieldsClears?: unknown
  receiptsAddress?: string | null
  readEmailedReceiptsWithAi?: boolean
  /** How long documents are kept (#238): whole years, or null for indefinitely; checked by the service. */
  retentionYears?: unknown
}

/**
 * PATCH /workspaces/:id/lists and /admin/workspaces/:id/lists: each card saves its own list, so only the fields sent
 * are kept. The tag types are checked whole by cleanTagTypes, which takes any value.
 */
export function parseListsBody(body: unknown): ListsBody {
  const r = new BodyReader(body)
  const out: ListsBody = {}
  // The lists and the custom fields are checked whole by the service, in its own words (cleanCustomFields).
  if (r.has('tagTypes')) out.tagTypes = r.any('tagTypes')
  if (r.has('customFields')) out.customFields = r.any('customFields')
  if (r.has('customFieldsBase')) out.customFieldsBase = r.any('customFieldsBase')
  if (r.has('customFieldsClears')) out.customFieldsClears = r.any('customFieldsClears')
  if (r.has('receiptsAddress')) out.receiptsAddress = r.string('receiptsAddress', optional)
  if (r.has('readEmailedReceiptsWithAi'))
    out.readEmailedReceiptsWithAi = r.boolean('readEmailedReceiptsWithAi') as boolean
  if (r.has('retentionYears')) out.retentionYears = r.any('retentionYears')
  r.done()
  return out
}

export type SuggestionInput = string | { kind: 'rule-set'; name: string; links: string[] }

/** Is it a web address (http:// or https://)? */
function isWebAddress(text: string): boolean {
  try {
    const u = new URL(text)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * POST /workspaces/:id/suggestions: what to add to the lists, or a request for a new rule set (#14).
 * Keeps returning a plain string for list suggestions so existing callers and specs match unchanged. A rule set
 * request is checked whole here, every problem named by its field in one answer: the name and links come back
 * trimmed, blank links left out.
 */
export function parseSuggestionBody(body: unknown): SuggestionInput {
  const r = new BodyReader(body)
  const kind = r.string('kind', optional)
  if (kind === 'rule-set') {
    const name = (r.string('name', optional) ?? '').trim()
    const sent = r.strings('links', optional)
    // A field of the wrong type is named once, by its type, never again as missing.
    if (typeof r.any('name') === 'string' || r.any('name') == null) {
      if (!name) r.problem('name', 'Name the rule set to add')
      else if (name.length > 150) r.problem('name', 'Keep the rule set name under 150 characters')
    }
    const links: string[] = []
    for (const [i, raw] of (sent ?? []).entries()) {
      const l = raw.trim()
      if (!l) continue
      if (!isWebAddress(l))
        r.problem(`links[${i}]`, `Every link must be a web address (http:// or https://): ${l}`)
      links.push(l)
    }
    if (sent != null || r.any('links') == null) {
      if (links.length === 0)
        r.problem('links', 'Add at least one link to the official document or guidelines')
      else if (links.length > 10) r.problem('links', 'At most 10 links per request')
      else if (`${name} — ${links.join(', ')}`.length > 1000)
        r.problem('links', 'Keep the request under 1000 characters')
    }
    r.done()
    return { kind: 'rule-set', name, links }
  }
  if (kind != null && kind !== 'list')
    r.problem('kind', 'Choose what to suggest: an addition to the lists or a new rule set')
  const text = r.string('text', optional) ?? ''
  r.done()
  return text
}

/** POST /workspaces/:id/members and /admin/workspaces/:id/members: who, by email, and their role. */
export function parseMemberBody(body: unknown): {
  email: string
  displayName?: string
  role: Role
  engagementIds?: string[]
  confirmPersonal?: boolean
} {
  const r = new BodyReader(body)
  const email = r.string('email', optional) ?? ''
  const displayName = r.string('displayName', optional) ?? undefined
  const role = r.string('role') as Role
  // A monitor's engagements (#237), each one the owner confirmed; no other role has any.
  const engagementIds = r.strings('engagementIds', optional) ?? undefined
  const confirmPersonal = r.boolean('confirmPersonal', optional) ?? undefined
  r.done()
  return {
    email,
    displayName,
    role,
    ...(engagementIds && { engagementIds }),
    ...(confirmPersonal !== undefined && { confirmPersonal }),
  }
}

/** PUT /workspaces/:id/members/:userId/engagements: what a monitor (#237) may open, the whole list. */
export function parseMonitorEngagementsBody(body: unknown): {
  engagementIds: string[]
  confirmPersonal: boolean
} {
  const r = new BodyReader(body)
  const engagementIds = r.strings('engagementIds') ?? []
  const confirmPersonal = r.boolean('confirmPersonal', { optional: true }) ?? false
  r.done()
  return { engagementIds, confirmPersonal }
}

/** PATCH /workspaces/:id/members/:userId and /admin/…: the member's new role. */
export function parseRoleBody(body: unknown): Role {
  const r = new BodyReader(body)
  const role = r.string('role') as Role
  r.done()
  return role
}
