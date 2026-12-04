import { BadRequestException } from '@nestjs/common'
import { AdminHighlightsController } from './admin-highlights.controller'
import { AdminReceiptsAddressesController } from './admin-receipts-addresses.controller'
import { AdminUsersController } from './admin-users.controller'

/** The message of the 400 that `run` throws. */
async function refusal(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException)
    return ((e as BadRequestException).getResponse() as { message: string }).message
  }
  throw new Error('the body was not refused')
}

/** The three admin tools' controllers, whose services must never be reached by a body of the wrong type. */
function controllers() {
  const callers = { loadAdmin: jest.fn().mockResolvedValue({}) }
  const highlights = { set: jest.fn().mockResolvedValue([]) }
  const addresses = { release: jest.fn().mockResolvedValue({}) }
  const users = { setRole: jest.fn().mockResolvedValue({}) }
  return {
    highlightsC: new AdminHighlightsController(highlights as never, callers as never),
    addressesC: new AdminReceiptsAddressesController(addresses as never, callers as never),
    usersC: new AdminUsersController(users as never),
    highlights,
    addresses,
    users,
  }
}

describe('admin tools request bodies (#107)', () => {
  it('never reads a body without a role as "remove this admin"', async () => {
    const { usersC, users } = controllers()
    // These used to reach the service as null: the person was removed as an admin.
    expect(await refusal(() => usersC.setRole('u-1', 'u-2', {}))).toBe('role is required')
    expect(await refusal(() => usersC.setRole('u-1', 'u-2', undefined))).toBe('role is required')
    expect(await refusal(() => usersC.setRole('u-1', 'u-2', { rol: 'admin' }))).toBe(
      'role is required'
    )
    expect(await refusal(() => usersC.setRole('u-1', 'u-2', { role: true }))).toBe(
      'role must be text'
    )
    expect(users.setRole).not.toHaveBeenCalled()
  })

  it('refuses a missing or wrong body on the other tools', async () => {
    const { highlightsC, addressesC, highlights, addresses } = controllers()
    expect(await refusal(() => highlightsC.set('u-1', 'timesheet', { fields: 'amount' }))).toBe(
      'fields must be a list of text'
    )
    expect(await refusal(() => highlightsC.set('u-1', 'timesheet', null))).toBe(
      'fields is required'
    )
    expect(
      await refusal(() => addressesC.release('u-1', 'a-1', { receivedSinceRemoval: '3' }))
    ).toBe('receivedSinceRemoval must be a number')
    expect(await refusal(() => addressesC.release('u-1', 'a-1', 'text'))).toBe(
      'The request body must be a JSON object. receivedSinceRemoval is required'
    )
    expect(highlights.set).not.toHaveBeenCalled()
    expect(addresses.release).not.toHaveBeenCalled()
  })

  it('passes a correct body on as it was sent', async () => {
    const { highlightsC, addressesC, usersC, highlights, addresses, users } = controllers()
    await usersC.setRole('u-1', 'u-2', { role: 'admin' })
    expect(users.setRole).toHaveBeenCalledWith('u-1', 'u-2', 'admin')
    // Removing an admin is said outright, as the page says it.
    await usersC.setRole('u-1', 'u-2', { role: null })
    expect(users.setRole).toHaveBeenLastCalledWith('u-1', 'u-2', null)
    await highlightsC.set('u-1', 'timesheet', { fields: ['amount', 'name'] })
    expect(highlights.set).toHaveBeenCalledWith({}, 'timesheet', ['amount', 'name'])
    await addressesC.release('u-1', 'a-1', { receivedSinceRemoval: 0 })
    expect(addresses.release).toHaveBeenCalledWith({}, 'a-1', 0)
  })
})
