import { BadRequestException } from '@nestjs/common'
import { PayrollController } from './payroll.controller'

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
  const payroll = {
    upload: jest.fn().mockResolvedValue({}),
    replace: jest.fn().mockResolvedValue({}),
    link: jest.fn().mockResolvedValue({}),
  }
  const callers = { load: jest.fn().mockResolvedValue({}) }
  return { c: new PayrollController(payroll as never, callers as never), payroll }
}

const box = { page: 1, x: 40, y: 310, width: 520, height: 14, text: 'ACH PAYROLL 1,234.56' }

describe('payroll proof request bodies (#107)', () => {
  it('names every wrong field of the bank line box in one message', async () => {
    const { c, payroll } = controller()
    const body = { documentId: 'd-1', mark: { page: '1', x: 40, y: null, width: 520, text: 7 } }
    expect(await refusal(() => c.link('u', 'expense', 'x-1', body))).toBe(
      'mark.page must be a number. mark.y must be a number. mark.height must be a number. mark.text must be text'
    )
    expect(payroll.link).not.toHaveBeenCalled()
  })

  it('refuses a missing or wrong body on each route', async () => {
    const { c, payroll } = controller()
    // A statement named by something that is not text was a misleading 404 ("No such document").
    expect(await refusal(() => c.link('u', 'expense', 'x-1', { documentId: 5, mark: box }))).toBe(
      'documentId must be text'
    )
    expect(await refusal(() => c.link('u', 'expense', 'x-1', { documentId: 'd-1' }))).toBe(
      'mark is required'
    )
    expect(
      await refusal(() => c.link('u', 'expense', 'x-1', { documentId: 'd-1', mark: [box] }))
    ).toBe('mark must be an object')
    // A file named by something that is not text was quietly left out of the replace.
    expect(await refusal(() => c.replace('u', 'r-1', { documentIds: ['d-1', 5] }))).toBe(
      'documentIds must be a list of text'
    )
    expect(await refusal(() => c.replace('u', 'r-1', null))).toBe('documentIds is required')
    expect(await refusal(() => c.upload('u', 'r-1', [], { kinds: ['timesheet', 2] }))).toBe(
      'kinds must be text'
    )
    for (const f of Object.values(payroll)) expect(f).not.toHaveBeenCalled()
  })

  it('passes a correct body on as it was sent', async () => {
    const { c, payroll } = controller()
    await c.link('u', 'expense', 'x-1', { documentId: 'd-1', mark: box })
    expect(payroll.link).toHaveBeenCalledWith({}, 'expense', 'x-1', {
      documentId: 'd-1',
      mark: box,
    })
    // A box drawn by hand has no text.
    const drawn = { page: 2, x: 1, y: 2, width: 3, height: 4 }
    await c.link('u', 'wex', 'w-1', { documentId: 'd-1', mark: drawn })
    expect(payroll.link).toHaveBeenLastCalledWith({}, 'wex', 'w-1', {
      documentId: 'd-1',
      mark: drawn,
    })
    await c.replace('u', 'r-1', { documentIds: ['d-1', 'd-2'] })
    expect(payroll.replace).toHaveBeenCalledWith({}, 'r-1', ['d-1', 'd-2'])
    // A form field sent once is text; sent per file, a list.
    await c.upload('u', 'r-1', [], { kinds: 'timesheet' })
    expect(payroll.upload).toHaveBeenCalledWith({}, 'r-1', [], ['timesheet'])
  })
})
