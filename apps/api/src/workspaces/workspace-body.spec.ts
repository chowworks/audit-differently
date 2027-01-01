import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { AdminWorkspacesController } from './admin-workspaces.controller'
import { WorkspacesController } from './workspaces.controller'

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

/** Both controllers, over a service that must never be reached by a body of the wrong type. */
function controllers() {
  const workspaces = {
    create: jest.fn(),
    rename: jest.fn(),
    get: jest.fn(),
    adminGet: jest.fn(),
    setReadEmailedReceiptsWithAi: jest.fn(),
    setTagTypes: jest.fn(),
    setCustomFields: jest.fn(),
    setReceiptsAddress: jest.fn(),
    suggest: jest.fn(),
    addMember: jest.fn(),
    setRole: jest.fn(),
    setMonitorEngagements: jest.fn(),
  }
  const callers = {
    load: jest.fn().mockResolvedValue({}),
    loadAdmin: jest.fn().mockResolvedValue({}),
  }
  return {
    owner: new WorkspacesController(workspaces as never, callers as never),
    admin: new AdminWorkspacesController(workspaces as never, callers as never),
    workspaces,
  }
}

describe('workspace request bodies', () => {
  it('answers a suggestion sent as a number with a 400, not a 500', async () => {
    const { owner, workspaces } = controllers()
    expect(await refusal(() => owner.suggest('u', 'w-1', { text: 5 }))).toBe('text must be text')
    expect(workspaces.suggest).not.toHaveBeenCalled()
    // Left out: the service asks for it in plain words ("Say what to add"), as before.
    await owner.suggest('u', 'w-1', null)
    expect(workspaces.suggest).toHaveBeenCalledWith({}, 'w-1', '')
  })

  it("refuses every wrong type of a member in one message, on the owners' and the admin's route", async () => {
    const { owner, admin, workspaces } = controllers()
    const body = { email: 5, displayName: [], role: 3 }
    const message = 'email must be text. displayName must be text. role must be text'
    expect(await refusal(() => owner.addMember('u', 'w-1', body))).toBe(message)
    expect(await refusal(() => admin.addMember('u', 'w-1', body))).toBe(message)
    expect(workspaces.addMember).not.toHaveBeenCalled()
    // As the invite dialog sends it.
    await owner.addMember('u', 'w-1', {
      email: 'sam@example.org',
      displayName: '',
      role: 'bookkeeper',
    })
    expect(workspaces.addMember).toHaveBeenCalledWith({}, 'w-1', {
      email: 'sam@example.org',
      displayName: '',
      role: 'bookkeeper',
    })
  })

  it('passes confirmPersonal on monitor invites and engagement changes, refusing non-booleans', async () => {
    const { owner, workspaces } = controllers()
    expect(
      await refusal(() =>
        owner.addMember('u', 'w-1', {
          email: 'grants@example.org',
          role: 'monitor',
          engagementIds: ['e-1'],
          confirmPersonal: 'yes',
        })
      )
    ).toBe('confirmPersonal must be true or false')
    expect(
      await refusal(() =>
        owner.setMonitorEngagements('u', 'w-1', 'u-mon', {
          engagementIds: ['e-1'],
          confirmPersonal: 'yes',
        })
      )
    ).toBe('confirmPersonal must be true or false')
    expect(workspaces.addMember).not.toHaveBeenCalled()
    expect(workspaces.setMonitorEngagements).not.toHaveBeenCalled()
    await owner.addMember('u', 'w-1', {
      email: 'grants@example.org',
      role: 'monitor',
      engagementIds: ['e-1'],
      confirmPersonal: true,
    })
    expect(workspaces.addMember).toHaveBeenCalledWith({}, 'w-1', {
      email: 'grants@example.org',
      displayName: undefined,
      role: 'monitor',
      engagementIds: ['e-1'],
      confirmPersonal: true,
    })
    await owner.setMonitorEngagements('u', 'w-1', 'u-mon', {
      engagementIds: ['e-1'],
      confirmPersonal: true,
    })
    expect(workspaces.setMonitorEngagements).toHaveBeenCalledWith({}, 'w-1', 'u-mon', ['e-1'], true)
    await owner.setMonitorEngagements('u', 'w-1', 'u-mon', { engagementIds: ['e-1'] })
    expect(workspaces.setMonitorEngagements).toHaveBeenCalledWith(
      {},
      'w-1',
      'u-mon',
      ['e-1'],
      false
    )
  })

  it('refuses a role that is missing or not text, on both routes', async () => {
    const { owner, admin, workspaces } = controllers()
    expect(await refusal(() => owner.setRole('u', 'w-1', 'u-2', null))).toBe('role is required')
    expect(await refusal(() => admin.setRole('u', 'w-1', 'u-2', { role: 5 }))).toBe(
      'role must be text'
    )
    expect(workspaces.setRole).not.toHaveBeenCalled()
    await owner.setRole('u', 'w-1', 'u-2', { role: 'auditor' })
    expect(workspaces.setRole).toHaveBeenCalledWith({}, 'w-1', 'u-2', 'auditor')
  })

  it("refuses a new workspace's owner email or name that is not text", async () => {
    const { owner, workspaces } = controllers()
    expect(
      await refusal(() => owner.create('u', { name: 'Riverbend', ownerEmail: 5, ownerName: {} }))
    ).toBe('ownerEmail must be text. ownerName must be text')
    expect(workspaces.create).not.toHaveBeenCalled()
    await owner.create('u', { name: 'Riverbend', ownerEmail: 'dana@example.org', ownerName: '' })
    expect(workspaces.create).toHaveBeenCalledWith(
      {},
      {
        name: 'Riverbend',
        ownerEmail: 'dana@example.org',
        ownerName: '',
      }
    )
  })

  it('refuses a name that is not text on both rename routes', async () => {
    const { owner, admin, workspaces } = controllers()
    expect(await refusal(() => owner.rename('u', 'w-1', { name: 7 }))).toBe('name must be text')
    expect(await refusal(() => admin.rename('u', 'w-1', [1]))).toBe(
      'The request body must be a JSON object'
    )
    expect(workspaces.rename).not.toHaveBeenCalled()
  })

  it('saves only the lists sent, checks their types, and saves nothing for an empty body', async () => {
    const { owner, admin, workspaces } = controllers()
    // An empty body was a 500 (body.readEmailedReceiptsWithAi); now nothing is saved.
    await owner.setLists('u', 'w-1', null)
    expect(workspaces.setReadEmailedReceiptsWithAi).not.toHaveBeenCalled()
    expect(workspaces.setTagTypes).not.toHaveBeenCalled()
    expect(workspaces.setReceiptsAddress).not.toHaveBeenCalled()
    expect(
      await refusal(() =>
        owner.setLists('u', 'w-1', { readEmailedReceiptsWithAi: 'yes', receiptsAddress: 5 })
      )
    ).toBe('receiptsAddress must be text. readEmailedReceiptsWithAi must be true or false')
    await owner.setLists('u', 'w-1', { readEmailedReceiptsWithAi: true })
    expect(workspaces.setReadEmailedReceiptsWithAi).toHaveBeenCalledWith({}, 'w-1', true)
    // The tag types go to cleanTagTypes as sent.
    await admin.setLists('u', 'w-1', { tagTypes: [{ label: 'Funding source' }] })
    expect(workspaces.setTagTypes).toHaveBeenCalledWith({}, 'w-1', [{ label: 'Funding source' }])
    // The custom fields, the page's copy and the count it may clear go to the service as sent (#95).
    const fields = [{ key: 'region', label: 'Region' }]
    await owner.setLists('u', 'w-1', {
      customFields: fields,
      customFieldsBase: [],
      customFieldsClears: 0,
    })
    expect(workspaces.setCustomFields).toHaveBeenCalledWith({}, 'w-1', fields, [], 0)
    // The admin still may not set the receipts address.
    await expect(admin.setLists('u', 'w-1', { receiptsAddress: 'riverbend' })).rejects.toThrow(
      ForbiddenException
    )
  })

  it('checks rule-set request bodies (#14)', async () => {
    const { owner, workspaces } = controllers()
    expect(
      await refusal(() =>
        owner.suggest('u', 'w-1', { kind: 'rule-set', name: 7, links: 'https://ecfr.gov' })
      )
    ).toBe('name must be text. links must be a list of text')
    expect(workspaces.suggest).not.toHaveBeenCalled()
    await owner.suggest('u', 'w-1', {
      kind: 'rule-set',
      name: 'WIOA Local Policy',
      links: ['https://www.dol.gov/agencies/eta/wioa'],
    })
    expect(workspaces.suggest).toHaveBeenCalledWith({}, 'w-1', {
      kind: 'rule-set',
      name: 'WIOA Local Policy',
      links: ['https://www.dol.gov/agencies/eta/wioa'],
    })
  })

  it('names every problem of a rule set request at once, by field (#14)', async () => {
    const { owner, workspaces } = controllers()
    const res = async (body: unknown) => {
      try {
        await owner.suggest('u', 'w-1', body)
      } catch (e) {
        return (e as BadRequestException).getResponse() as {
          message: string
          problems: { field: string }[]
        }
      }
      throw new Error('the body was not refused')
    }
    const blank = await res({
      kind: 'rule-set',
      name: '  ',
      links: ['ftp://x.org', 'not a link', ' '],
    })
    expect(blank.message).toBe(
      'Name the rule set to add. Every link must be a web address (http:// or https://): ftp://x.org. Every link must be a web address (http:// or https://): not a link'
    )
    expect(blank.problems.map((p) => p.field)).toEqual(['name', 'links[0]', 'links[1]'])
    const long = await res({ kind: 'rule-set', name: 'x'.repeat(151), links: [] })
    expect(long.problems).toEqual([
      { field: 'name', message: 'Keep the rule set name under 150 characters' },
      { field: 'links', message: 'Add at least one link to the official document or guidelines' },
    ])
    const many = await res({
      kind: 'rule-set',
      name: 'Local policy',
      links: Array.from({ length: 11 }, (_, i) => `https://ecfr.gov/${i}`),
    })
    expect(many.problems).toEqual([{ field: 'links', message: 'At most 10 links per request' }])
    const wordy = await res({
      kind: 'rule-set',
      name: 'Local policy',
      links: Array.from({ length: 5 }, () => `https://ecfr.gov/${'a'.repeat(200)}`),
    })
    expect(wordy.problems).toEqual([
      { field: 'links', message: 'Keep the request under 1000 characters' },
    ])
    expect(workspaces.suggest).not.toHaveBeenCalled()
    // Trimmed, blank links left out.
    await owner.suggest('u', 'w-1', {
      kind: 'rule-set',
      name: ' Local policy ',
      links: [' https://ecfr.gov ', ''],
    })
    expect(workspaces.suggest).toHaveBeenCalledWith({}, 'w-1', {
      kind: 'rule-set',
      name: 'Local policy',
      links: ['https://ecfr.gov'],
    })
  })

  it('refuses a suggestion of an unknown kind rather than file it as a list suggestion', async () => {
    const { owner, workspaces } = controllers()
    expect(await refusal(() => owner.suggest('u', 'w-1', { kind: 'ruleset', text: 'WIOA' }))).toBe(
      'Choose what to suggest: an addition to the lists or a new rule set'
    )
    expect(workspaces.suggest).not.toHaveBeenCalled()
    await owner.suggest('u', 'w-1', { kind: 'list', text: 'a fund' })
    expect(workspaces.suggest).toHaveBeenCalledWith({}, 'w-1', 'a fund')
  })
})
