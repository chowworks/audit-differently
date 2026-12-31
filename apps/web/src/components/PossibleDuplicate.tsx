/*
 * A possible duplicate (2026-12-30): a new expense line with the same day and amount as a line already saved, whatever
 * the payee. Import transactions and Month End Close show it the same way: a yellow chip while it is left out, green
 * once a person keeps it with a reason, each opening this dialog, which puts the two lines side by side, says when the
 * payees differ, and asks why it is a separate purchase (owner's rule, 2026-12-30: yellow turns green only with an
 * explanation; green shows it and lets the person change it).
 */
import { useState } from 'react'
import {
  DUPLICATE_REASON_MAX,
  type BooksLineDto,
  type SavedLineDto,
  type WorkspaceExpensesDto,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Button, Chip, ErrorNote, Field, Modal, inputClass } from '@/components/ui'

/** The new line, as the screen has it. */
export interface DuplicateRow {
  /** The column's heading: "This file, line 4", "From the books, QB-1042". */
  label: string
  date: string | null
  vendor: string
  amount: number | null
  memo: string
}

/** The words of one screen. */
export interface DuplicateWords {
  /** Where the saved line came from: "Saved by Month End Close", "Already on the month". */
  saved: string
  /** What keeping it does: "Import anyway", "Keep it". */
  keep: string
  /** Closing without keeping it: "Keep it skipped", "Leave it out". */
  leave: string
  /** Taking back a reason given: "Skip it after all", "Leave it out after all". */
  undo: string
  /** The chip once kept: "Importing anyway", "Kept". */
  kept: string
  /** What the dialog says while it is left out, after naming the saved line. */
  why: string
}

/** Payees as the books and a typed line may spell them: letters and digits only. */
const payeeKey = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '')

export function DuplicateChip({
  kept,
  words,
  onOpen,
}: {
  kept: boolean
  words: Pick<DuplicateWords, 'kept'>
  onOpen?: () => void
}) {
  const label = kept ? `✓ ${words.kept}` : '⚠️ Possible duplicate'
  return (
    <Chip tone={kept ? 'ok' : 'warn'} fill>
      {onOpen ? (
        <button type="button" className="sr-chipbtn" onClick={onOpen}>
          {label}
        </button>
      ) : (
        label
      )}
    </Chip>
  )
}

