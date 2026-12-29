import { BodyReader } from '../core/body'

/**
 * The request bodies of the platform admins' tools, with the type of each field checked so a wrong one is a 400
 * naming every problem at once (#107). Each runs after AdminGuard, so a non-admin is refused before their body is
 * read. Types only: the services still check the values (the highlight names, a whole count, the one role).
 */

/** PUT /admin/highlights/:kind (File Matching): the words highlighted on that kind of proof. */
export function parseHighlightsBody(body: unknown): string[] {
  const r = new BodyReader(body)
  const fields = r.strings('fields')
  r.done()
  return fields ?? []
}

/**
 * PUT /admin/settings (System settings, and Email administration's own): the values to save, by key. Each must be a
 * number; the service checks the keys and ranges.
 */
export function parseSettingsBody(body: unknown): Record<string, number> {
  const r = new BodyReader(body)
  const values = r.any('values')
  if (!values || typeof values !== 'object' || Array.isArray(values))
    r.problem('values', 'values must be an object of numbers')
  else
    for (const [k, v] of Object.entries(values))
      if (typeof v !== 'number') r.problem(`values.${k}`, `values.${k} must be a number`)
  r.done()
  return values as Record<string, number>
}

/** POST /admin/receipts-addresses/:id/release (Email administration): the count of emails the admin saw. */
export function parseReleaseBody(body: unknown): number {
  const r = new BodyReader(body)
  const seen = r.any('receivedSinceRemoval')
  if (seen === undefined) r.problem('receivedSinceRemoval', 'receivedSinceRemoval is required')
  else if (typeof seen !== 'number')
    r.problem('receivedSinceRemoval', 'receivedSinceRemoval must be a number')
  r.done()
  return seen as number
}

/**
 * PUT /admin/users/:id/role (Manage admins): the role to give, or null to take it away. Required: a body without it
 * used to read as null, so a malformed request quietly removed someone as an admin. The page always sends it.
 */
export function parseAdminRoleBody(body: unknown): string | null {
  const r = new BodyReader(body)
  const role = r.string('role', { nullable: true })
  r.done()
  return role ?? null
}
