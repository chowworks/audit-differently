import { BadRequestException } from '@nestjs/common'
import { ExpensesController } from './expenses.controller'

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
  const expenses = {
    moveFile: jest.fn(),
    moveEmailed: jest.fn(),
    renameFile: jest.fn(),
    addReceipts: jest.fn(),
    setBill: jest.fn(),
    setPayment: jest.fn(),
  }
  const caller = { id: 'u' }
  const callers = { load: jest.fn().mockResolvedValue(caller) }
  return { c: new ExpensesController(expenses as never, callers as never), expenses, caller }
}

const line = { documentId: 'd-1', page: 2, text: '11/03 ACME SUPPLY 120.00' }

describe('expenses request bodies (issue #107)', () => {
  it('refuses a wrong type on each route, and never reaches the service', async () => {
    const { c, expenses } = controller()
    expect(await refusal(() => c.moveFile('u', 'w', '2026-11', 'd', { to: 3 }))).toBe(
      'to must be text'
    )
    expect(await refusal(() => c.moveEmailed('u', 'w', 'i', 'd', { to: ['receipt'] }))).toBe(
      'to must be text'
    )
    expect(await refusal(() => c.renameFile('u', 'w', '2026-11', 'd', { name: 7 }))).toBe(
      'name must be text'
    )
    expect(
      await refusal(() => c.addReceipts('u', 'w', '2026-11', [], { transactionId: ['t-1', 't-2'] }))
    ).toBe('transactionId must be text')
    expect(
      await refusal(() => c.setBill('u', 'w', { period: '2026-11', transactionId: 2105 }))
    ).toBe('transactionId must be text')
    expect(
      await refusal(() =>
        c.setPayment('u', 'w', { period: '2026-11', transactionId: 't', payment: 'x' })
      )
    ).toBe('payment must be an object')
    expect(await refusal(() => c.setBill('u', 'w', 'text'))).toBe(
      'The request body must be a JSON object'
    )
    for (const fn of Object.values(expenses)) expect(fn).not.toHaveBeenCalled()
  })

  it('names every wrong type of a bill in one message', async () => {
    const { c, expenses } = controller()
    const body = { period: 202611, transactionId: 't-1', documentId: 5, dropped: 'yes' }
    expect(await refusal(() => c.setBill('u', 'w', body))).toBe(
      'period must be text. documentId must be text. dropped must be true or false'
    )
    expect(expenses.setBill).not.toHaveBeenCalled()
  })

  it('names every wrong type inside a payment line in one message', async () => {
    const { c, expenses } = controller()
    const body = { period: '2026-11', transactionId: 't-1', payment: { documentId: 1, page: '2' } }
    expect(await refusal(() => c.setPayment('u', 'w', body))).toBe(
      'payment.documentId must be text. payment.page must be a number. payment.text must be text'
    )
    expect(expenses.setPayment).not.toHaveBeenCalled()
  })

  it('passes the bodies the web app sends to the service unchanged', async () => {
    const { c, expenses, caller } = controller()
    await c.moveFile('u', 'w', '2026-11', 'd', { to: 'receipt' })
    expect(expenses.moveFile).toHaveBeenCalledWith(caller, 'w', '2026-11', 'd', 'receipt')
    await c.moveEmailed('u', 'w', 'i', 'd', { to: 'timesheet' })
    expect(expenses.moveEmailed).toHaveBeenCalledWith(caller, 'w', 'i', 'd', 'timesheet')
    await c.renameFile('u', 'w', '2026-11', 'd', { name: 'March register' })
    expect(expenses.renameFile).toHaveBeenCalledWith(caller, 'w', '2026-11', 'd', 'March register')
    await c.addReceipts('u', 'w', '2026-11', [], { transactionId: 't-1' })
    expect(expenses.addReceipts).toHaveBeenCalledWith(caller, 'w', '2026-11', [], 't-1')

    const keep = { period: '2026-11', transactionId: 't-1', documentId: 'd-1', dropped: false }
    await c.setBill('u', 'w', keep)
    expect(expenses.setBill).toHaveBeenLastCalledWith(caller, 'w', keep)
    const drop = { period: '2026-11', transactionId: 't-1', documentId: null, dropped: true }
    await c.setBill('u', 'w', drop)
    expect(expenses.setBill).toHaveBeenLastCalledWith(caller, 'w', drop)

    const pay = { period: '2026-11', transactionId: 't-1', payment: line }
    await c.setPayment('u', 'w', pay)
    expect(expenses.setPayment).toHaveBeenLastCalledWith(caller, 'w', pay)
    const again = { period: '2026-11', transactionId: 't-1', payment: null }
    await c.setPayment('u', 'w', again)
    expect(expenses.setPayment).toHaveBeenLastCalledWith(caller, 'w', again)
  })

  it('lets a missing field through, so the service asks for it in plain words', async () => {
    const { c, expenses, caller } = controller()
    await c.moveFile('u', 'w', '2026-11', 'd', {})
    expect(expenses.moveFile).toHaveBeenCalledWith(caller, 'w', '2026-11', 'd', undefined)
    await c.renameFile('u', 'w', '2026-11', 'd', {})
    expect(expenses.renameFile).toHaveBeenCalledWith(caller, 'w', '2026-11', 'd', undefined)
    // A receipts upload for the month's bills sends no transactionId.
    await c.addReceipts('u', 'w', '2026-11', [], {})
    expect(expenses.addReceipts).toHaveBeenCalledWith(caller, 'w', '2026-11', [], undefined)
    await c.setBill('u', 'w', {})
    expect(expenses.setBill).toHaveBeenCalledWith(caller, 'w', {})
    await c.setPayment('u', 'w', { period: '2026-11', transactionId: 't-1' })
    expect(expenses.setPayment).toHaveBeenCalledWith(caller, 'w', {
      period: '2026-11',
      transactionId: 't-1',
      payment: null,
    })
  })
})
