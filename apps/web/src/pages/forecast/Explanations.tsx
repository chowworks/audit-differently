import { useId, useState } from 'react'
import { EXPLANATION_MAX, type ExplanationMonth, type LineExplanation } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote } from '@/components/ui'
import { periodLabel, shortDate } from '@/lib/format'

/**
 * Budget line explanations (#115): why each line's spending to date stands where it does against the plan, for one
 * closed month (the oldest not sent yet, or the one the month page's Explain button opened). Written under each bar of the progress chart; confirmed ones print in Section III of that
 * month's funder form. The app drafts each one from the line's transactions (no AI); a person confirms or edits it.
 */

/** The line above the chart: which month, and how many are confirmed. */
export function ExplanationsHead({ explain }: { explain: ExplanationMonth }) {
  const month = periodLabel(explain.period)
  const confirmed = explain.lines.filter((l) => l.confirmedAt).length
  if (explain.editable)
    return (
      <p className="fc-explain-note">
        <b>Explanations as of {month}</b>, closed and not sent yet. {confirmed} of{' '}
        {explain.lines.length} confirmed. Confirmed ones print in Section III, Comments, of {month}
        &apos;s funder form.
      </p>
    )
  return confirmed ? (
    <p className="fc-explain-note">
      <b>Explanations as of {month}</b>, as they printed on its form. Once the next month is closed,
      explain it here.
    </p>
  ) : (
    <p className="fc-explain-note">
      <b>{month} was submitted without explanations.</b> Once the next month is closed, explain each
      budget line here before you submit it.
    </p>
  )
}

/** One line's explanation under its bar: confirmed, or the app's draft to confirm or edit. */
export function WhyBox({
  engagementId,
  lineName,
  explain,
  line,
  draft,
  onChange,
}: {
  engagementId: string
  lineName: string
  explain: ExplanationMonth
  line: LineExplanation
  /** The app's draft from the line's transactions (`draftExplanation`); null when there is nothing to say. */
  draft: string | null
  onChange: (m: ExplanationMonth) => void
}) {
  const api = useApi()
  const fieldId = useId()
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (text: string) => {
    if (!text.trim()) {
      setError('Write the explanation first.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      onChange(
        await api.put<ExplanationMonth>(
          `/engagements/${engagementId}/explanations/${line.budgetLineId}`,
          // The month on screen: a later month closing meanwhile never takes this one's explanation.
          { reportId: explain.reportId, text }
        )
      )
      setEditing(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const month = periodLabel(explain.period)
  // A submitted month shows what printed: confirmed text only.
  const shown = line.text ?? (explain.editable ? draft : null)

  return (
    // Clicks here are the box's own: the row around it opens the line's transactions.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className="fc-why" onClick={(e) => e.stopPropagation()}>
      <span className="fc-why-label">Why</span>
      {editing != null ? (
        <>
          <label htmlFor={fieldId} className="sr-only">
            Why {lineName} stands where it does in {month}
          </label>
          <textarea
            id={fieldId}
            className="aud-input fc-why-input"
            rows={4}
            maxLength={EXPLANATION_MAX}
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? `${fieldId}-error` : undefined}
            autoFocus
          />
          {error && (
            <small id={`${fieldId}-error`} className="aud-field-error" role="alert">
              {error}
            </small>
          )}
          <div className="fc-why-actions">
            <Button kind="navy" size="sm" onClick={() => save(editing)} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
            <Button kind="ghost" size="sm" onClick={() => setEditing(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          {shown == null ? (
            <span className="text-soft">
              {explain.editable ? 'Not written yet.' : 'Not explained.'}
            </span>
          ) : (
            <span className={line.text == null ? 'fc-why-carried' : 'fc-why-text'}>{shown}</span>
          )}
          {error && <ErrorNote message={error} />}
          {line.confirmedAt ? (
            <div className="fc-why-actions">
              <span className="fc-why-done">
                ✓ Confirmed by {line.confirmedBy}, {shortDate(line.confirmedAt)}
              </span>
              {explain.editable && (
                <button type="button" className="fc-why-edit" onClick={() => setEditing(shown)}>
                  Edit<span className="sr-only"> the explanation of {lineName}</span>
                </button>
              )}
            </div>
          ) : (
            explain.editable && (
              <div className="fc-why-actions">
                {shown != null && (
                  <>
                    <span className="fc-why-draft">
                      {line.text != null
                        ? 'Confirm it again: the month was reopened'
                        : 'Drafted from the transactions'}
                    </span>
                    <Button kind="navy" size="sm" onClick={() => save(shown)} disabled={busy}>
                      {busy ? 'Saving…' : 'Confirm'}
                    </Button>
                  </>
                )}
                {shown == null ? (
                  <Button kind="secondary" size="sm" onClick={() => setEditing('')}>
                    + Write an explanation
                  </Button>
                ) : (
                  <button type="button" className="fc-why-edit" onClick={() => setEditing(shown)}>
                    Edit<span className="sr-only"> the explanation of {lineName}</span>
                  </button>
                )}
              </div>
            )
          )}
        </>
      )}
    </div>
  )
}
