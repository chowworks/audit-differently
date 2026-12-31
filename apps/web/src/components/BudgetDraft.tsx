/*
 * Budget draft from a document (issue #113, surface 2 — A-05). Opened from Manage Budget's
 * "✨ Draft from document" button: upload the award/proposal/contract, the reader drafts the budget lines by
 * monthly report line, with the draft total beside the award amount and the lines it could not place listed.
 * The person reviews and edits before Save, which replaces the budget through the same path as an uploaded file.
 */
import { useState } from 'react'
import type {
  AwardBudgetDraft,
  AwardBudgetLine,
  AwardBudgetUnplaced,
  BudgetUploadChange,
  EngagementDetail,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote, Field, Modal, Notice } from '@/components/ui'
import { BudgetDraftReview } from '@/components/award-budget'
import { recheckWarning } from '@/lib/budget-recheck'

export function BudgetDraft({
  engagement,
  onClose,
  onSaved,
}: {
  engagement: EngagementDetail
  onClose: () => void
  onSaved: (change: BudgetUploadChange) => void
}) {
  const api = useApi()
  const hasBudget = engagement.budgetLines.length > 0
  const [step, setStep] = useState<'upload' | 'reading' | 'review'>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [lines, setLines] = useState<AwardBudgetLine[]>([])
  const [unplaceable, setUnplaceable] = useState<AwardBudgetUnplaced[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const read = async () => {
    if (!file) return
    setStep('reading')
    setError(null)
    try {
      const body = new FormData()
      body.append('file', file)
      body.append('ai', 'true')
      const draft = await api.upload<AwardBudgetDraft>(
        `/engagements/${engagement.id}/budget-lines/draft`,
        body
      )
      setLines(draft.lines)
      setUnplaceable(draft.unplaceable)
      setStep('review')
    } catch (e) {
      setError((e as Error).message)
      setStep('upload')
    }
  }

  const named = lines.map((l) => l.name.trim().toLowerCase()).filter(Boolean)
  const problems =
    lines.length === 0 || lines.some((l) => !l.name.trim()) || new Set(named).size < named.length

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const change = await api.post<BudgetUploadChange>(
        `/engagements/${engagement.id}/budget-lines/draft-save`,
        {
          rows: lines.map((l) => ({
            name: l.name.trim(),
            reportLine: l.reportLine,
            amount: l.amount,
            narrative: l.narrative,
          })),
        }
      )
      onSaved(change)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="Draft the budget from a document" onClose={onClose} wide>
      <ErrorNote message={error} />
      {step === 'upload' && (
        <div className="grid gap-4">
          <div className="aud-ai-optin">
            <span className="aud-ai-tag">✨ Optional AI Automation</span>
            <p className="text-sm">
              <b>Draft the budget from the award, proposal or contract.</b> AI reads the budget in
              the document and drafts your budget lines by report line. You check every line before
              anything saves.
            </p>
            <small className="text-soft">
              Sends only the one file you upload to our AI service, which keeps nothing after it
              answers. Nothing else of yours is sent.
            </small>
          </div>
          <Field
            label="Budget document"
            hint="The award, proposal or contract. Reading works best on PDF or Word files you get directly from the funder vs scans or photos."
          >
            <input
              type="file"
              accept=".pdf,.docx,.png,.jpg,.jpeg"
              className="block w-full text-sm"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          <div className="flex justify-end gap-3">
            <Button kind="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button kind="navy" onClick={read} disabled={!file}>
              Draft the budget
            </Button>
          </div>
        </div>
      )}

      {step === 'reading' && (
        <p className="text-sm font-semibold" role="status">
          <span className="aud-hourglass" aria-hidden="true">
            ⏳
          </span>{' '}
          ✨ Reading the budget in the document…
        </p>
      )}

      {step === 'review' && (
        <div className="grid gap-4">
          <Notice tone="info">
            ✨ Drafted from the budget in the document. Edit any line — nothing is saved until you
            press Save.
          </Notice>
          {hasBudget && (
            <Notice tone="warn">
              This engagement already has a budget. Saving replaces it; the old one stays in Budget
              history.
            </Notice>
          )}
          <BudgetDraftReview
            lines={lines}
            onLines={setLines}
            unplaceable={unplaceable}
            award={engagement.awardAmount ?? null}
            files={file ? [file] : []}
          />
          <div className="flex flex-wrap items-center justify-end gap-3">
            {/* Saving re-checks every month, as a budget upload does: say which go back to draft first. */}
            {recheckWarning(engagement) && (
              <span className="max-w-[320px] text-right text-xs text-soft">
                {recheckWarning(engagement)}
              </span>
            )}
            <Button kind="ghost" onClick={() => setStep('upload')} disabled={busy}>
              Back
            </Button>
            <Button kind="navy" onClick={save} disabled={busy || problems}>
              Save budget
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
