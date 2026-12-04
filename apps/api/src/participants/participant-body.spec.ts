import { BadRequestException } from '@nestjs/common'
import { ParticipantsController } from './participants.controller'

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
  const participants = {
    update: jest.fn().mockResolvedValue({}),
    setTags: jest.fn().mockResolvedValue({}),
    attach: jest.fn().mockResolvedValue('d-1'),
  }
  const callers = { load: jest.fn().mockResolvedValue({}) }
  return { c: new ParticipantsController(participants as never, callers as never), participants }
}

describe('participant request bodies (#107)', () => {
  it('answers a file attached with no body with a 400, not a 500', async () => {
    const { c, participants } = controller()
    expect(await refusal(() => c.attach('u', 'p-1', undefined))).toBe(
      'documentId is required. purpose is required'
    )
    expect(await refusal(() => c.attach('u', 'p-1', { documentId: 5, purpose: {} }))).toBe(
      'documentId must be text. purpose must be text'
    )
    expect(participants.attach).not.toHaveBeenCalled()
  })

  it('refuses every wrong type of a correction in one message, naming fields, never values', async () => {
    const { c, participants } = controller()
    expect(
      await refusal(() => c.update('u', 'p-1', { participantId: 123, displayName: null }))
    ).toBe('participantId must be text. displayName must be text')
    expect(await refusal(() => c.setTags('u', 'p-1', { tags: 'Funding source:Youth' }))).toBe(
      'tags must be a list of text'
    )
    expect(await refusal(() => c.update('u', 'p-1', 'text'))).toBe(
      'The request body must be a JSON object'
    )
    expect(participants.update).not.toHaveBeenCalled()
    expect(participants.setTags).not.toHaveBeenCalled()
  })

  it('passes a correct body on as it was sent', async () => {
    const { c, participants } = controller()
    // Only the fields sent: one left out is unchanged.
    await c.update('u', 'p-1', { displayName: 'Riley Example' })
    expect(participants.update).toHaveBeenCalledWith({}, 'p-1', { displayName: 'Riley Example' })
    await c.setTags('u', 'p-1', { tags: [] })
    expect(participants.setTags).toHaveBeenCalledWith({}, 'p-1', [])
    // Left out: the service answers with its own words ("send [] to clear them").
    await c.setTags('u', 'p-1', {})
    expect(participants.setTags).toHaveBeenLastCalledWith({}, 'p-1', undefined)
    await c.attach('u', 'p-1', { documentId: 'd-1', purpose: 'proof-of-age' })
    expect(participants.attach).toHaveBeenCalledWith({}, 'p-1', 'proof-of-age', 'd-1')
  })
})
