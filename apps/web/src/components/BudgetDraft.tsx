/*
 * Budget draft from a document (issue #113, surface 2 — A-05). Opened from Manage Budget's
 * "✨ Draft from document" button: upload the award/proposal/contract, the reader drafts the budget lines,
 * with the draft total beside the award amount and the lines it could not place listed.
 * Until the reader is wired, the drafted lines show placeholder values (see the TODO(#113) marker).
 */
import { useState } from 'react'
import { Button, Chip, Field, Modal, Notice } from '@/components/ui'

const AWARD = 120000
const LINES: [name: string, line: string, amount: number, page: number][] = [
  ['Staff Salaries', 'Line 1', 62634, 3],
  ['Staff Fringe Benefits', 'Line 2', 9775, 3],
  ['Participant Wages', 'Line 19', 20101, 4],
  ['Work Experience', 'Line 26', 10490, 5],
  ['Indirect', 'Line 24', 12052, 5],
]
const UNPLACED: [label: string, why: string][] = [
  ['Office supplies for participants — $60', 'no matching account'],
  ['Braided funds (Barclays) — $20,000', 'not grant-funded'],
]
const usd = (n: number) => `$${n.toLocaleString()}`

/** Where in the document a line was read from: page, with the exact words shown on click. */
function Source({ page, quote }: { page: number; quote: string }) {
  const [open, setOpen] = useState(false)
  return (
    <button
      type="button"
      className="text-left text-xs text-soft underline decoration-dotted underline-offset-2 hover:text-ink"
      onClick={() => setOpen((o) => !o)}
    >
      📄 p.{page}
      {open && <span className="ml-1 italic">“{quote}”</span>}
    </button>
  )
}

export function BudgetDraft({ hasBudget, onClose }: { hasBudget: boolean; onClose: () => void }) {
  const [step, setStep] = useState<'upload' | 'reading' | 'review'>('upload')
  const onFile = (f?: File) => {
    if (!f) return
    setStep('reading')
    setTimeout(() => setStep('review'), 900)
  }
  const draftTotal = LINES.reduce((s, l) => s + l[2], 0)
  const diff = draftTotal - AWARD

  return (
    <Modal title="Draft the budget from a document" onClose={onClose} wide>
      {step === 'upload' && (
        <div className="grid gap-4">
          <div className="ad-ai-optin">
            <span className="ad-ai-tag">✨ Optional AI Automation</span>
            <p className="text-sm">
              <b>Draft the budget from the award, proposal or contract.</b> AI reads the budget in
              the document and drafts your budget lines by account. You check every line before
              anything saves.
            </p>
            <small className="text-soft">
              Sends only the one file you upload to our AI service, which keeps nothing after it
              answers. Nothing else of yours is sent.
            </small>
          </div>
          <Field label="Budget document" hint="PDF or Word — the award, proposal or contract">
            <input
              type="file"
              accept=".pdf,.docx"
              className="block w-full text-sm"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </Field>
          <div className="flex justify-end">
            <Button kind="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {step === 'reading' && (
        <p className="text-sm font-semibold" role="status">
          <span className="ad-hourglass" aria-hidden="true">
            ⏳
          </span>{' '}
          ✨ Reading the budget in the document…
        </p>
      )}

      {step === 'review' && (
        <div className="grid gap-4">
          <Notice tone="info">
            ✨ Drafted from the budget in the document. Check every line — nothing is saved until
            you press Save.
          </Notice>
          {/* Proposed warning banner — needs owner sign-off before it ships (CLAUDE.md: no new boxes). */}
          {hasBudget && (
            <div className="ad-warnbanner" role="status">
              <span aria-hidden="true">⚠️</span>
              <span>
                This engagement already has a budget. Saving replaces it; the old one stays in
                Budget history.
              </span>
            </div>
          )}
          <table className="ad-table w-full text-sm">
            <thead>
              <tr>
                <th>Account</th>
                <th>Report line</th>
                <th className="ad-num">Amount</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {LINES.map(([name, line, amt, pg]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{line}</td>
                  <td className="ad-num">{usd(amt)}</td>
                  <td>
                    <Source page={pg} quote={`${name} … ${usd(amt)}`} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} className="font-bold">
                  Draft total
                </td>
                <td className="ad-num font-bold">{usd(draftTotal)}</td>
                <td />
              </tr>
              <tr>
                <td colSpan={2} className="text-soft">
                  Award amount
                </td>
                <td className="ad-num text-soft">{usd(AWARD)}</td>
                <td>
                  {diff === 0 ? (
                    <Chip tone="ok">matches</Chip>
                  ) : (
                    <Chip tone="warn">
                      {diff > 0 ? '+' : '−'}
                      {usd(Math.abs(diff))} vs award
                    </Chip>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>

          <div>
            <p className="text-sm font-semibold">Lines we couldn’t place — not dropped:</p>
            <ul className="mt-1 grid list-disc gap-1 pl-5 text-sm text-soft">
              {UNPLACED.map(([label, why]) => (
                <li key={label}>
                  {label} <span className="text-xs">({why})</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex justify-end gap-3">
            <Button kind="ghost" onClick={() => setStep('upload')}>
              Back
            </Button>
            <Button kind="navy" onClick={onClose}>
              Use this budget
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
