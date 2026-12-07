import type { SetupFlag } from '@ad/types'
import { Button } from '@/components/ui'
import '@/pages/report-layouts/report-layouts.css'

/**
 * Where an engagement an email made stands (#156): what the email could not settle, each with what to do, and Mark
 * reviewed. Drawn as the month page's status panel is (CLAUDE.md, "Where a record stands"); owners and bookkeepers only.
 */
export function SetupReview({
  flags,
  busy,
  onUpload,
  onReviewed,
}: {
  flags: SetupFlag[]
  busy: boolean
  /** "Upload a copy" beside a file the email could not read or save. */
  onUpload: (fileName: string) => void
  onReviewed: () => void
}) {
  return (
    <section className="rl-status" aria-label="Setup to review">
      <h2 className="rl-status-head">
        <span className="rl-status-icon" aria-hidden="true">
          📬
        </span>
        Made from emailed award documents
      </h2>
      <p className="rl-status-text">
        {flags.length
          ? 'Check what the email could not settle:'
          : 'Nothing was flagged. Check its details and budget against the documents.'}
      </p>
      {flags.length > 0 && (
        <ul className="rl-status-list">
          {flags.map((f, i) => (
            <li key={i}>
              <span>{f.text}</span>
              {f.fileName && (
                <Button size="sm" kind="navy" disabled={busy} onClick={() => onUpload(f.fileName!)}>
                  Upload a copy
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="rl-status-actions">
        <p className="rl-status-next">
          <b>What to do next:</b> fix each item, then mark the setup reviewed.
        </p>
        <Button kind="navy" disabled={busy} onClick={onReviewed}>
          Mark reviewed
        </Button>
      </div>
    </section>
  )
}
