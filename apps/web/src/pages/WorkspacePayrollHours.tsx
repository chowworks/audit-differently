import { useState, type ReactNode } from 'react'
import type { ReviewRow, ReviewSlot } from '@/components/payroll-match/StaffReview'
import { NO_ENGAGEMENT } from '@/pages/workspace-reconcile'
import type { StaffHoursInput, WorkspacePayrollPlanDto, WorkspacePayrollRunDto } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, Chip, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { Icon } from '@/components/icons'
import { SettingsLink } from '@/nav/SettingsLink'
import { money, periodLabel } from '@/lib/format'

/**
 * Pay split by hours (owner's decision, 2026-12-30): a person on several engagements whose pay names no program gets it
 * split by their hours on each, out of all the hours they worked. The time report's hours come first; when it shows
 * none by program, the owner types them here, or Save leaves that pay off every engagement.
 */

export type HoursPerson = WorkspacePayrollPlanDto['payrollLines']['hours'][number]
type Person = HoursPerson

/** Why an allocation is needed, how to fix a mapping, how the split works, with the worked example (Chow's words,
 *  2026-12-30). `inMatch`: shown in the payroll match itself, where the hours are typed. */
function AllocationWhy({ inMatch }: { inMatch: boolean }) {
  return (
    <div className="ss-help-body">
      <p>
        To stay compliant, the pay of a person who works on more than one engagement has to be
        allocated across them. Here your payroll data names no program, project or code that we can
        map to an engagement.
      </p>
      <p>
        <b>If your payroll data does name one,</b> this is a mapping problem. Link that name to its
        engagement in <SettingsLink at="program-names">Map Payroll Project Names</SettingsLink>,
        then come back to this step.
      </p>
      <p>
        <b>Otherwise, define the split</b> (we call it an allocation): each engagement gets the
        person&apos;s hours on it, out of all the hours they worked that month. When the time report
        shows hours by program we use those;{' '}
        {inMatch
          ? 'if not, you type them here.'
          : 'if not, the owner types them in the month\u2019s payroll match, in Month End Close.'}
      </p>
      <p>
        <b>If none of it is grant-funded,</b> exclude it: it is then charged to no grant.
      </p>
      <p>
        <b>Example:</b> Taylor works 160 hours in September: 80 on Youth Coding and 40 on Adult IT.
        Youth Coding gets 50% of Taylor&apos;s pay and Adult IT 25%. The other 25% (admin, training)
        is on no engagement and is not charged to any grant, so the shares don&apos;t have to add up
        to 100%.
      </p>
      <p>
        The allocation is kept with each payroll line, and its pay stub opens with a note showing
        it, so it is documented for your audit.
      </p>
    </div>
  )
}

/** The same explanation behind a fold, on Engagement staffing. */
export function ExplainingAllocations({ inMatch = false }: { inMatch?: boolean }) {
  return (
    <details className="ss-help">
      <summary>
        <span className="ss-help-i">
          <Icon name="info" size={20} />
        </span>
        Explaining allocations
      </summary>
      <AllocationWhy inMatch={inMatch} />
    </details>
  )
}

const names = (p: Person) => p.engagements.map((e) => e.name).join(' and ')

/**
 * Each person whose pay names no program, as rows of the staff review: under "Not on an engagement yet" with a red
 * "Allocation Needed" chip until it is allocated by hours or excluded (Save waits for it); once allocated, each share
 * in its engagement's group (what no grant is charged stays on none), with a green chip (owner's
 * rules, 2026-12-30: a row's check is a chip that opens a modal to resolve it, or to see and change what made it pass;
 * "exclude it or you allocate it").
 */
