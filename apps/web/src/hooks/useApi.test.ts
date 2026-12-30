import { describe, expect, it } from 'vitest'
import { answerFor } from './useApi'

describe('what an address answered', () => {
  const answer = { path: '/workspaces/w1', data: 'Harbor Tech', error: null, status: null }
  it('shows for its own address', () => {
    expect(answerFor(answer, '/workspaces/w1')).toBe(answer)
  })
  it('is none for another address, for no address, and before anything is loaded', () => {
    expect(answerFor(answer, '/workspaces/w2')).toBeNull()
    expect(answerFor(answer, null)).toBeNull()
    expect(answerFor(null, null)).toBeNull()
  })
})
