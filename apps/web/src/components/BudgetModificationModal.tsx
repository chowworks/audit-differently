import { Fragment, useState } from 'react'
import {
  REPORT_LINE_LABELS,
  REPORT_LINES,
  type AwardBudgetUnplaced,
  type AwardCite,
  type BudgetChange,
  type BudgetModificationDto,
  type BudgetModificationRead,
  type DocumentDto,
  type EngagementDetail,
  type ReportLine,
} from '@ad/types'
import { AwardSource } from '@/components/award-budget'
import { DocumentLink } from '@/components/DocumentLink'
import { HandCard } from '@/components/HandCard'
import { useApi } from '@/hooks/useApi'
import {
  emptyForm,
  fieldsToFix,
  filledBy,
  formFromRead,
  formOf,
  formProblems,
  inputOf,
  movedOnto,
  parseChange,
  READ_DESCRIPTION,
  rowKeysAfterWrite,
  signedMoney,
  withoutRead,
  wizardStart,
  type ModificationForm,
  type ReadFilled,
} from '@/lib/budget-modification'
import { recheckWarning } from '@/lib/budget-recheck'
import { money } from '@/lib/format'
import { Button, Card, ErrorNote, Field, Modal, Notice, inputClass } from '@/components/ui'

const today = () => new Date().toISOString().slice(0, 10)

/** The documents a modification keeps as the funder's proof (#93): either counts. */
const PROOF_KINDS = [
  { kind: 'contract-modification', label: 'A contract modification' },
  { kind: 'budget-approval', label: 'The funder’s budget approval' },
] as const
type ProofKind = (typeof PROOF_KINDS)[number]['kind']

/** The wizard's steps (#193), as the new engagement wizard shows its own down the side. */
const STEPS = [
  { title: 'What you’ll need', blurb: 'The funder’s approval and the date they gave it.' },
  { title: 'Upload the approval', blurb: 'The contract modification or the funder’s approval.' },
  { title: 'Check the changes', blurb: 'What changes on each line. Fix anything, then save.' },
] as const
type Step = 0 | 1 | 2

/** A problem under its box in a table cell, as `Field` shows one under its field. */
const CellError = ({ text }: { text?: string }) =>
  text ? (
    <small className="aud-field-error block" role="alert">
      {text}
    </small>
  ) : null

