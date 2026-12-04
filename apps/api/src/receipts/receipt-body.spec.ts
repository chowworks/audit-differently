import { BadRequestException } from '@nestjs/common'
import { ReceiptsController } from './receipts.controller'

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
  const receipts = {
    upload: jest.fn().mockResolvedValue({}),
    edit: jest.fn().mockResolvedValue({}),
    match: jest.fn().mockResolvedValue({}),
    dismiss: jest.fn().mockResolvedValue({}),
  }
  const callers = { load: jest.fn().mockResolvedValue({}) }
  return { c: new ReceiptsController(receipts as never, callers as never), receipts }
}

describe('receipt request bodies (#107)', () => {
  it('answers a date sent as a list with a 400, not a 500', async () => {
    const { c, receipts } = controller()
    expect(await refusal(() => c.edit('u', 'd-1', { date: ['2027-01-05'] }))).toBe(
      'date must be text'
    )
    expect(receipts.edit).not.toHaveBeenCalled()
  })

  it('refuses every wrong type of a receipt in one message', async () => {
    const { c } = controller()
    expect(await refusal(() => c.edit('u', 'd-1', { amount: {}, date: 5, vendor: ['x'] }))).toBe(
      'amount must be a number. date must be text. vendor must be text'
    )
  })

  it('refuses a missing or wrong body on each route', async () => {
    const { c, receipts } = controller()
    expect(await refusal(() => c.upload('u', 'r-1', [], { kind: ['receipt', 'invoice'] }))).toBe(
      'kind must be text'
    )
    expect(await refusal(() => c.match('u', 'd-1', { expenseId: 2105 }))).toBe(
      'expenseId must be text'
    )
    expect(await refusal(() => c.match('u', 'd-1', null))).toBe('expenseId is required')
    expect(await refusal(() => c.dismiss('u', 'd-1', { dismissed: 'true' }))).toBe(
      'dismissed must be true or false'
    )
    expect(await refusal(() => c.edit('u', 'd-1', 'text'))).toBe(
      'The request body must be a JSON object'
    )
    for (const f of Object.values(receipts)) expect(f).not.toHaveBeenCalled()
  })

  it('passes a correct body on as it was sent', async () => {
    const { c, receipts } = controller()
    await c.upload('u', 'r-1', [], { kind: 'invoice', ai: 'true' })
    expect(receipts.upload).toHaveBeenCalledWith({}, 'r-1', [], 'invoice', true)
    // No form fields: a receipt, not read with AI, as before.
    await c.upload('u', 'r-1', [], undefined)
    expect(receipts.upload).toHaveBeenLastCalledWith({}, 'r-1', [], undefined, false)
    await c.edit('u', 'd-1', { amount: 42.5, date: '2027-01-05', vendor: 'Example Supply' })
    expect(receipts.edit).toHaveBeenCalledWith({}, 'd-1', {
      amount: 42.5,
      date: '2027-01-05',
      vendor: 'Example Supply',
    })
    await c.edit('u', 'd-1', { amount: null, date: null, vendor: null })
    expect(receipts.edit).toHaveBeenLastCalledWith({}, 'd-1', {
      amount: null,
      date: null,
      vendor: null,
    })
    await c.match('u', 'd-1', { expenseId: 'x-1' })
    expect(receipts.match).toHaveBeenCalledWith({}, 'd-1', 'x-1')
    await c.dismiss('u', 'd-1', { dismissed: false })
    expect(receipts.dismiss).toHaveBeenCalledWith({}, 'd-1', false)
  })
})
