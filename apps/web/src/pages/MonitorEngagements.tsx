import { useState } from 'react'
import type { MonitorChoice, WorkspaceDetail, WorkspaceMemberDto } from '@ad/types'
import { MultiSelect } from '@/components/MultiSelect'
import { ShareWarning } from '@/components/ShareWarning'
import { Button, ConfirmTick, Empty, ErrorNote, Field, Modal } from '@/components/ui'
import { useApi, useLoad } from '@/hooks/useApi'

/** What an owner decides for a monitor (#237): the engagements, and that they mean to open them. */
export interface MonitorDraft {
  engagementIds: string[]
  confirmed: boolean
}

/** What is still missing, by field; both null once the owner may save. */
export const monitorProblems = (d: MonitorDraft) => ({
  engagements: d.engagementIds.length ? null : 'Choose at least one engagement',
  confirmed: d.confirmed ? null : 'Tick this to go on',
})

/** The awards whose funder contact is this address and are not chosen yet: suggested, never chosen for the owner. */
export const suggested = (choices: MonitorChoice[], email: string, chosen: string[]) => {
  const address = email.trim().toLowerCase()
  return choices.filter(
    (c) =>
      !!address &&
      c.contactEmails.some((e) => e.toLowerCase() === address) &&
      !chosen.includes(c.id)
  )
}

export function MonitorFields({
  choices,
  email,
  value,
  onChange,
  tried,
}: {
  choices: MonitorChoice[]
  email: string
  value: MonitorDraft
  onChange: (v: MonitorDraft) => void
  /** The owner tried to save: what is missing now shows. */
  tried: boolean
}) {
  const problems = monitorProblems(value)
  const offers = suggested(choices, email, value.engagementIds)
  // A different list of engagements is a different thing to agree to.
  const set = (engagementIds: string[]) => onChange({ engagementIds, confirmed: false })
  return (
    <>
      <div>
        <Field
          label="Engagements they may open"
          error={tried ? problems.engagements : null}
          required
        >
          <MultiSelect
            label="Engagements they may open"
            options={choices.map((c) => ({ value: c.id, label: c.name }))}
            value={value.engagementIds}
            onChange={set}
          />
        </Field>
        {offers.length > 0 && (
          <div className="mt-2 text-sm">
            <p className="mb-1">This email is the funder contact on:</p>
            <div className="flex flex-wrap gap-2">
              {offers.map((c) => (
                <Button
                  key={c.id}
                  kind="navy"
                  size="sm"
                  onClick={() => set([...value.engagementIds, c.id])}
                >
                  {`Add ${c.name}`}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
      <ShareWarning how="when they sign in">
        <li>
          <b>Only these engagements are shared:</b> every submitted month's form, signed copy,
          transactions and proof, with the budget and forecast. Never participants' eligibility
          records or enrollment forms.
        </li>
        <li>
          <b>They sign in with this email:</b> they can read and download, and change nothing.
        </li>
        <li>
          <b>Stop sharing any time:</b> Change engagements or remove, beside them on People.
        </li>
      </ShareWarning>
      <ConfirmTick
        checked={value.confirmed}
        onChange={(confirmed) => onChange({ ...value, confirmed })}
        error={tried ? problems.confirmed : null}
      >
        {`I confirm ${email.trim() || 'this person'} may see and download every submitted month of these engagements, now and later, with its transactions and their documents. Some are personal, such as pay stubs.`}
      </ConfirmTick>
    </>
  )
}

/** The engagements a monitor may open, changed by an owner. One taken away closes to them at once. */
export function MonitorEngagementsModal({
  workspaceId,
  member,
  onClose,
  onSaved,
}: {
  workspaceId: string
  member: WorkspaceMemberDto
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const api = useApi()
  const { data, error } = useLoad<MonitorChoice[]>(`/workspaces/${workspaceId}/monitor-choices`)
  const [draft, setDraft] = useState<MonitorDraft>({
    engagementIds: (member.engagements ?? []).map((e) => e.id),
    confirmed: false,
  })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setTried(true)
    if (Object.values(monitorProblems(draft)).some(Boolean)) return
    setBusy(true)
    setFailed(null)
    try {
      await api.put<WorkspaceDetail>(
        `/workspaces/${workspaceId}/members/${member.userId}/engagements`,
        { engagementIds: draft.engagementIds, confirmPersonal: draft.confirmed }
      )
      await onSaved()
      onClose()
    } catch (e) {
      setFailed((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`What ${member.displayName} monitors`} onClose={onClose}>
      <form onSubmit={save} className="grid gap-4">
        <ErrorNote message={error ?? failed} />
        {!data && !error && <Empty>Loading…</Empty>}
        {data && (
          <MonitorFields
            choices={data}
            email={member.email ?? ''}
            value={draft}
            onChange={setDraft}
            tried={tried}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy || !data}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  )
}
