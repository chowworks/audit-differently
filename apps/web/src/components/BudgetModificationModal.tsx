import { useState } from 'react'
import {
  REPORT_LINE_LABELS,
  REPORT_LINES,
  type BudgetChange,
  type BudgetModificationDto,
  type DocumentDto,
  type EngagementDetail,
  type ReportLine,
} from '@ad/types'
import { DocumentLink } from '@/components/DocumentLink'
import { HandCard } from '@/components/HandCard'
import { useApi } from '@/hooks/useApi'
import {
  emptyForm,
  fieldsToFix,
  formOf,
  formProblems,
  inputOf,
  parseChange,
  signedMoney,
  type ModificationForm,
} from '@/lib/budget-modification'
import { recheckWarning } from '@/lib/budget-recheck'
import { money } from '@/lib/format'
import { Button, ErrorNote, Field, Modal, inputClass } from '@/components/ui'

const today = () => new Date().toISOString().slice(0, 10)

/** A problem under its box in a table cell, as `Field` shows one under its field. */
const CellError = ({ text }: { text?: string }) =>
  text ? (
    <small className="ad-field-error block" role="alert">
      {text}
    </small>
  ) : null

/**
 * Add or finish a budget modification (GitHub issue #93, B-05): what the funder approved changing in the approved
 * budget, recorded from their approval document. Each line shows its approved amount read only, with the change typed
 * beside it; a change raises or lowers a line, and a new line can be added. The approved budget is never overwritten.
 * Save needs the funder's approval attached and changes the current budget at once (there is no internal approval);
 * "Save as draft" keeps it to finish later and counts nowhere (U-04). Cancel drops what was typed since it opened.
 */
