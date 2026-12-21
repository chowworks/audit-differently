import { useId, useState } from 'react'
import { EXPLANATION_MAX, type ExplanationMonth, type LineExplanation } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote } from '@/components/ui'
import { periodLabel, shortDate } from '@/lib/format'

/**
 * Budget line explanations (#115): why each line's spending to date stands where it does against an even pace, for the
 * latest counted month. Written under each bar of the progress chart; confirmed ones print in Section III of that
 * month's funder form.
 */

/** The line above the chart: which month, how many are confirmed, and the AI box when it can help. */
export function ExplanationsHead({
  engagementId,
  explain,
  onChange,
}: {
  engagementId: string
  explain: ExplanationMonth
  onChange: (m: ExplanationMonth) => void
}) {
  const api = useApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const month = periodLabel(explain.period)
  const confirmed = explain.lines.filter((l) => l.confirmedAt).length
  const unwritten = explain.lines.filter((l) => l.text == null).length
  const draft = async () => {
    setBusy(true)
    setError(null)
    try {
      onChange(await api.post<ExplanationMonth>(`/engagements/${engagementId}/explanations/draft`))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="fc-explain-head">
      {error && <ErrorNote message={error} />}
      {explain.editable && explain.aiAvailable && unwritten > 0 && (
        <div className="ad-ai-optin flex flex-wrap items-center gap-3">
          <span className="ad-ai-tag">✨ Optional AI Automation</span>
          <Button kind="navy" size="sm" onClick={draft} disabled={busy}>
            {busy
              ? 'Drafting…'
              : `Draft the ${unwritten} unwritten explanation${unwritten === 1 ? '' : 's'} with AI`}
          </Button>
          <small className="text-soft">
            Sends each line&apos;s name, figures and expense descriptions. Never files,
            people&apos;s names or pay. You confirm every draft before it prints.
          </small>
        </div>
      )}
      {explain.editable ? (
        <p className="fc-explain-note">
          <b>Explanations as of {month}</b>, the latest counted month. {confirmed} of{' '}
          {explain.lines.length} confirmed; confirmed ones print in Section III, Comments, of{' '}
          {month}&apos;s funder form.
        </p>
      ) : confirmed ? (
        <p className="fc-explain-note">
          <b>Explanations as of {month}</b>, as they printed on its form. Once the next month is
          closed, explain it here.
        </p>
      ) : (
        <p className="fc-explain-note">
          <b>{month} was submitted without explanations.</b> Once the next month is closed, explain
          each budget line here before you submit it.
        </p>
      )}
    </div>
  )
}

/** One line's explanation under its bar: written, an AI draft, carried from the month before, or not written yet. */
export function WhyBox({
  engagementId,
  lineName,
  explain,
  line,
  onChange,
}: {
  engagementId: string
  lineName: string
  explain: ExplanationMonth
  line: LineExplanation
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
          { text }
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
  const shown = explain.editable
    ? (line.text ?? line.carried?.text ?? null)
    : line.confirmedAt
      ? line.text
      : null

  return (
    // Clicks here are the box's own: the row around it opens the line's transactions.
    <div className="fc-why" onClick={(e) => e.stopPropagation()}>
      <span className="fc-why-label">Why</span>
      {editing != null ? (
        <>
          <label htmlFor={fieldId} className="sr-only">
            Why {lineName} stands where it does in {month}
          </label>
          <textarea
            id={fieldId}
            className="ad-input fc-why-input"
            rows={3}
            maxLength={EXPLANATION_MAX}
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? `${fieldId}-error` : undefined}
            autoFocus
          />
          {error && (
            <p id={`${fieldId}-error`} className="fc-why-error">
              {error}
            </p>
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
            <span className={line.text == null ? 'fc-why-carried' : 'fc-why-text'}>
              {line.text == null && line.carried && (
                <b>From {periodLabel(line.carried.period)}: </b>
              )}
              {shown}
            </span>
          )}
          {error && <p className="fc-why-error">{error}</p>}
          {explain.editable && (
            <div className="fc-why-actions">
              {line.text != null && line.draftedByAi && (
                <span className="fc-why-draft">Draft · written by AI</span>
              )}
              {line.confirmedAt && (
                <span className="fc-why-done">
                  ✓ Confirmed by {line.confirmedBy}, {shortDate(line.confirmedAt)}
                </span>
              )}
              {(line.draftedByAi || (line.text == null && line.carried)) && shown != null && (
                <Button kind="navy" size="sm" onClick={() => save(shown)} disabled={busy}>
                  {line.text == null ? `Confirm for ${month}` : 'Confirm'}
                </Button>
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
          )}
          {!explain.editable && line.confirmedAt && (
            <span className="fc-why-done">
              ✓ Confirmed by {line.confirmedBy}, {shortDate(line.confirmedAt)}
            </span>
          )}
        </>
      )}
    </div>
  )
}
