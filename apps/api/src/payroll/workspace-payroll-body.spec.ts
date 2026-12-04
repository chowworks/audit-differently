import { BadRequestException } from '@nestjs/common'
import { WorkspacePayrollController } from './workspace-payroll.controller'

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

/** A controller whose services must never be reached by a body of the wrong type. */
function controller() {
  const payroll = {
    setBookkeepersSeeStaffPayroll: jest.fn().mockResolvedValue({}),
    setProgramNames: jest.fn().mockResolvedValue({}),
    start: jest.fn().mockResolvedValue({}),
    linkLine: jest.fn().mockResolvedValue({}),
    markNotFunded: jest.fn().mockResolvedValue({}),
    add: jest.fn().mockResolvedValue({}),
    save: jest.fn().mockResolvedValue({}),
    // Runs the change at once, in a workspace whose engagement is e-1.
    afterAdding: jest.fn((_c, _r, change: (w: string) => Promise<void>) =>
      change('w-1').then(() => ({}))
    ),
    isEngagementOf: jest.fn().mockResolvedValue(true),
  }
  const callers = { load: jest.fn().mockResolvedValue({}) }
  const staff = {
    add: jest.fn().mockResolvedValue({ staff: [{ id: 's-1', name: 'Riley Example' }] }),
    assign: jest.fn().mockResolvedValue({ staff: [] }),
  }
  const engagements = { createParticipant: jest.fn().mockResolvedValue({}) }
  return {
    c: new WorkspacePayrollController(
      payroll as never,
      callers as never,
      staff as never,
      engagements as never
    ),
    payroll,
    staff,
    engagements,
  }
}

describe('workspace payroll request bodies (#107)', () => {
  it('answers a participant number sent as a number with a 400, not a 500', async () => {
    const { c, engagements } = controller()
    const body = { engagementId: 'e-1', participantId: 123, displayName: 'Riley Example' }
    expect(await refusal(() => c.addParticipant('u', 'run-1', body))).toBe(
      'participantId must be text'
    )
    expect(engagements.createParticipant).not.toHaveBeenCalled()
  })

  it('answers a save whose link is not an object with a 400, naming every problem', async () => {
    const { c, payroll } = controller()
    const body = {
      links: [null, { target: 'expense', id: 7, slot: 'bank', fileId: 'f-1' }],
      reopenReason: 3,
    }
    expect(await refusal(() => c.save('u', 'run-1', body))).toBe(
      'reopenReason must be text. links[0] must be an object. links[1].id must be text'
    )
    expect(payroll.save).not.toHaveBeenCalled()
  })

  it('refuses a missing or wrong body on each route', async () => {
    const { c, payroll, staff } = controller()
    expect(await refusal(() => c.setting('u', 'w-1', { bookkeepersSeeStaffPayroll: 'yes' }))).toBe(
      'bookkeepersSeeStaffPayroll must be true or false'
    )
    expect(await refusal(() => c.setProgramNames('u', 'w-1', { programs: 'Youth' }))).toBe(
      'programs must be a list'
    )
    expect(await refusal(() => c.setProgramNames('u', 'w-1', null))).toBe('programs is required')
    expect(await refusal(() => c.start('u', 'w-1', '2027-01', { mode: 1, expected: '4' }))).toBe(
      'mode must be text. expected must be a number'
    )
    expect(await refusal(() => c.link('u', 'w-1', 'l-1', { target: 'expense' }))).toBe(
      'id is required'
    )
    expect(await refusal(() => c.notFunded('u', 'w-1', 'l-1', { reason: ['x'] }))).toBe(
      'reason must be text'
    )
    expect(await refusal(() => c.add('u', 'run-1', [], { kinds: ['timesheet', 2] }))).toBe(
      'kinds must be text'
    )
    expect(
      await refusal(() => c.addStaff('u', 'run-1', { name: 'Riley', engagementIds: 'e-1' }))
    ).toBe('engagementIds must be a list of text')
    expect(await refusal(() => c.save('u', 'run-1', 'text'))).toBe(
      'The request body must be a JSON object'
    )
    for (const f of Object.values(payroll))
      if (f !== payroll.isEngagementOf) expect(f).not.toHaveBeenCalled()
    expect(staff.add).not.toHaveBeenCalled()
  })

  it('passes a correct body on as it was sent', async () => {
    const { c, payroll, staff, engagements } = controller()
    await c.setting('u', 'w-1', { bookkeepersSeeStaffPayroll: false })
    expect(payroll.setBookkeepersSeeStaffPayroll).toHaveBeenCalledWith({}, 'w-1', false)
    await c.start('u', 'w-1', '2027-01', { mode: 'replace', expected: 4 })
    expect(payroll.start).toHaveBeenCalledWith({}, 'w-1', '2027-01', {
      mode: 'replace',
      expected: 4,
    })
    // No body is Add files, as before.
    await c.start('u', 'w-1', '2027-01', undefined)
    expect(payroll.start).toHaveBeenLastCalledWith({}, 'w-1', '2027-01', {
      mode: undefined,
      expected: undefined,
    })
    // A blank mode and count are not sent, as before: Add files, or the service's own words for Replace all.
    await c.start('u', 'w-1', '2027-01', { mode: null, expected: null })
    expect(payroll.start).toHaveBeenLastCalledWith({}, 'w-1', '2027-01', {
      mode: undefined,
      expected: undefined,
    })
    // A form field sent once is text; sent per file, a list.
    await c.add('u', 'run-1', [], { kinds: 'timesheet' })
    expect(payroll.add).toHaveBeenCalledWith({}, 'run-1', [], ['timesheet'])
    await c.addStaff('u', 'run-1', { name: 'Riley Example', role: '', engagementIds: ['e-1'] })
    expect(staff.add).toHaveBeenCalledWith({}, 'w-1', {
      staff: [{ name: 'Riley Example', role: null }],
    })
    expect(staff.assign).toHaveBeenCalledWith({}, 's-1', 'e-1')
    await c.addParticipant('u', 'run-1', {
      engagementId: 'e-1',
      participantId: 'P-100',
      displayName: 'Jordan Example',
      tags: ['Funding source:Youth Workforce Fund'],
    })
    expect(engagements.createParticipant).toHaveBeenCalledWith({}, 'e-1', {
      participantId: 'P-100',
      displayName: 'Jordan Example',
      enrollmentStatus: undefined,
      tags: ['Funding source:Youth Workforce Fund'],
    })
    const link = { target: 'expense', id: 'x-1', slot: 'bank', fileId: 'f-1' }
    await c.save('u', 'run-1', { links: [link], reopenReason: 'Late timesheet' })
    expect(payroll.save).toHaveBeenCalledWith({}, 'run-1', {
      links: [link],
      reopenReason: 'Late timesheet',
    })
  })
})