export function hoursRows(run: WorkspacePayrollRunDto, onOpen: (p: Person) => void): ReviewRow[] {
  const reportOf = new Map(run.months.map((m) => [m.engagementId, m.reportId]))
  return run.plan.payrollLines.hours.flatMap((p) => {
    const needed = p.source === 'needed'
    const chip = (
      <span className="flex flex-wrap gap-1">
        <Chip tone={needed ? 'danger' : 'ok'} fill>
          <button type="button" className="sr-chipbtn" onClick={() => onOpen(p)}>
            {needed
              ? '✕ Allocation Needed'
              : p.source === 'excluded'
                ? '✓ Excluded'
                : '✓ Allocation'}
          </button>
        </Chip>
      </span>
    )
    const row = (
      engagementId: string | null,
      amount: number,
      sub: string,
      note: ReactNode,
      amountTag?: string
    ): ReviewRow => {
      const e = p.engagements.find((x) => x.id === engagementId)
      return {
        key: `hours:${p.staffId}:${engagementId ?? 'none'}`,
        engagementId: e ? e.id : NO_ENGAGEMENT,
        engagementName: e ? e.name : 'Not on an engagement yet',
        reportId: (e && reportOf.get(e.id)) ?? '',
        title: p.name,
        sub,
        date: periodLabel(run.period),
        amount,
        slots: [],
        tone: needed ? 'red' : 'green',
        note,
        amountTag,
      }
    }
    // Allocated: each engagement's share sits in that engagement's group, on the staff lines an earlier save wrote when
    // there are some (their Allocation chip, `allocationSlot`), else as a row of its own until Save writes them; what no
    // grant is charged stays on none.
    if (p.source === 'typed' || p.source === 'time-report')
      return p.shares
        .filter((sh) => !sh.engagementId || !p.savedOn.includes(sh.engagementId))
        .map((sh) =>
          row(
            sh.engagementId,
            sh.amount,
            sh.engagementId
              ? p.changesOn.includes(sh.engagementId)
                ? `Share of ${money(p.amount)} pay by the new allocation: Save changes this engagement's saved line to ${money(sh.amount)}`
                : `Share of ${money(p.amount)} pay by the allocation: payroll data identifies no engagement`
              : `Not grant-funded: ${money(sh.amount)} of the total ${money(p.amount)} pay remains unfunded by any grant. If this is wrong, change the allocation.`,
            chip,
            sh.engagementId ? undefined : 'Remaining'
          )
        )
    return [
      row(
        null,
        p.amount,
        `Payroll data identifies no engagement. Click "${needed ? 'Allocation Needed' : 'Excluded'}" for details.`,
        <>
          {chip}
          {needed && (
            <ul className="sr-problems">
              <li className="sr-red">
                <span className="sr-problem-words">
                  <b>Allocation:</b> payroll data identifies no engagement for this pay. Allocate it
                  or exclude it before Save.
                </span>
              </li>
            </ul>
          )}
        </>
      ),
    ]
  })
}

/** The Allocation chip on a staff line an earlier save wrote from a split by hours: it opens that person's allocation. */
export function allocationSlot(
  run: WorkspacePayrollRunDto,
  itemId: string,
  onOpen: (p: Person) => void
): ReviewSlot | null {
  const p = run.plan.payrollLines.hours.find((h) => h.lineIds.includes(itemId))
  if (!p) return null
  // Red until every run of the month is allocated or excluded (as Save requires), green once it is.
  return p.source === 'needed'
    ? {
        label: 'Allocation Needed',
        state: 'missing',
        problem:
          'payroll data identifies no engagement for this pay. Allocate it or exclude it before Save.',
        onShow: () => onOpen(p),
      }
    : p.changedLineIds.includes(itemId)
      ? {
          // The allocation changed since this line was saved: Save changes it, or removes it if no share is left here.
          label: p.source === 'excluded' ? 'Excluded' : 'Allocation',
          state: 'guess',
          problem:
            'the allocation changed since this line was saved: Save changes its amount, or removes it if this engagement gets no share.',
          onShow: () => onOpen(p),
        }
      : {
          label: p.source === 'excluded' ? 'Excluded' : 'Allocation',
          state: 'ok',
          onShow: () => onOpen(p),
        }
}

