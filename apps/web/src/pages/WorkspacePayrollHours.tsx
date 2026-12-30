import { useState } from 'react'
import type { StaffHoursInput, WorkspacePayrollPlanDto, WorkspacePayrollRunDto } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { Icon } from '@/components/icons'
import { SettingsLink } from '@/nav/SettingsLink'
import { money, periodLabel } from '@/lib/format'

/**
 * Pay split by hours (owner's decision, 2026-12-30): a person on several engagements whose pay names no program gets it
 * split by their hours on each, out of all the hours they worked. The time report's hours come first; when it shows
 * none by program, the owner types them here, or Save leaves that pay off every engagement.
 */

type Person = WorkspacePayrollPlanDto['payrollLines']['hours'][number]

/** The worked example, said the same way wherever the split is explained. `inMatch`: shown in the
 *  payroll match itself, where the hours are typed. */
export function ExplainingAllocations({ inMatch = false }: { inMatch?: boolean }) {
  return (
    <details className="ss-help">
      <summary>
        <span className="ss-help-i">
          <Icon name="info" size={20} />
        </span>
        Explaining allocations
      </summary>
      <div className="ss-help-body">
        <p>
          To stay compliant, the pay of a person who works on more than one engagement has to be
          allocated across them. Here your payroll data names no program, project or code that we
          can map to an engagement.
        </p>
        <p>
          <b>If your payroll data does name one,</b> this is a mapping problem. Link that name to
          its engagement in{' '}
          <SettingsLink at="program-names">Map Payroll Project Names</SettingsLink>, then come back
          to this step.
        </p>
        <p>
          <b>Otherwise, define the split</b> (we call it an allocation): each engagement gets the
          person&apos;s hours on it, out of all the hours they worked that month. When the time
          report shows hours by program we use those;{' '}
          {inMatch
            ? 'if not, you type them here.'
            : 'if not, the owner types them in the month\u2019s payroll match, in Month End Close.'}
        </p>
        <p>
          <b>Example:</b> Taylor works 160 hours in September: 80 on Youth Coding and 40 on Adult
          IT. Youth Coding gets 50% of Taylor&apos;s pay and Adult IT 25%. The other 25% (admin,
          training) is on no engagement and is not charged to any grant, so the shares don&apos;t
          have to add up to 100%.
        </p>
        <p>
          The allocation is kept with each payroll line, and its pay stub opens with a note showing
          it, so it is documented for your audit.
        </p>
      </div>
    </details>
  )
}

const plural = (n: number, one: string) =>
  `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
const names = (p: Person) => p.engagements.map((e) => e.name).join(' and ')

export function PayByHours({
  run,
  canChange,
  onSaved,
}: {
  run: WorkspacePayrollRunDto
  canChange: boolean
  onSaved: (run: WorkspacePayrollRunDto, words: string) => void
}) {
  const people = run.plan.payrollLines.hours
  const [typing, setTyping] = useState<Person | null>(null)
  if (!people.length) return null
  const needed = people.filter((p) => p.source === 'needed')
  return (
    <section aria-label="Pay split by hours" className="grid gap-2">
      <h3 className="mx-work-title">Pay split by hours</h3>
      {needed.length > 0 && (
        <p className="text-danger text-sm" role="status">
          ⚠ Payroll names no program for the pay of {plural(needed.length, 'person')} on several
          engagements, and the time report shows no hours by program. Fix the mapping or type their
          hours (see Explaining allocations below), or Save leaves that pay off every engagement.
        </p>
      )}
      <ul className="grid gap-1 text-sm">
        {people.map((p) => (
          <li key={p.staffId} className="flex flex-wrap items-center gap-2">
            <span>
              <b>{p.name}</b> ({names(p)}): {money(p.amount)}{' '}
              {p.source === 'time-report'
                ? "split by the time report's hours."
                : p.source === 'typed'
                  ? 'split by the hours you typed.'
                  : 'needs their hours.'}
            </span>
            {canChange && p.source !== 'time-report' && (
              <Button
                kind={p.source === 'needed' ? 'navy' : 'ghost'}
                size="sm"
                onClick={() => setTyping(p)}
              >
                {p.source === 'needed' ? 'Type hours' : 'Change hours'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ExplainingAllocations inMatch />
      {typing && (
        <HoursModal
          run={run}
          person={typing}
          onClose={() => setTyping(null)}
          onSaved={(r) => {
            setTyping(null)
            onSaved(r, `Saved ${typing.name}'s hours for ${periodLabel(run.period)}.`)
          }}
        />
      )}
    </section>
  )
}