export function DuplicateDialog({
  row,
  saved,
  reason: given,
  words,
  busy,
  error = null,
  onClose,
  onChoose,
}: {
  row: DuplicateRow
  saved: SavedLineDto
  /** The reason it was kept for; null while it is left out. */
  reason: string | null
  words: DuplicateWords
  busy: boolean
  /** Why the last answer failed. */
  error?: string | null
  onClose: () => void
  /** A reason keeps the line; null leaves it out. */
  onChoose: (reason: string | null) => void
}) {
  const kept = given !== null
  const [reason, setReason] = useState(given ?? '')
  const otherPayee = payeeKey(row.vendor) !== payeeKey(saved.vendor)
  const facts: [string, string, string][] = [
    ['Date', row.date ? shortDate(row.date) : '', shortDate(saved.date)],
    ['Payee', row.vendor, saved.vendor],
    ['Amount', row.amount == null ? '' : money(row.amount), money(saved.amount)],
    ['Description', row.memo, saved.memo],
  ]
  const typed = reason.trim()
  return (
    <Modal title="Possible duplicate" onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-sm">
          {kept
            ? 'You kept this line as a separate purchase, for the reason below. It is kept on the line, and the month shows this duplicate as explained.'
            : `${words.saved}: ${saved.itemNumber} on ${periodLabel(saved.period)}, with the same date and amount. ${words.why}`}
        </p>
        <div className="aud-tablewrap">
          <table className="aud-table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">Detail</span>
                </th>
                <th>{row.label}</th>
                <th>
                  {words.saved}, {saved.itemNumber}
                </th>
              </tr>
            </thead>
            <tbody>
              {facts
                .filter(([, a, b]) => a || b)
                .map(([label, a, b]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{a}</td>
                    <td>{b}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm">
          {otherPayee ? (
            <Chip tone="warn">The payees are written differently</Chip>
          ) : (
            <Chip tone="muted">Same payee</Chip>
          )}{' '}
          {otherPayee
            ? 'The books and a typed line often spell one payee two ways. Check whether it is the same purchase.'
            : 'Same date, payee and amount: most likely the same purchase.'}
        </p>
        <Field
          label="Why is this a separate purchase?"
          required
          hint={`Needed to ${words.keep.toLowerCase()}. Kept on the line for the auditor, e.g. a second order the same day`}
        >
          <textarea
            className={inputClass}
            rows={2}
            maxLength={DUPLICATE_REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <ErrorNote message={error} />
        <div className="aud-actions justify-end">
          {kept ? (
            <>
              <Button kind="ghost" onClick={() => onChoose(null)} disabled={busy}>
                {words.undo}
              </Button>
              <Button
                kind="navy"
                onClick={() => onChoose(typed)}
                disabled={busy || !typed || typed === given}
              >
                Save the reason
              </Button>
            </>
          ) : (
            <>
              <Button kind="ghost" onClick={onClose} disabled={busy}>
                {words.leave}
              </Button>
              <Button kind="navy" onClick={() => onChoose(typed)} disabled={busy || !typed}>
                {words.keep}
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

/** Import transactions' words. */
export const IMPORT_DUPLICATE_WORDS: DuplicateWords = {
  saved: 'Saved by Month End Close',
  keep: 'Import anyway',
  leave: 'Keep it skipped',
  undo: 'Skip it after all',
  kept: 'Importing anyway',
  why: 'Importing this row too counts the cost twice, unless it is a separate purchase.',
}

/** Month End Close's words. */
export const CLOSE_DUPLICATE_WORDS: DuplicateWords = {
  saved: 'Already on the month',
  keep: 'Keep it',
  leave: 'Leave it out',
  undo: 'Leave it out after all',
  kept: 'Kept',
  why: 'Saving this books line too counts the cost twice, unless it is a separate purchase.',
}

/**
 * A books line's chip in Month End Close, with its dialog: an owner keeps the line with a reason, or leaves it out
 * again. The answer gives back the month's expenses, worked out again.
 */
export function BooksDuplicate({
  workspaceId,
  period,
  line,
  onChanged,
}: {
  workspaceId: string
  /** The month whose books were uploaded (the owner's word is kept on it), not the line's own month. */
  period: string
  line: BooksLineDto
  /** Owners only: without it the chip opens nothing. */
  onChanged?: (expenses: WorkspaceExpensesDto) => void
}) {
  const api = useApi()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const kept = line.status !== 'possible-duplicate'
  const choose = async (reason: string | null) => {
    if (!onChanged) return
    setBusy(true)
    setError(null)
    try {
      onChanged(
        await api.put<WorkspaceExpensesDto>(`/workspaces/${workspaceId}/expenses/duplicates`, {
          period,
          transactionId: line.transactionId,
          reason,
        })
      )
      setOpen(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DuplicateChip
        kept={kept}
        words={CLOSE_DUPLICATE_WORDS}
        onOpen={onChanged && line.duplicateOf ? () => setOpen(true) : undefined}
      />
      {open && line.duplicateOf && (
        <DuplicateDialog
          row={{
            label: 'From the books',
            date: line.date,
            vendor: line.vendor,
            amount: line.amount,
            memo: line.description,
          }}
          saved={line.duplicateOf}
          reason={kept ? line.duplicateReason : null}
          words={CLOSE_DUPLICATE_WORDS}
          busy={busy}
          error={error}
          onClose={() => setOpen(false)}
          onChoose={(reason) => void choose(reason)}
        />
      )}
    </>
  )
}
