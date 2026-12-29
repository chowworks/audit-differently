import { isValidElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceHome, WorkspaceTabPage } from './Doors'

// Which workspace the address names.
const at = { id: 'w1' }
vi.mock('react-router-dom', async (real) => ({
  ...(await real<typeof import('react-router-dom')>()),
  useParams: () => at,
  useSearchParams: () => [new URLSearchParams()],
}))
vi.mock('@/auth/memberships', () => ({
  useMemberships: () => ['w1', 'w2'].map((workspaceId) => ({ workspaceId, role: 'owner' })),
}))
vi.mock('./NavData', () => ({ useNav: () => ({ engagements: [], error: null }) }))

const keyOf = (page: unknown) => (isValidElement(page) ? page.key : null)

describe('going from one workspace to another', () => {
  it("starts the page afresh, so it never shows the last workspace's records", () => {
    const pages = () => [keyOf(WorkspaceTabPage({ children: 'Budgets' })), keyOf(WorkspaceHome())]
    at.id = 'w1'
    expect(pages()).toEqual(['w1', 'w1'])
    at.id = 'w2'
    expect(pages()).toEqual(['w2', 'w2'])
  })
})