function HoursModal({
  run,
  person,
  onClose,
  onSaved,
}: {
  run: WorkspacePayrollRunDto
  person: Person
  onClose: () => void
  onSaved: (run: WorkspacePayrollRunDto) => void
}) {
  const api = useApi()
  const had = new Map((person.typed?.engagements ?? []).map((e) => [e.id, e.hours]))
  const [hours, setHours] = useState<Record<string, string>>(
    Object.fromEntries(
      person.engagements.map((e) => [e.id, had.has(e.id) ? String(had.get(e.id)) : ''])
    )
  )
  const [all, setAll] = useState(person.typed ? String(person.typed.allHours) : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const num = (v: string) => (v.trim() === '' ? 0 : Number(v))
  const allHours = num(all)
  const onThem = person.engagements.reduce((t, e) => t + num(hours[e.id] ?? ''), 0)
  const bad =
    !(allHours > 0) ||
    !(onThem > 0) ||
    onThem > allHours ||
    person.engagements.some((e) => !(num(hours[e.id] ?? '') >= 0))
  const share = (h: number) => (allHours > 0 ? h / allHours : 0)
  const month = periodLabel(run.period)
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body: StaffHoursInput = {
        engagements: person.engagements.map((e) => ({ id: e.id, hours: num(hours[e.id] ?? '') })),
        allHours,
      }
      await api.put(`/staff/${person.staffId}/hours/${run.period}`, body)
      onSaved(await api.get<WorkspacePayrollRunDto>(`/workspace-payroll-match/${run.id}`))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`${person.name}'s hours for ${month}`} onClose={onClose}>
      <form onSubmit={save} className="grid gap-4">
        <p className="text-sm">
          Payroll names no program for {person.name}&apos;s {money(person.amount)} pay. Each
          engagement gets its hours out of all the hours they worked; the rest is not charged to any
          grant.
        </p>
        <ErrorNote message={error} />
        {person.engagements.map((e) => (
          <Field key={e.id} label={`Hours on ${e.name}`}>
            <input
              className={inputClass}
              type="number"
              min="0"
              step="0.01"
              value={hours[e.id] ?? ''}
              onChange={(ev) => setHours((h) => ({ ...h, [e.id]: ev.target.value }))}
            />
          </Field>
        ))}
        <Field
          label={`All hours worked in ${month}`}
          required
          hint="Every engagement, admin and training included"
        >
          <input
            className={inputClass}
            type="number"
            min="0"
            max="744"
            step="0.01"
            required
            value={all}
            onChange={(ev) => setAll(ev.target.value)}
          />
        </Field>
        {allHours > 0 && onThem > 0 && (
          <div className="text-sm" data-testid="hours-preview">
            <b>The split:</b>
            <ul className="mt-1 grid gap-0.5">
              {person.engagements.map((e) => {
                const h = num(hours[e.id] ?? '')
                return (
                  <li key={e.id}>
                    {e.name}: {(share(h) * 100).toFixed(2)}%,{' '}
                    {money(Math.round(person.amount * share(h) * 100) / 100)}
                  </li>
                )
              })}
              {onThem < allHours && (
                <li>
                  Not charged to any grant: {(share(allHours - onThem) * 100).toFixed(2)}%,{' '}
                  {money(Math.round(person.amount * share(allHours - onThem) * 100) / 100)}
                </li>
              )}
            </ul>
            {onThem > allHours && (
              <p className="text-danger">
                The engagements&apos; hours are more than all hours worked.
              </p>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy || bad}>
            Save hours
          </Button>
        </div>
      </form>
    </Modal>
  )
}
