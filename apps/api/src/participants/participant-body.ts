import { BodyReader } from '../core/body'

/**
 * The request bodies of a participant's own routes, with the type of each field checked so a wrong one is a 400
 * naming every problem, never a TypeError and a 500 (#107). Types only: the service still checks the values (a
 * name's length, a number used twice, the workspace's tags, the checklist item). Participant data is personal: the
 * messages name the field, never its value.
 */

/** PATCH /participants/:id: the details to correct. A field left out is unchanged. */
export function parseParticipantUpdateBody(body: unknown): {
  participantId?: string
  displayName?: string
  enrollmentStatus?: string
} {
  const r = new BodyReader(body)
  const out: { participantId?: string; displayName?: string; enrollmentStatus?: string } = {}
  for (const k of ['participantId', 'displayName', 'enrollmentStatus'] as const)
    if (r.has(k)) out[k] = r.string(k)
  r.done()
  return out
}

/**
 * PATCH /participants/:id/tags: the participant's tags, a list of text. Left out or null passes on, so the service
 * answers with its own words ("send [] to clear them").
 */
export function parseParticipantTagsBody(body: unknown): string[] | null | undefined {
  const r = new BodyReader(body)
  const tags = r.strings('tags', { optional: true, nullable: true })
  r.done()
  return tags
}

/** POST /participants/:id/documents: a document already filed, put in the participant's file under a checklist item. */
export function parseParticipantAttachBody(body: unknown): { documentId: string; purpose: string } {
  const r = new BodyReader(body)
  const documentId = r.string('documentId')
  const purpose = r.string('purpose')
  r.done()
  return { documentId, purpose }
}