/**
 * Add or finish a budget modification (GitHub issue #93, B-05): what the funder approved changing in the approved
 * budget, recorded from their approval document. Three steps down the side, as the new engagement wizard (#193): what
 * you'll need, upload the approval, check the changes; a draft opens at its check (its upload while it has no file). Each line shows its approved amount read only, with the change typed
 * beside it; a change raises or lowers a line, and a new line can be added. The approved budget is never overwritten.
 * Save needs the funder's approval attached and changes the current budget at once (there is no internal approval);
 * "Save as draft" keeps it to finish later and counts nowhere (U-04). Cancel drops what was typed since it opened.
 * When the server can read documents, "✨ Read it for me" sends the chosen file and the budget lines' names and amounts
 * to AI, with the person's yes for that one file, and fills in the form with where each value was read; anything it
 * could not place, and what it changes beyond the budget (a new end date or total), is listed and never applied.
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
  const [proofKind, setProofKind] = useState<ProofKind>('contract-modification')
  // What AI read from the file (#93): the file it read (kept for the ✨ sources after the upload), where each value
  // was read, and what it could not place or does not change here.
  const [reading, setReading] = useState(false)
  const [readFile, setReadFile] = useState<File | null>(null)
  const [sources, setSources] = useState<Record<string, AwardCite | null>>({})
  // What the last reading filled in, so reading again takes it back first instead of counting a change twice.
  const [filled, setFilled] = useState<ReadFilled>({})
  /** A value the person changes is theirs: a later reading leaves it alone. */
  const ownNow = (key: string) =>
    setFilled((fl) => {
      if (!(key in fl)) return fl
      const next = { ...fl }
      delete next[key]
      return next
    })
  const [read, setRead] = useState<{
    unplaceable: AwardBudgetUnplaced[]
    otherChanges: BudgetModificationRead['otherChanges']
    found: boolean
    /** The reader's one sentence on what the document changes: the reason when no budget line changes. */
    reason: string | null
  } | null>(null)
  // Problems show once the person has tried to save, then follow what they type.
  const [tried, setTried] = useState<'draft' | 'save' | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<Step>(() => wizardStart(draft))

  const lines = c.budgetLines
  const doc = documentId ? c.documents.find((d) => d.id === documentId) : undefined
  const problems = tried
    ? formProblems(form, lines, { saving: tried === 'save', hasDocument: !!documentId || !!file })
    : {}
  const toFix = fieldsToFix(problems)
  const change = (id: string, text: string) => {
    ownNow(id)
    setForm((f) => ({ ...f, changes: { ...f.changes, [id]: text } }))
  }
  const setRow = (key: string, patch: Partial<ModificationForm['added'][number]>) => {
    ownNow(key)
    setForm((f) => ({ ...f, added: f.added.map((r) => (r.key === key ? { ...r, ...patch } : r)) }))
  }
  const removeRow = (key: string) => {
    ownNow(key)
    setForm((f) => ({ ...f, added: f.added.filter((x) => x.key !== key) }))
  }
  const addRow = () =>
    setForm((f) => ({
      ...f,
      added: [...f.added, { key: crypto.randomUUID(), name: '', reportLine: '', amount: '' }],
    }))

  /** Moves a new line's amount onto an existing line's change (adding to any change typed there), with its source. */
  const moveOnto = (key: string, lineId: string) => {
    const moved = movedOnto(form, filled, key, lineId)
    setForm(moved.form)
    setFilled(moved.filled)
    setSources((s) => ({ ...s, [lineId]: s[lineId] ?? s[key] ?? null }))
  }

  const deltaOf = (text: string | undefined) => {
    const n = parseChange(text ?? '')
    return n === null || Number.isNaN(n) ? 0 : n
  }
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
        f.append('kind', proofKind)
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
      // Show the draft as the server keeps it, so a second try sends the same lines again. Its new lines come back
      // with new keys: what the form tracks per row (where it was read, what reading filled in) follows them.
      const back = formOf(written)
      const keys = rowKeysAfterWrite(form, back)
      const renamed = <T,>(o: Record<string, T>) =>
        Object.fromEntries(Object.entries(o).map(([k, v]) => [keys[k] ?? k, v]))
      setForm(back)
      setSources(renamed)
      setFilled(renamed)
      if (!saving) return onDraftSaved(written)
      onSaved(await api.post<BudgetChange>(`${base}/${written.id}/save`, {}))
    })
  }

  /** Reads the chosen file with AI, with the person's yes for this one file, and fills in the form. */
  const readIt = () => {
    if (!file) return
    setReading(true)
    void run(async () => {
      try {
        const body = new FormData()
        body.append('file', file)
        body.append('ai', 'true')
        const r = await api.upload<BudgetModificationRead>(`${base}/read`, body)
        // Reading again (the same file or another) first takes back what the last reading filled in.
        const start = withoutRead(form, filled)
        const next = formFromRead(start, r, () => crypto.randomUUID())
        setForm(next.form)
        setSources(next.sources)
        setFilled(filledBy(start, next.form, next.sources))
        setReadFile(file)
        setRead({
          unplaceable: r.unplaceable,
          otherChanges: r.otherChanges,
          found: r.changes.length + r.newLines.length > 0,
          reason: r.description,
        })
        // Show what it found straight away (#193).
        setStep(2)
      } finally {
        setReading(false)
      }
    })
  }

  const discard = () =>
    run(async () => {
      await api.del(`${base}/${draftId}`)
      onDiscarded()
    })

  const warning = recheckWarning(c)
  const go = (to: Step) => {
    setError(null)
    setStep(to)
  }
  return (
    <Modal
      title={draft ? 'Finish the budget modification' : 'Add a budget modification'}
      onClose={onClose}
      full
    >
      <ErrorNote message={error} />
      <div className="aud-wizard">
        <Card>
          <ol className="aud-steps aud-steps-compact">
            {STEPS.map((st, i) => {
              const cls = i < step ? 'done' : i === step ? 'current' : 'later'
              return (
                <li key={st.title} className={`aud-step aud-step-${cls}`}>
                  <span className="aud-step-dot" aria-hidden="true">
                    {i < step ? '✓' : i + 1}
                  </span>
                  <div className="aud-step-body">
                    <h3 className="aud-step-title">{st.title}</h3>
                    <p className="aud-step-blurb !mb-0">{st.blurb}</p>
                  </div>
                </li>
              )
            })}
          </ol>
        </Card>

        <Card eyebrow={`Step ${step + 1} of ${STEPS.length}`} title={STEPS[step]!.title}>
          {step === 0 && (
            <HandCard
              title="A change the funder approved"
              icon="✍️"
              lead="Record what the funder approved changing: the approved budget stays as it was."
            >
              <ol className="aud-hand-steps">
                <li>
                  Have the contract modification or the funder&apos;s approval to hand, and the date
                  they approved it.
                </li>
                <li>
                  Upload it.
                  {c.aiAvailable && ' AI can read the changes for you, if you say yes.'}
                </li>
                <li>
                  Check each change beside its line (+ to raise it, − to lower it), or add a line.
                </li>
                <li>
                  Save it, or save it as a draft to finish later. A draft changes nothing yet.
                </li>
              </ol>
            </HandCard>
          )}

          {/* Locked while a save or a reading is under way, so nothing typed meanwhile is lost or saved stale. */}
          <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
            {step === 1 && (
              <>
                <Field
                  label="The funder’s approval"
                  error={tried === 'save' ? problems.document : undefined}
                  hint={
                    doc || documentId
                      ? 'Choose a file to replace it.'
                      : 'PDF, PNG, JPG or DOCX, up to 25 MB. Needed to save; a draft can wait for it.'
                  }
                >
                  {documentId && (
                    <span className="mb-1 block text-sm">
                      Attached:{' '}
                      {doc ? <DocumentLink doc={doc} /> : (draft?.document?.fileName ?? 'a file')}
                    </span>
                  )}
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.docx"
                    className="block w-full text-sm"
                    disabled={busy}
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                  {file && <span className="mt-1 block text-sm">Chosen: {file.name}</span>}
                </Field>

                {file && (
                  <Field label="What is it?" className="mt-4">
                    <select
                      className={inputClass}
                      value={proofKind}
                      disabled={busy}
                      onChange={(e) => setProofKind(e.target.value as ProofKind)}
                    >
                      {PROOF_KINDS.map((k) => (
                        <option key={k.kind} value={k.kind}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                {/* Shown whenever the server can read documents, so the option is seen before a file is chosen. */}
                {c.aiAvailable && (
                  <div className="aud-ai-optin mt-4">
                    <span className="aud-ai-tag">✨ Optional AI Automation</span>
                    <p className="text-sm">
                      <b>
                        Read the changes from{' '}
                        {file ? file.name : 'the contract modification or the funder’s approval'}.
                      </b>{' '}
                      AI reads what it changes in the budget, in a table or in sentences, and fills
                      in the next step: lines raised or lowered, and lines added. You check every
                      one before anything saves.
                    </p>
                    <small className="text-soft">
                      Sends this one file and your budget lines&apos; names, report lines and
                      amounts to our AI service, which keeps nothing after it answers. Nothing else
                      of yours is sent.
                    </small>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <Button kind="navy" size="sm" onClick={readIt} disabled={busy || !file}>
                        ✨ Read it for me
                      </Button>
                      {!file && (
                        <span className="text-xs text-soft">Choose the file above first.</span>
                      )}
                    </div>
                    <small className="mt-2 block text-soft">
                      AI works best on PDF or Word files you get directly from the funder vs scans
                      or photos.
                    </small>
                  </div>
                )}
                {reading && (
                  <p className="mt-3 text-sm font-semibold" role="status">
                    <span className="aud-hourglass" aria-hidden="true">
                      ⏳
                    </span>{' '}
                    ✨ Reading the modification…
                  </p>
                )}
              </>
            )}

            {step === 2 && (
              <>
                {read &&
                  (read.found ? (
                    <Notice tone="info">
                      ✨ Filled in from the document. Check each change against it before you save.
                    </Notice>
                  ) : (
                    <Notice tone="warn">
                      No budget amounts change in this document.
                      {read.reason ? ` ${read.reason}` : ''} Type any change below.
                    </Notice>
                  ))}
                {toFix.length > 0 && (
                  <p className="aud-field-error-sum mt-3" role="status">
                    Fix {toFix.join(', ')} to {tried === 'save' ? 'save' : 'save the draft'}.
                  </p>
                )}
                {problems.document && (
                  <p className="aud-field-error mt-2" role="alert">
                    {problems.document}:{' '}
                    <button
                      type="button"
                      className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-navy underline"
                      onClick={() => go(1)}
                    >
                      go back to upload it
                    </button>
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
                      onChange={(e) => {
                        ownNow(READ_DESCRIPTION)
                        setForm((f) => ({ ...f, description: e.target.value }))
                      }}
                    />
                  </Field>
                </div>

                <h3 className="aud-group-title mt-6">The changes</h3>
                {problems.lines && (
                  <p className="aud-field-error-sum mb-2" role="alert">
                    {problems.lines}
                  </p>
                )}
                <div className="aud-tablewrap">
                  <table className="aud-table">
                    <thead>
                      <tr>
                        <th>Budget line</th>
                        <th>Rolls up to</th>
                        <th className="aud-num">Approved budget</th>
                        <th className="aud-num">Change (+ or −)</th>
                        <th className="aud-num">After this change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <Fragment key={l.id}>
                          <tr className={readFile && sources[l.id] ? 'aud-mod-has-src' : undefined}>
                            <td className="font-semibold">{l.name}</td>
                            <td className="text-sm">{REPORT_LINE_LABELS[l.reportLine]}</td>
                            <td className="aud-num">{money(l.current)}</td>
                            <td className="aud-num">
                              <input
                                className={`${inputClass} aud-mod-input`}
                                inputMode="decimal"
                                aria-label={`Change to ${l.name}`}
                                placeholder="+0.00"
                                value={form.changes[l.id] ?? ''}
                                onChange={(e) => change(l.id, e.target.value)}
                              />
                              <CellError text={problems[`change:${l.id}`]} />
                            </td>
                            <td className="aud-num">
                              {money(l.current + deltaOf(form.changes[l.id]))}
                            </td>
                          </tr>
                          {readFile && <SourceRow cite={sources[l.id]} file={readFile} />}
                        </Fragment>
                      ))}
                      {form.added.map((r) => (
                        <Fragment key={r.key}>
                          <tr
                            className={readFile && sources[r.key] ? 'aud-mod-has-src' : undefined}
                          >
                            <td>
                              <input
                                className={inputClass}
                                aria-label="New line's name"
                                placeholder="New line's name"
                                value={r.name}
                                onChange={(e) => setRow(r.key, { name: e.target.value })}
                              />
                              <CellError text={problems[`name:${r.key}`]} />
                              {/* Lines already on its report line: the person may move the amount onto one (never merged by
                              itself, since several lines can share a report line). */}
                              {r.reportLine &&
                                lines
                                  .filter((l) => l.reportLine === r.reportLine)
                                  .map((l) => (
                                    <button
                                      key={l.id}
                                      type="button"
                                      className="mt-1 block text-left text-sm font-semibold text-navy hover:underline"
                                      onClick={() => moveOnto(r.key, l.id)}
                                    >
                                      Add to {l.name} instead
                                    </button>
                                  ))}
                              <Button
                                kind="ghost"
                                size="sm"
                                className="mt-1 text-danger"
                                onClick={() => removeRow(r.key)}
                              >
                                Remove
                              </Button>
                            </td>
                            <td>
                              <select
                                className={inputClass}
                                aria-label="Monthly report line"
                                value={r.reportLine}
                                onChange={(e) =>
                                  setRow(r.key, { reportLine: e.target.value as ReportLine })
                                }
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
                            <td className="aud-num text-soft">New</td>
                            <td className="aud-num">
                              <input
                                className={`${inputClass} aud-mod-input`}
                                inputMode="decimal"
                                aria-label="New line's amount"
                                placeholder="0.00"
                                value={r.amount}
                                onChange={(e) => setRow(r.key, { amount: e.target.value })}
                              />
                              <CellError text={problems[`amount:${r.key}`]} />
                            </td>
                            <td className="aud-num">{money(deltaOf(r.amount))}</td>
                          </tr>
                          {readFile && <SourceRow cite={sources[r.key]} file={readFile} />}
                        </Fragment>
                      ))}
                      <tr>
                        <td className="font-bold">Total</td>
                        <td></td>
                        <td className="aud-num font-bold">{money(current)}</td>
                        <td className="aud-num font-bold aud-mod">
                          {changed ? signedMoney(changed) : '–'}
                        </td>
                        <td className="aud-num font-bold">{money(current + changed)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <Button size="sm" className="mt-3" onClick={addRow} disabled={busy}>
                  + Add a line
                </Button>
              </>
            )}
          </fieldset>

          {step === 2 && read && read.unplaceable.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-semibold">Changes we couldn’t place, not dropped:</p>
              <ul className="mt-1 grid gap-1 pl-1 text-sm text-soft">
                {read.unplaceable.map((u, i) => (
                  <li key={i}>
                    {u.text}
                    {u.amount != null ? ` — ${signedMoney(u.amount)}` : ''}
                    {readFile && <AwardSource cite={u.cite} files={[readFile]} />}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-soft">
                Type any of these beside its line, or add a line.
              </p>
            </div>
          )}
          {step === 2 && read && read.otherChanges.length > 0 && (
            <details className="ss-help mt-4">
              <summary>
                Also in this modification, not changed here ({read.otherChanges.length})
              </summary>
              <ul className="mt-2 grid gap-1 pl-1 text-sm text-soft">
                {read.otherChanges.map((o, i) => (
                  <li key={i}>
                    {o.text}
                    {readFile && <AwardSource cite={o.cite} files={[readFile]} />}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-soft">
                Update any that apply on the engagement&apos;s details.
              </p>
            </details>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
            {step === 2 &&
              draftId &&
              (discarding ? (
                <span className="mr-auto flex items-center gap-3 text-sm">
                  Discard this draft for good?
                  <Button
                    kind="ghost"
                    size="sm"
                    className="text-danger"
                    onClick={() => void discard()}
                  >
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
            {step === 2 && warning && (
              <span className="max-w-[320px] text-right text-xs text-soft">{warning}</span>
            )}
            {step > 0 && (
              <Button onClick={() => go(step === 2 ? 1 : 0)} disabled={busy}>
                Back
              </Button>
            )}
            <Button kind="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            {step < 2 ? (
              <Button kind="navy" onClick={() => go(step === 0 ? 1 : 2)} disabled={busy}>
                {step === 0 ? 'Next: upload the approval →' : 'Next: check the changes →'}
              </Button>
            ) : (
              <>
                <Button onClick={() => persist(false)} disabled={busy}>
                  Save as draft
                </Button>
                <Button kind="navy" onClick={() => persist(true)} disabled={busy}>
                  Save the modification
                </Button>
              </>
            )}
          </div>
        </Card>
      </div>
    </Modal>
  )
}

/**
 * Where the document says a change, on its own row under the change it fills in (an amount on a line, or a new line),
 * across the whole table so the quote reads in full beside what it changed.
 */
function SourceRow({ cite, file }: { cite?: AwardCite | null; file: File }) {
  if (!cite) return null
  return (
    <tr className="aud-mod-src">
      <td colSpan={5}>
        <AwardSource cite={cite} files={[file]} />
      </td>
    </tr>
  )
}
