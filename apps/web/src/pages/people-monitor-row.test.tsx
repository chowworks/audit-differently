import type { WorkspaceMemberDto } from '@ad/types'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { People } from './WorkspacePage'

vi.mock('@/hooks/useApi', () => ({ useApi: () => ({}), useLoad: () => ({}) }))

describe("a monitor's row on People (#237)", () => {
  it('keeps Change engagements beside remove, and offers no other role', () => {
    const monitor = {
      userId: 'u-1',
      displayName: 'Morgan',
      email: 'morgan@example.org',
      role: 'monitor',
      pending: false,
      engagements: [{ id: 'e1', name: 'Summer Youth' }],
    } as WorkspaceMemberDto
    const html = renderToString(
      <MemoryRouter>
        <People
          w={{ id: 'w1', name: 'Harbor Tech', canManage: true, members: [monitor], tagTypes: [] }}
          onChange={async () => undefined}
        />
      </MemoryRouter>
    )
    const actions = html.slice(html.indexOf('<td class="aud-num">'))
    expect(actions).toContain('Change engagements')
    expect(actions).toContain('remove')
    expect(html).not.toContain('Role of Morgan')
  })
})
