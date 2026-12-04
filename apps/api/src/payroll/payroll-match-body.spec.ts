import { BadRequestException } from '@nestjs/common'
import { PayrollMatchController } from './payroll-match.controller'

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

/** A controller whose service must never be reached by a body of the wrong type. */
function controller() {
  const match = {
    start: jest.fn().mockResolvedValue({}),
    add: jest.fn().mockResolvedValue({}),
    save: jest.fn().mockResolvedValue({}),
  }
  const callers = { load: jest.fn().mockResolvedValue({}) }
  return { c: new PayrollMatchController(match as never, callers as never), match }
}

describe('payroll match request bodies (#107)', () => {
  it('refuses "Replace them" sent as text, which used to add the files instead', async () => {
    const { c, match } = controller()
    expect(await refusal(() => c.start('u', 'r-1', { replace: 'true' }))).toBe(
      'replace must be true or false'
    )
    expect(match.start).not.toHaveBeenCalled()
  })

  it('names every wrong link of a save in one message', async () => {
    const { c, match } = controller()
    const body = { links: [null, { target: 'expense', id: 7, slot: 'bank', fileId: ['f-1'] }] }
    expect(await refusal(() => c.save('u', 'run-1', body))).toBe(
      'links[0] must be an object. links[1].id must be text. links[1].fileId must be text'
    )
    expect(await refusal(() => c.save('u', 'run-1', { links: 'x' }))).toBe('links must be a list')
    expect(await refusal(() => c.add('u', 'run-1', [], { kinds: ['timesheet', 2] }))).toBe(
      'kinds must be text'
    )
    expect(await refusal(() => c.save('u', 'run-1', 'text'))).toBe(
      'The request body must be a JSON object'
    )
    for (const f of Object.values(match)) expect(f).not.toHaveBeenCalled()
  })

  it('passes a correct body on as it was sent', async () => {
    const { c, match } = controller()
    await c.start('u', 'r-1', { replace: true })
    expect(match.start).toHaveBeenCalledWith({}, 'r-1', true)
    // No body: add to the month's files, as before.
    await c.start('u', 'r-1', undefined)
    expect(match.start).toHaveBeenLastCalledWith({}, 'r-1', false)
    await c.add('u', 'run-1', [], { kinds: ['timesheet', 'pay-stub'] })
    expect(match.add).toHaveBeenCalledWith({}, 'run-1', [], ['timesheet', 'pay-stub'])
    const link = { target: 'wex', id: 'w-1', slot: 'paystub', fileId: 'f-1' }
    await c.save('u', 'run-1', { links: [link] })
    expect(match.save).toHaveBeenCalledWith({}, 'run-1', { links: [link] })
    await c.save('u', 'run-1', {})
    expect(match.save).toHaveBeenLastCalledWith({}, 'run-1', { links: [] })
  })
})
