import { BodyReader } from '../core/body'
import type { UploadBody } from './documents.service'

/**
 * POST /documents: the form fields beside the file, with the type of each checked so a wrong one is a 400 naming
 * every problem at once (#107). A multipart field sent twice arrives as a list, which the service would hand to the
 * database as an id and answer 500. Types only: the service still checks the values (the workspace, the kind, the
 * month, what it attaches to).
 */
export function parseUploadBody(body: unknown): UploadBody {
  const r = new BodyReader(body)
  const text = (field: string) => r.string(field, { optional: true }) ?? undefined
  const upload: UploadBody = {
    workspaceId: r.string('workspaceId'),
    kind: r.string('kind') as UploadBody['kind'],
    period: text('period'),
    engagementId: text('engagementId'),
    attachTo: text('attachTo'),
    attachId: text('attachId'),
    purpose: text('purpose'),
    replaces: text('replaces'),
    clearsWaiver: text('clearsWaiver'),
  }
  r.done()
  return upload
}
