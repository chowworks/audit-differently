import {
  AWARD_FIELD_LABELS,
  type AwardField,
  type DocumentDto,
  type EmailedReadValue,
  type SetupFlag,
} from '@ad/types'
import { DocumentLink } from '@/components/DocumentLink'
import { Button, Chip } from '@/components/ui'
import { money, shortDate } from '@/lib/format'
import '@/pages/report-layouts/report-layouts.css'

/**
 * Where an engagement an email made stands (#156): what the email could not settle, each with what to do, and Mark
 * reviewed. Drawn as the month page's status panel is (CLAUDE.md, "Where a record stands"); owners and bookkeepers only.
 */
export function SetupReview({
  flags,
  read,
  documents,
  busy,
  onUpload,
  onReviewed,
}: {
  flags: SetupFlag[]
  read: EmailedReadValue[] | null
  documents: DocumentDto[]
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
      {read && <EmailedRead values={read} documents={documents} />}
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

const AMOUNTS: AwardField[] = ['requestedAmount', 'awardAmount']
const DAYS: AwardField[] = ['proposalSubmittedOn', 'awardedOn', 'periodStart', 'periodEnd']

/** A value as the AI read it, in the screen's way of writing it; a value that is not one is shown as it came. */
function shown(v: EmailedReadValue): string {
  // Not used: exactly as the AI wrote it, so the reviewer sees what was wrong with it.
  if (v.dropped) return String(v.value)
  if (AMOUNTS.includes(v.field) && typeof v.value === 'number') return money(v.value)
  if (DAYS.includes(v.field) && typeof v.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.value))
    return shortDate(v.value)
  return String(v.value)
}

/**
 * What the AI read from the emailed award documents (#156), closed until opened: each value, the document's own words
 * it came from (opening the filed document at that page), and whether the AI was unsure or the value could not be used.
 */
export function EmailedRead({
  values,
  documents,
}: {
  values: EmailedReadValue[]
  documents: DocumentDto[]
}) {
  const unsure = values.filter((v) => v.unsure).length
  const dropped = values.filter((v) => v.dropped).length
  const counts = [
    `${values.length} ${values.length === 1 ? 'value' : 'values'}`,
    unsure && `${unsure} unsure`,
    dropped && `${dropped} not used`,
  ].filter(Boolean)
  return (
    <details className="rl-status-read">
      <summary>What the AI read from the documents ({counts.join(', ')})</summary>
      <table className="aud-table">
        <thead>
          <tr>
            <th>Detail</th>
            <th>Read as</th>
            <th>Where it came from</th>
          </tr>
        </thead>
        <tbody>
          {values.map((v) => {
            // The document filed from that attachment; by its name only for a reading kept before documents were linked.
            const doc = v.documentId
              ? documents.find((d) => d.id === v.documentId)
              : v.fileName
                ? documents.find((d) => d.fileName === v.fileName && !d.period)
                : undefined
            const where = v.fileName && `${v.fileName}${v.page != null ? `, page ${v.page}` : ''}`
            return (
              <tr key={v.field}>
                <td>{AWARD_FIELD_LABELS[v.field]}</td>
                <td>
                  {shown(v)}
                  {v.unsure && (
                    <Chip tone="warn" className="ml-2">
                      Unsure
                    </Chip>
                  )}
                  {v.dropped && (
                    <Chip tone="danger" className="ml-2">
                      Not used
                    </Chip>
                  )}
                </td>
                <td>
                  {where ? (
                    doc ? (
                      <DocumentLink doc={doc} page={v.page ?? undefined}>
                        📄 {where}
                      </DocumentLink>
                    ) : (
                      <span>📄 {where}</span>
                    )
                  ) : (
                    <span className="text-soft">No source given</span>
                  )}
                  {v.quote && <span className="rl-status-read-quote">“{v.quote}”</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </details>
  )
}
