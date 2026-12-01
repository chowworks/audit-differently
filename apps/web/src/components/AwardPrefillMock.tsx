/*
 * MOCKUP for issue #113 (surface 1 — header prefill) — review-only, non-functional, fictional data.
 * Shown in the New Engagement award step when the URL has ?prefill=1: uploading the award letter
 * auto-reads it, then shows what was filled and what is still missing (and which step it goes on).
 * Delete this file and its gated branches in NewEngagementPage.tsx when the real feature lands.
 */
import { useState } from 'react'
import { Button, Chip, Field, MoneyInput, Notice, inputClass } from '@/components/ui'

/** A "where it came from" chip: the page, the quoted snippet as its tooltip; clicking would open the viewer there. */
/**
 * Shows where in the award letter a value was read from: the page and the exact words, always visible.
 * Clicking it would open the document at that page (mocked here with a short note).
 */
function Source({ page, quote }: { page: number; quote: string }) {
  const [note, setNote] = useState(false)
  return (
    <div className="mt-1">
      <button
        type="button"
        className="text-left text-xs text-soft underline decoration-dotted underline-offset-2 hover:text-ink"
        onClick={() => setNote((n) => !n)}
      >
        📄 From the award letter, page {page}: <span className="italic">“{quote}”</span>
      </button>
      {note && (
        <p className="mt-0.5 text-xs text-soft">
          Clicking this opens the award letter at page {page}, so you can check the value against
          the source. (Wired up once AI is connected.)
        </p>
      )}
    </div>
  )
}

/** Played while AI reads the document, right after the upload. */
export function AwardPrefillReading() {
  return (
    <div className="grid gap-3">
      <p className="text-sm font-semibold" role="status">
        <span aria-hidden="true">⏳</span> ✨ Reading the award letter: pulling the award details…
      </p>
      {['Funder', 'Award amount', 'Award letter dated'].map((l) => (
        <div key={l} className="grid gap-1">
          <span className="text-xs text-soft">{l}</span>
          <div className="h-9 rounded bg-alt" />
        </div>
      ))}
    </div>
  )
}

/** What the review hands back when the person accepts it. */
export interface AwardPrefill {
  funder: string
  amount: number | null
}

/** Each field the letter did not state, and the step it belongs on. */
const MISSING: [field: string, step: string][] = [
  ['Funder contact', 'Proposal'],
  ['Award number', 'Contract and reporting'],
  ['Start date', 'Contract and reporting'],
  ['End date', 'Contract and reporting'],
  ['Report due day', 'Contract and reporting'],
  ['Indirect rate', 'Contract and reporting'],
]

/** The review after AI reads: what was filled (with sources), and what is missing and where it goes. */
export function AwardPrefillReview({
  onUse,
  onBack,
}: {
  onUse: (v: AwardPrefill) => void
  onBack: () => void
}) {
  const [amount, setAmount] = useState<number | null>(120000)
  const [funder, setFunder] = useState('Lakeshore Workforce Board')
  return (
    <div className="grid gap-4">
      <Notice tone="info">
        ✨ Read from <b>award-letter.pdf</b>. We filled what the letter states; the rest is added on
        later steps.
      </Notice>

      <div>
        <p className="mb-2 text-sm font-semibold">Filled from the letter</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Funder">
            <input
              className={inputClass}
              value={funder}
              onChange={(e) => setFunder(e.target.value)}
            />
            <Source page={1} quote="Lakeshore Workforce Board (LWB)" />
          </Field>
          <Field label="Award amount">
            <MoneyInput value={amount} onChange={setAmount} />
            <Source page={1} quote="in the amount of $120,000.00" />
          </Field>
          <Field label="Award letter dated" className="sm:col-span-2">
            <input className={inputClass} defaultValue="2027-04-24" />
            <Source page={1} quote="April 24, 2027" />
          </Field>
        </div>
      </div>

      <div className="border-t border-line pt-3">
        <p className="text-sm font-semibold">Not in the letter — you add these on their step:</p>
        <ul className="mt-2 grid" style={{ listStyle: 'none', paddingLeft: 0 }}>
          {MISSING.map(([field, step]) => (
            <li
              key={field}
              className="flex items-center justify-between gap-2 border-b border-line py-1.5 text-sm"
            >
              <span className="text-soft">{field}</span>
              <Chip tone="muted">{step}</Chip>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex justify-end gap-3">
        <Button kind="ghost" onClick={onBack}>
          Back
        </Button>
        <Button kind="navy" onClick={() => onUse({ funder, amount })}>
          Use these details
        </Button>
      </div>
    </div>
  )
}
