import { isValidElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { PerId } from './Doors'

// Which workspace or engagement the address names.
const at = { id: 'w1' }
vi.mock('react-router-dom', async (real) => ({
  ...(await real<typeof import('react-router-dom')>()),
  useParams: () => at,
}))

describe('going from one workspace or engagement to another', () => {
  it('starts the page afresh', () => {
    const key = () => {
      const page = PerId({ children: 'Budgets' })
      return isValidElement(page) ? page.key : null
    }
    expect(key()).toBe('w1')
    at.id = 'w2'
    expect(key()).toBe('w2')
  })
})
