import { describe, expect, it } from 'vitest'
import type { PayRow } from './workspace-reconcile'
import { rowOf } from './WorkspacePayrollSummary'

describe('the rows an action shows', () => {
  const pay = (state: string) => ({ kind: 'pay', tone: 'yellow', p: { state } }) as PayRow
  const staff = (tone: string) => ({ kind: 'staff', tone }) as PayRow
  it('are the ones it counts, not every row to look at', () => {
    expect(rowOf('guessed', pay('guessed'))).toBe(true)
    expect(rowOf('guessed', pay('unassigned'))).toBe(false)
    expect(rowOf('guessed', { kind: 'two' } as PayRow)).toBe(false)
    expect(rowOf('two', { kind: 'two' } as PayRow)).toBe(true)
    expect(rowOf('dropped', { kind: 'dropped' } as PayRow)).toBe(true)
    expect(rowOf('differ', { kind: 'run' } as PayRow)).toBe(true)
    expect(rowOf('staff', staff('yellow'))).toBe(true)
    expect(rowOf('staff', staff('green'))).toBe(false)
  })
})
