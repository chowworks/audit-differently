import { useState } from 'react'
import { blankFunder, sameFunders, type AwardFunder, type EngagementDetail } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote, Modal } from '@/components/ui'
import { FundersField, fixLine, funderFieldNames } from '@/components/Funders'
import { money } from '@/lib/format'

/** Edit funders (#96): the award's funders alone, without the rest of the engagement's details. */
export function FundersModal({
  engagement: c,
  onClose,
  onSaved,
}: {
  engagement: EngagementDetail
  onClose: () => void
  /** Gets the engagement as saved, so the page shows it without fetching it again. */
  onSaved: (saved: EngagementDetail) => void
}) {
  const api = useApi()
  const [funders, setFunders] = useState<AwardFunder[]>(
    c.funders.length ? c.funders : [blankFunder('funder-1')]
  )
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const award = c.awardAmount || null
  // Funders left as they were are not checked: an old award's may break a rule made since.
  const toFix = sameFunders(funders, c.funders) ? [] : funderFieldNames(funders, award)
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (toFix.length) {
      setShowErrors(true)
      setError(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      onSaved(await api.patch<EngagementDetail>(`/engagements/${c.id}`, { funders }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Funders of ${c.name}`} onClose={onClose} wide>
      <form onSubmit={save} className="grid gap-3">
        <ErrorNote message={showErrors && toFix.length ? fixLine(toFix) : error} />
        <p className="text-sm text-soft">
          {award == null
            ? 'Add the award amount under Edit details to enter amounts.'
            : `Award amount ${money(award)}`}
        </p>
        {/* The field spans both columns of the Details form; here, without this block, it would make a second one. */}
        <div>
          <FundersField
            funders={funders}
            onChange={setFunders}
            awardAmount={award}
            awardNumber={c.number ?? ''}
            indirectTerms={c.indirectTerms ?? ''}
            maxFunders={c.maxFunders}
            showErrors={showErrors && toFix.length > 0}
          />
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" kind="navy" disabled={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  )
}
