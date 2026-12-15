import type { ForecastResult } from '@ad/types'
import { Chip } from '@/components/ui'
import { money, periodLabel } from '@/lib/format'

/** A line's forecast in one chip (#97): when it runs out, how much it leaves, on track, or no spending. */
// Whole dollars on a chip, except under a dollar, where cents are all there is.
const chipMoney = (n: number) => (n >= 1 ? money(Math.round(n)).replace(/\.00$/, '') : money(n))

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
  if (f.status === 'under') return <Chip tone="warn">Underspends {f.leftPercent}%</Chip>
  if (f.status === 'leaves') return <Chip tone="muted">Leaves {chipMoney(f.left ?? 0)}</Chip>
  return <Chip tone="ok">On track</Chip>
}
