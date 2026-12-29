import type { ForecastResult } from '@ad/types'
import { Chip } from '@/components/ui'
import { periodLabel } from '@/lib/format'
import { chipMoney } from '@/lib/forecast'

/** A line's forecast in one chip (#97): when it runs out, how much it leaves, on track, or no spending. */

export function ForecastChip({ f, last }: { f: ForecastResult; last?: string }) {
  if (f.status === 'none') return <Chip tone="muted">No spending yet</Chip>
  if (f.status === 'over')
    return (
      <Chip tone="danger">
        {f.runsOut && f.runsOut === last && f.spent >= f.budget
          ? 'Over budget now'
          : `Runs out ${f.runsOut ? periodLabel(f.runsOut) : ''}`}
      </Chip>
    )
  if (f.status === 'under')
    return <Chip tone="warn">Set to underspend by {chipMoney(f.left ?? 0)}</Chip>
  return <Chip tone="ok">On track</Chip>
}