export function HoursModal({
  run,
  person,
  canChange,
  onClose,
  onSaved,
}: {
  run: WorkspacePayrollRunDto
  person: Person
  canChange: boolean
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
  const [all, setAll] = useState(person.typed?.allHours ? String(person.typed.allHours) : '')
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
  // The time report's hours are its own; only typed hours change here, and only an owner types them.
  // Typed hours or an exclusion on any run stay the owner's to change, even beside a run the time report splits.
  const editable = canChange && (person.source !== 'time-report' || !!person.typed)
  const exclude = async () => {
    setBusy(true)
    setError(null)
    try {
      const body: StaffHoursInput = { engagements: [], allHours: null, excluded: true }
      await api.put(`/staff/${person.staffId}/hours/${run.period}`, body)
      onSaved(await api.get<WorkspacePayrollRunDto>(`/workspace-payroll-match/${run.id}`))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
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
    <Modal title={`Allocation: ${person.name}, ${month}`} onClose={onClose}>
      <form onSubmit={save} className="grid gap-4">
        <p className="text-sm">
          Payroll data identifies no engagement for {person.name}&apos;s {money(person.amount)} pay,
          and they work on {names(person)}.{' '}
          {person.source === 'needed'
            ? 'Allocate it by their hours, or exclude it, before Save.'
            : person.source === 'typed'
              ? 'It is allocated by the hours below.'
              : person.source === 'excluded'
                ? 'It is excluded: none of it is charged to any grant.'
                : "It is allocated by the time report's hours by program, which this screen doesn't change."}
        </p>
        <details className="ss-help">
          <summary>
            <span className="ss-help-i">
              <Icon name="info" size={20} />
            </span>
            Explaining allocations
          </summary>
          <AllocationWhy inMatch />
        </details>
        <ErrorNote message={error} />
        {editable &&
          person.engagements.map((e) => (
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
        {editable && (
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
        )}
        {person.source !== 'time-report' && allHours > 0 && onThem > 0 && (
          <div className="text-sm" data-testid="hours-preview">
            <b>With these hours:</b>
            <ul className="mt-1 grid gap-0.5">
              {person.engagements.map((e) => {
                const h = num(hours[e.id] ?? '')
                // Hours and shares only: a run the time report covers keeps its own split, so dollars are Save's to show.
                return (
                  <li key={e.id}>
                    {e.name}: {h} of {allHours} hours, {(share(h) * 100).toFixed(2)}%
                  </li>
                )
              })}
              {onThem < allHours && (
                <li>Not charged to any grant: {(share(allHours - onThem) * 100).toFixed(2)}%</li>
              )}
            </ul>
            {onThem > allHours && (
              <p className="text-danger">
                The engagements&apos; hours are more than all hours worked.
              </p>
            )}
          </div>
        )}
        {person.source !== 'needed' && person.shares.length > 0 && (
          // Read only: the split as Save writes it, run by run (a run the time report covers keeps its hours).
          <div className="text-sm" data-testid="time-report-split">
            <b>
              {person.source === 'time-report'
                ? 'The split, from the time report\u2019s hours:'
                : 'The split as it stands:'}
            </b>
            <ul className="mt-1 grid gap-0.5">
              {person.shares.map((sh) => (
                <li key={sh.engagementId ?? 'none'}>
                  {sh.engagementId
                    ? (person.engagements.find((e) => e.id === sh.engagementId)?.name ??
                      'Another engagement')
                    : 'Not charged to any grant'}
                  : {person.amount ? ((sh.amount / person.amount) * 100).toFixed(2) : '0.00'}%,{' '}
                  {money(sh.amount)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" kind="ghost" onClick={onClose}>
            {editable ? 'Cancel' : 'Close'}
          </Button>
          {editable && person.source !== 'excluded' && (
            <Button type="button" kind="ghost" disabled={busy} onClick={exclude}>
              Exclude it (not grant-funded)
            </Button>
          )}
          {editable && (
            <Button type="submit" kind="navy" disabled={busy || bad}>
              {person.source === 'excluded' ? 'Allocate by these hours' : 'Allocate by hours'}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}
