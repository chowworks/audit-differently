import { useState } from 'react'
import {
  DOCUMENT_KIND_LABELS,
  type DocumentDto,
  type DocumentKind,
  type EngagementDetail,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { kindLabel } from '@/components/AttachModal'
// #113 prefill — same award read & prefill as the New Engagement award step.
import { AwardPrefillReading, AwardPrefillReview } from '@/components/AwardPrefill'

/**
 * What a RecordModal action changed: the engagement as a reason's save answered it, or the uploaded file (which, the
 * same call, ends any reason the kind was missing).
 */
export type RecordChange = { engagement: EngagementDetail } | { added: DocumentDto }

/**
 * One record of an engagement (the proposal, the award letter, the narrative, the contract): upload the
 * file, or say that no such document exists and why. A reason is required; it becomes the record.
 */
export function RecordModal({
  title,
  kind,
  workspaceId,
  engagementId,
  waivers,
  onClose,
  onDone,
}: {
  title: string
  kind: DocumentKind
  workspaceId: string
  engagementId: string
  waivers: Partial<Record<DocumentKind, string>>
  onClose: () => void
  onDone: (change: RecordChange) => void
}) {
  const api = useApi()
  const existing = waivers[kind] ?? ''
  const [mode, setMode] = useState<'upload' | 'none'>(existing ? 'none' : 'upload')
  const [file, setFile] = useState<File | null>(null)
  const [reason, setReason] = useState(existing)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // #113 prefill
  const isAward = kind === 'award-letter'
  const [aiOn, setAiOn] = useState(false)
  const [awardRead, setAwardRead] = useState<'off' | 'reading' | 'review'>('off')
  const autoRead = () => {
    setAwardRead('reading')
    setTimeout(() => setAwardRead('review'), 900)
  }

  const run = async (fn: () => Promise<RecordChange | null>) => {
    setBusy(true)
    setError(null)
    try {
      const change = await fn()
      if (change) onDone(change)
      else setBusy(false)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const upload = () =>
    run(async () => {
      if (!file) return null
      const form = new FormData()
      form.append('file', file)
      form.append('workspaceId', workspaceId)
      form.append('engagementId', engagementId)
      form.append('kind', kind)
      // A file on hand means the record exists after all: the reason goes in the same call.
      if (existing) form.append('clearsWaiver', 'true')
      return { added: await api.upload<DocumentDto>('/documents', form) }
    })
  const saveReason = () =>
    run(async () => {
      const engagement = await api.patch<EngagementDetail>(`/engagements/${engagementId}`, {
        waivers: { ...waivers, [kind]: reason.trim() },
      })
      return { engagement }
    })
  const clearReason = () =>
    run(async () => {
      const engagement = await api.patch<EngagementDetail>(`/engagements/${engagementId}`, {
        waivers: { ...waivers, [kind]: '' },
      })
      return { engagement }
    })

  return (
    <Modal title={title} onClose={onClose}>
      <ErrorNote message={error} />
      <div className="ad-kinds mb-4">
        <label className="ad-kind">
          <input
            type="radio"
            name="mode"
            checked={mode === 'upload'}
            onChange={() => setMode('upload')}
          />
          <b>I have the file</b>
          <span>Upload the {DOCUMENT_KIND_LABELS[kind]} as it was sent or received.</span>
        </label>
        <label className="ad-kind">
          <input
            type="radio"
            name="mode"
            checked={mode === 'none'}
            onChange={() => setMode('none')}
          />
          <b>No such document</b>
          <span>This funder skipped it. Say why; the reason is what the auditor gets.</span>
        </label>
      </div>
      {mode === 'upload' ? (
        <div className="grid gap-4">
          <p className="text-sm">
            <span className="font-bold">Document type:</span> {kindLabel(kind)}
          </p>
          {/* #113 prefill — read the award letter with AI and fill the award in. */}
          {isAward && awardRead === 'reading' ? (
            <AwardPrefillReading />
          ) : isAward && awardRead === 'review' ? (
            <AwardPrefillReview onUse={onClose} onBack={() => setAwardRead('off')} />
          ) : (
            <>
              {isAward && (
                <div className="ad-ai-optin">
                  <span className="ad-ai-tag">✨ Optional AI Automation</span>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={aiOn}
                      onChange={(e) => {
                        const next = e.target.checked
                        setAiOn(next)
                        if (next && file && awardRead === 'off') autoRead()
                      }}
                    />
                    <span>
                      <b>Read the award letter with AI and fill in the award.</b> You check every
                      value before anything saves.
                    </span>
                  </label>
                  <small className="text-soft">
                    Sends only this file to our AI service, which keeps nothing after it answers.
                    Nothing else of yours is sent.
                  </small>
                </div>
              )}
              <Field label="File" hint="PDF, PNG, JPG, XLSX or DOCX, up to 25 MB" required>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.xlsx,.docx"
                  className="block w-full text-sm"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null
                    setFile(f)
                    if (f && isAward && aiOn && awardRead === 'off') autoRead()
                  }}
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={onClose}>
                  Cancel
                </Button>
                <Button kind="primary" onClick={upload} disabled={!file || busy}>
                  Upload
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          <Field
            label="Why there is no such document"
            required
            hint="One line is enough, e.g. the funder sent the contract with no letter"
          >
            <textarea
              className={inputClass}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            {existing && (
              <Button type="button" kind="danger" onClick={clearReason} disabled={busy}>
                Remove this reason
              </Button>
            )}
            <Button type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button kind="primary" onClick={saveReason} disabled={busy || !reason.trim()}>
              Save reason
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
