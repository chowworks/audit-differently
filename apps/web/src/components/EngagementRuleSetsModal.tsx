import { useState } from 'react'
import type { EngagementDetail } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { RuleSetSource } from '@/components/RuleSetsField'
import { Button, ErrorNote, Modal } from '@/components/ui'

/**
 * An engagement's Edit rule sets (owner's feedback on #245): the workspace's defaults, or its own list. Its own dialog,
 * apart from Details, since few engagements differ from the defaults. Saving checks its months again.
 */
export function EngagementRuleSetsModal({
  engagement: c,
  onClose,
  onSaved,
}: {
  engagement: EngagementDetail
  onClose: () => void
  onSaved: (saved: EngagementDetail) => void
}) {
  const api = useApi()
  const [own, setOwn] = useState(c.ownRuleSets)
  // Its own list only when it keeps one: choosing "Its own rule sets" then starts from the defaults.
  const [list, setList] = useState(c.ownRuleSets ? c.ruleSets : [])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join()
  const unchanged = own === c.ownRuleSets && (!own || same(list, c.ruleSets))

  const save = async () => {
    if (unchanged) return onClose()
    setBusy(true)
    setError(null)
    try {
      onSaved(
        await api.patch<EngagementDetail>(`/engagements/${c.id}`, {
          ownRuleSets: own,
          ruleSets: own ? list : [],
        })
      )
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title={`Rule sets for ${c.name}`} onClose={onClose}>
      <ErrorNote message={error} />
      <RuleSetSource
        ruleSets={list}
        onRuleSets={setList}
        ownRuleSets={own}
        onOwnRuleSets={setOwn}
        workspaceRuleSets={c.workspaceRuleSets}
        disabled={busy}
      />
      {!unchanged && (
        <p className="mt-4 text-sm text-soft">
          Saving checks every month of this engagement again. No month goes back to draft.
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button kind="navy" onClick={save} disabled={busy}>
          Save
        </Button>
      </div>
    </Modal>
  )
}
