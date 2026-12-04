/**
 * DESIGN EXPERIMENT (#112, ?design=a|b|c), review only: three places for the ready-made custom fields on Define Custom
 * Workspace Fields. When the owner chooses, keep one, delete the others, this note, the switch and the parameter.
 *   a: a list under the fields' table, each with Add
 *   b: inside "Add Custom Workspace Field": start from a blank field or a ready-made one
 *   c: a second button, "Add a ready-made field", opening a list of them
 */
import { useState } from 'react'
import { CUSTOM_FIELD_TYPE_LABELS, type SuggestedCustomField } from '@ad/types'
import { Button, Modal } from '@/components/ui'

export type ReadyMadeDesign = 'a' | 'b' | 'c'
export const readyMadeDesign = (v: string | null): ReadyMadeDesign =>
  v === 'b' || v === 'c' ? v : 'a'

const what = (s: SuggestedCustomField) =>
  `${CUSTOM_FIELD_TYPE_LABELS[s.type]}: ${s.options.join(', ')}`

/** One ready-made field with its Add button. */
function Row({ s, onPick }: { s: SuggestedCustomField; onPick: () => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] px-3 py-2">
      <div className="min-w-0 text-sm">
        <span className="font-semibold">{s.label}</span>{' '}
        <span className="text-soft">({what(s)})</span>
        <span className="ad-table-sub">{s.about}</span>
      </div>
      <Button size="sm" kind="navy" onClick={onPick} aria-label={`Add ${s.label}`}>
        Add
      </Button>
    </li>
  )
}

/** a: under the table. */
export function ReadyMadeList({
  items,
  onPick,
}: {
  items: SuggestedCustomField[]
  onPick: (s: SuggestedCustomField) => void
}) {
  if (!items.length) return null
  return (
    <div className="mt-4">
      <h3 className="mb-2 text-sm font-bold">Ready-made fields</h3>
      <p className="mb-2 text-sm text-soft">
        Fields many teams keep, ready to add. Change the name or values to suit your workspace.
      </p>
      <ul className="grid gap-2">
        {items.map((s) => (
          <Row key={s.label} s={s} onPick={() => onPick(s)} />
        ))}
      </ul>
    </div>
  )
}

/** b: the first line of the add dialog. `picked` is the ready-made field the dialog was filled from, if any. */
export function StartFrom({
  items,
  picked,
  onPick,
}: {
  items: SuggestedCustomField[]
  picked: string | null
  onPick: (s: SuggestedCustomField | null) => void
}) {
  if (!items.length) return null
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1 text-sm font-semibold ${
      on
        ? 'border-[var(--navy)] bg-[var(--navy)] text-white'
        : 'border-[var(--line)] bg-[var(--surface-alt)]'
    }`
  return (
    <div className="ad-field">
      <span>Start from</span>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chip(picked === null)} onClick={() => onPick(null)}>
          A blank field
        </button>
        {items.map((s) => (
          <button
            key={s.label}
            type="button"
            className={chip(picked === s.label)}
            onClick={() => onPick(s)}
            title={s.about}
          >
            {s.label}
          </button>
        ))}
      </div>
      <small className="text-soft">
        A ready-made field fills in the form below; change anything before you save.
      </small>
    </div>
  )
}

/** c: the second button and its list. */
export function ReadyMadeButton({
  items,
  onPick,
}: {
  items: SuggestedCustomField[]
  onPick: (s: SuggestedCustomField) => void
}) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  return (
    <>
      <Button kind="navy" size="sm" onClick={() => setOpen(true)}>
        Add a ready-made field
      </Button>
      {open && (
        <Modal title="Add a ready-made field" onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-soft">
            Fields many teams keep. Pick one, then change the name or values to suit your workspace.
          </p>
          <ul className="grid gap-2">
            {items.map((s) => (
              <Row
                key={s.label}
                s={s}
                onPick={() => {
                  setOpen(false)
                  onPick(s)
                }}
              />
            ))}
          </ul>
        </Modal>
      )}
    </>
  )
}
