import { BodyReader } from '../core/body'
import type { ConfirmBody } from './deletion.service'

/**
 * DELETE /engagements/:id and DELETE /workspaces/:id: the owner's typed confirmation and the export it follows, with
 * the type of each field checked so a wrong one is a 400 naming every problem at once (#107). Types only: the service
 * still checks the values (the exact name, the phrase, a finished export under an hour old).
 */
export function parseConfirmBody(body: unknown): ConfirmBody {
  const r = new BodyReader(body)
  const confirmName = r.string('confirmName', { optional: true, nullable: true }) ?? undefined
  const confirmPhrase = r.string('confirmPhrase', { optional: true, nullable: true }) ?? undefined
  const deletionId = r.string('deletionId', { optional: true, nullable: true }) ?? undefined
  r.done()
  return { deletionId, confirmName, confirmPhrase }
}