export function BudgetModificationModal({
  engagement: c,
  draft,
  onClose,
  onDocument,
  onDraftSaved,
  onDiscarded,
  onSaved,
}: {
  engagement: EngagementDetail
  /** The draft to finish, or null for a new modification. */
  draft: BudgetModificationDto | null
  onClose: () => void
  /** A funder's approval just uploaded: the engagement's records gain it. */
  onDocument: (doc: DocumentDto) => void
  onDraftSaved: (draft: BudgetModificationDto) => void
  onDiscarded: () => void
  /** The engagement with its new current budget, and the months the save put back to draft. */
  onSaved: (saved: BudgetChange) => void
}) {
  const api = useApi()
  const base = `/engagements/${c.id}/budget-modifications`
  const [form, setForm] = useState<ModificationForm>(() =>
    draft ? formOf(draft) : emptyForm(today())
  )
  // The draft on the server: set once a first Save as draft (or a Save that failed after it) wrote one.
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null)
  const [documentId, setDocumentId] = useState<string | null>(draft?.document?.id ?? null)
  const [file, setFile] = useState<File | null>(null)
  // Problems show once the person has tried to save, then follow what they type.
  const [tried, setTried] = useState<'draft' | 'save' | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const lines = c.budgetLines
  const doc = documentId ? c.documents.find((d) => d.id === documentId) : undefined
  const problems = tried
    ? formProblems(form, lines, { saving: tried === 'save', hasDocument: !!documentId || !!file })
    : {}
  const toFix = fieldsToFix(problems)
  const change = (id: string, text: string) =>
    setForm((f) => ({ ...f, changes: { ...f.changes, [id]: text } }))
  const setRow = (key: string, patch: Partial<ModificationForm['added'][number]>) =>
    setForm((f) => ({ ...f, added: f.added.map((r) => (r.key === key ? { ...r, ...patch } : r)) }))
  const addRow = () =>
    setForm((f) => ({
      ...f,
      added: [...f.added, { key: crypto.randomUUID(), name: '', reportLine: '', amount: '' }],
    }))

  const deltaOf = (text: string | undefined) => {
    const n = parseChange(text ?? '')
    return n === null || Number.isNaN(n) ? 0 : n
  }
  const approved = lines.reduce((t, l) => t + l.amount, 0)
  const current = lines.reduce((t, l) => t + l.current, 0)
  const changed =
    lines.reduce((t, l) => t + deltaOf(form.changes[l.id]), 0) +
    form.added.reduce((t, r) => t + deltaOf(r.amount), 0)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  /** Writes the draft (uploading the approval first if one was chosen), then saves it when `saving`. */
  const persist = (saving: boolean) => {
    setTried(saving ? 'save' : 'draft')
    const p = formProblems(form, lines, {
      saving,
      hasDocument: !!documentId || !!file,
    })
    if (Object.keys(p).length) return
    void run(async () => {
      let docId = documentId
      if (file) {
        const f = new FormData()
        f.append('file', file)
        f.append('workspaceId', c.workspaceId)
        f.append('engagementId', c.id)
        f.append('kind', 'budget-approval')
        const uploaded = await api.upload<DocumentDto>('/documents', f)
        onDocument(uploaded)
        docId = uploaded.id
        setDocumentId(docId)
        setFile(null)
      }
      const input = inputOf(form, docId)
      const written = draftId
        ? await api.put<BudgetModificationDto>(`${base}/${draftId}`, input)
        : await api.post<BudgetModificationDto>(base, input)
      setDraftId(written.id)
      // Show the draft as the server keeps it, so a second try sends the same lines again.
      setForm(formOf(written))
      if (!saving) return onDraftSaved(written)
      onSaved(await api.post<BudgetChange>(`${base}/${written.id}/save`, {}))
    })
  }

  const discard = () =>
    run(async () => {
      await api.del(`${base}/${draftId}`)
      onDiscarded()
    })

  const warning = recheckWarning(c)
  return (
    <Modal
      title={draft ? 'Finish the budget modification' : 'Add a budget modification'}
      onClose={onClose}
      full
    >
      <ErrorNote message={error} />
      <HandCard
        title="A change the funder approved"
        icon="✍️"
        lead="Record what the funder approved changing: the approved budget stays as it was."
      >
        <ol className="ad-hand-steps">
          <li>Attach the funder&apos;s approval, with the date they approved it.</li>
          <li>Type each change beside its line (+ to raise it, − to lower it), or add a line.</li>
          <li>Save it, or save it as a draft to finish later. A draft changes nothing yet.</li>
        </ol>
      </HandCard>

      {toFix.length > 0 && (
        <p className="ad-field-error-sum mt-4" role="status">
          Fix {toFix.join(', ')} to {tried === 'save' ? 'save' : 'save the draft'}.
        </p>
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-[200px_1fr]">
        <Field label="Approved on" required error={problems.effectiveDate}>
          <input
            type="date"
            className={inputClass}
            value={form.effectiveDate}
            onChange={(e) => setForm((f) => ({ ...f, effectiveDate: e.target.value }))}
          />
        </Field>
        <Field label="What the funder approved" required error={problems.description}>
          <input
            className={inputClass}
            value={form.description}
            maxLength={2000}
            placeholder="Moves $1,500 from Rent to Supplies for the spring cohort"
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
        </Field>
      </div>

      <Field
        label="The funder’s approval"
        required
        className="mt-4"
        error={problems.document}
        hint={
          doc || documentId
            ? 'Choose a file to replace it.'
            : 'PDF, PNG, JPG or DOCX, up to 25 MB. Needed to save; a draft can wait for it.'
        }
      >
        {documentId && (
          <span className="mb-1 block text-sm">
            Attached: {doc ? <DocumentLink doc={doc} /> : (draft?.document?.fileName ?? 'a file')}
          </span>
        )}
        <input
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.docx"
          className="block w-full text-sm"
          disabled={busy}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </Field>

      <h3 className="ad-group-title mt-6">The changes</h3>
      {problems.lines && (
        <p className="ad-field-error-sum mb-2" role="alert">
          {problems.lines}
        </p>
      )}
      <div className="ad-tablewrap">
        <table className="ad-table">
          <thead>
            <tr>
              <th>Budget line</th>
              <th>Rolls up to</th>
              <th className="ad-num">Approved</th>
              <th className="ad-num">Current</th>
              <th className="ad-num">Change (+ or −)</th>
              <th className="ad-num">After this change</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="font-semibold">{l.name}</td>
                <td className="text-sm">{REPORT_LINE_LABELS[l.reportLine]}</td>
                <td className="ad-num">{money(l.amount)}</td>
                <td className="ad-num">{money(l.current)}</td>
                <td className="ad-num">
                  <input
                    className={`${inputClass} ad-mod-input`}
                    inputMode="decimal"
                    aria-label={`Change to ${l.name}`}
                    placeholder="+0.00"
                    value={form.changes[l.id] ?? ''}
                    onChange={(e) => change(l.id, e.target.value)}
                  />
                  <CellError text={problems[`change:${l.id}`]} />
                </td>
                <td className="ad-num">{money(l.current + deltaOf(form.changes[l.id]))}</td>
              </tr>
            ))}
            {form.added.map((r) => (
              <tr key={r.key}>
                <td>
                  <input
                    className={inputClass}
                    aria-label="New line's name"
                    placeholder="New line's name"
                    value={r.name}
                    onChange={(e) => setRow(r.key, { name: e.target.value })}
                  />
                  <CellError text={problems[`name:${r.key}`]} />
                  <Button
                    kind="ghost"
                    size="sm"
                    className="mt-1 text-danger"
                    onClick={() =>
                      setForm((f) => ({ ...f, added: f.added.filter((x) => x.key !== r.key) }))
                    }
                  >
                    Remove
                  </Button>
                </td>
                <td>
                  <select
                    className={inputClass}
                    aria-label="Monthly report line"
                    value={r.reportLine}
                    onChange={(e) => setRow(r.key, { reportLine: e.target.value as ReportLine })}
                  >
                    <option value="">Choose…</option>
                    {REPORT_LINES.map((k) => (
                      <option key={k} value={k}>
                        {REPORT_LINE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <CellError text={problems[`reportLine:${r.key}`]} />
                </td>
                <td className="ad-num text-soft">New</td>
                <td className="ad-num">{money(0)}</td>
                <td className="ad-num">
                  <input
                    className={`${inputClass} ad-mod-input`}
                    inputMode="decimal"
                    aria-label="New line's amount"
                    placeholder="0.00"
                    value={r.amount}
                    onChange={(e) => setRow(r.key, { amount: e.target.value })}
                  />
                  <CellError text={problems[`amount:${r.key}`]} />
                </td>
                <td className="ad-num">{money(deltaOf(r.amount))}</td>
              </tr>
            ))}
            <tr>
              <td className="font-bold">Total</td>
              <td></td>
              <td className="ad-num font-bold">{money(approved)}</td>
              <td className="ad-num font-bold">{money(current)}</td>
              <td className="ad-num font-bold ad-mod">{changed ? signedMoney(changed) : '–'}</td>
              <td className="ad-num font-bold">{money(current + changed)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <Button size="sm" className="mt-3" onClick={addRow} disabled={busy}>
        + Add a line
      </Button>

      <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
        {draftId &&
          (discarding ? (
            <span className="mr-auto flex items-center gap-3 text-sm">
              Discard this draft for good?
              <Button kind="ghost" size="sm" className="text-danger" onClick={() => void discard()}>
                Yes, discard it
              </Button>
              <Button kind="ghost" size="sm" onClick={() => setDiscarding(false)}>
                Keep it
              </Button>
            </span>
          ) : (
            <Button
              kind="ghost"
              size="sm"
              className="mr-auto text-danger"
              onClick={() => setDiscarding(true)}
              disabled={busy}
            >
              Discard this draft
            </Button>
          ))}
        {warning && <span className="max-w-[320px] text-right text-xs text-soft">{warning}</span>}
        <Button kind="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => persist(false)} disabled={busy}>
          Save as draft
        </Button>
        <Button kind="navy" onClick={() => persist(true)} disabled={busy}>
          Save the modification
        </Button>
      </div>
    </Modal>
  )
}
