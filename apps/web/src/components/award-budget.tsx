/*
 * Shared pieces of the award-prefill review (#113), used by both surfaces so they stay alike:
 *  - AwardSource: shows where a prefilled value was read, and opens that uploaded file at the page.
 *  - BudgetDraftReview: the editable budget drafted from the documents (A-05), with the draft total beside the
 *    award amount and the lines the reader could not place listed, never dropped.
 * The uploaded documents are not stored during review, so the viewer is fed the file the browser still holds.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  REPORT_LINES,
  REPORT_LINE_LABELS,
  type AwardBudgetLine,
  type AwardBudgetUnplaced,
  type AwardCite,
  type ReportLine,
} from '@ad/types'
import { Chip, Modal, MoneyInput, inputClass } from '@/components/ui'
import { StatementViewer } from '@/components/StatementViewer'
import { DocxViewer, ImageViewer } from '@/components/FileViewers'
import { money } from '@/lib/format'

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
const isDocx = (file: File) =>
  file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
  /\.docx$/i.test(file.name)
const isImage = (file: File) =>
  /^image\/(png|jpeg)$/.test(file.type) || /\.(png|jpe?g)$/i.test(file.name)

/**
 * Where a prefilled value was read: the file, the page and the exact words. Clicking opens the document in the app's
 * viewer, fed the file the browser still holds (nothing is stored yet): a PDF at that page (its first when the reader
 * gave none), a Word file or a picture as itself. Renders nothing when there is no source.
 */
export function AwardSource({
  cite,
  files,
  unsure = false,
}: {
  cite?: AwardCite | null
  files: File[]
  /** The reader filled this but is not confident: show a double-check note (#113). */
  unsure?: boolean
}) {
  const [viewing, setViewing] = useState(false)
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null)
  const file = cite ? files[cite.doc] : undefined
  if (!cite && !unsure) return null
  const canOpen = !!cite && !!file && (isPdf(file) || isDocx(file) || isImage(file))
  const open = async () => {
    if (!cite || !file || !canOpen) return
    if (isPdf(file) && !bytes) setBytes(await file.arrayBuffer())
    setViewing(true)
  }
  const label = cite && file && (
    <span>
      📄 From {file.name}
      {cite.page != null ? `, page ${cite.page}` : ''}
      {cite.quote ? (
        <>
          : <span className="italic">“{cite.quote}”</span>
        </>
      ) : null}
    </span>
  )
  return (
    <div className="mt-1">
      {label &&
        (canOpen ? (
          <button type="button" className="aud-source" onClick={open}>
            <span className="aud-spark" aria-hidden="true">
              ✨
            </span>
            {label}
          </button>
        ) : (
          <span className="aud-source">
            <span className="aud-spark" aria-hidden="true">
              ✨
            </span>
            {label}
          </span>
        ))}
      {unsure && (
        <p className="mt-0.5 text-xs font-semibold text-amber-700">
          ⚠️ We’re not sure about this one — double-check it.
        </p>
      )}
      {viewing &&
        cite &&
        file &&
        createPortal(
          <Modal title={`Source: ${file.name}`} onClose={() => setViewing(false)} wide>
            {isDocx(file) ? (
              <DocxViewer file={file} downloadName={file.name} />
            ) : isImage(file) ? (
              <ImageViewer file={file} type={file.type || 'image/png'} downloadName={file.name} />
            ) : (
              bytes && (
                <StatementViewer
                  doc={{ id: 'prefill', sensitivity: 'financial' }}
                  bytes={bytes}
                  page={cite.page ?? 1}
                />
              )
            )}
          </Modal>,
          document.body
        )}
    </div>
  )
}

/**
 * The budget drafted from the documents (#113, A-05): each line editable (name, the monthly report line it rolls
 * up to, the amount), with where it was read; the draft total beside the award amount, any difference flagged; and
 * the rows the reader could not place, listed for the person to add by hand, never dropped. The lines are the
 * caller's state, so edits persist and are what Save sends.
 */
export function BudgetDraftReview({
  lines,
  onLines,
  unplaceable,
  award,
  files,
}: {
  lines: AwardBudgetLine[]
  onLines: (lines: AwardBudgetLine[]) => void
  unplaceable: AwardBudgetUnplaced[]
  award: number | null
  files: File[]
}) {
  const setLine = (i: number, patch: Partial<AwardBudgetLine>) =>
    onLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const removeLine = (i: number) => onLines(lines.filter((_, j) => j !== i))
  const draftTotal = lines.reduce((s, l) => s + (l.amount || 0), 0)
  const diff = award == null ? null : draftTotal - award

  if (lines.length === 0 && unplaceable.length === 0)
    return (
      <p className="text-sm text-soft">
        No budget was found in your documents. Add the budget on the engagement’s budget screen
        after it is created.
      </p>
    )

  return (
    <div className="grid gap-4">
      {lines.length > 0 && (
        <table className="aud-table w-full text-sm">
          <thead>
            <tr>
              <th>Budget line</th>
              <th>Monthly report line</th>
              <th className="aud-num">Amount</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  <input
                    className={inputClass}
                    value={l.name}
                    aria-label="Budget line name"
                    onChange={(e) => setLine(i, { name: e.target.value })}
                  />
                  <AwardSource cite={l.cite} files={files} />
                </td>
                <td>
                  <select
                    className={inputClass}
                    value={l.reportLine}
                    aria-label="Monthly report line"
                    onChange={(e) => setLine(i, { reportLine: e.target.value as ReportLine })}
                  >
                    {REPORT_LINES.map((r) => (
                      <option key={r} value={r}>
                        {REPORT_LINE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="aud-num">
                  <MoneyInput value={l.amount} onChange={(v) => setLine(i, { amount: v ?? 0 })} />
                </td>
                <td>
                  <button
                    type="button"
                    className="text-sm font-semibold text-danger hover:underline"
                    onClick={() => removeLine(i)}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2} className="font-bold">
                Draft total
              </td>
              <td className="aud-num font-bold">{money(draftTotal)}</td>
              <td />
            </tr>
            {award != null && (
              <tr>
                <td colSpan={2} className="text-soft">
                  Award amount
                </td>
                <td className="aud-num text-soft">{money(award)}</td>
                <td>
                  {diff === 0 ? (
                    <Chip tone="ok">matches</Chip>
                  ) : (
                    <Chip tone="warn">
                      {diff! > 0 ? '+' : '−'}
                      {money(Math.abs(diff!))} vs award
                    </Chip>
                  )}
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      )}

      {unplaceable.length > 0 && (
        <div>
          <p className="text-sm font-semibold">Lines we couldn’t place — not dropped:</p>
          <ul className="mt-1 grid gap-1 pl-1 text-sm text-soft">
            {unplaceable.map((u, i) => (
              <li key={i}>
                {u.text}
                {u.amount != null ? ` — ${money(u.amount)}` : ''}
                <AwardSource cite={u.cite} files={files} />
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-soft">
            Add any of these on the budget screen after the engagement is created.
          </p>
        </div>
      )}
    </div>
  )
}
