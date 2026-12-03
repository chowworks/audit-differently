import { BadRequestException } from '@nestjs/common'
import { EngagementDeletionController, WorkspaceDeletionController } from './deletion.controller'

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

/** Both delete routes, whose service must never be reached by a body of the wrong type. */
function controllers() {
  const callers = { load: jest.fn().mockResolvedValue({}) }
  const deletion = {
    deleteEngagement: jest.fn().mockResolvedValue(undefined),
    deleteWorkspace: jest.fn().mockResolvedValue(undefined),
  }
  return {
    engagementC: new EngagementDeletionController(deletion as never, callers as never),
    workspaceC: new WorkspaceDeletionController(deletion as never, callers as never),
    deletion,
  }
}

describe('deletion request bodies (#107)', () => {
  it('names every field of the wrong type at once', async () => {
    const { engagementC, workspaceC, deletion } = controllers()
    // A number as the export's id used to read as "Download the full export for this first".
    expect(
      await refusal(() =>
        engagementC.remove('u-1', 'e-1', { deletionId: 5, confirmName: 'North', confirmPhrase: 1 })
      )
    ).toBe('confirmPhrase must be text. deletionId must be text')
    expect(await refusal(() => workspaceC.remove('u-1', 'w-1', 'DELETE'))).toBe(
      'The request body must be a JSON object'
    )
    expect(deletion.deleteEngagement).not.toHaveBeenCalled()
    expect(deletion.deleteWorkspace).not.toHaveBeenCalled()
  })

  it('passes the confirmation on as it was sent, leaving the words to the service', async () => {
    const { engagementC, workspaceC, deletion } = controllers()
    const confirm = { deletionId: 'd-1', confirmName: 'North Shore', confirmPhrase: 'DELETE' }
    await engagementC.remove('u-1', 'e-1', confirm)
    expect(deletion.deleteEngagement).toHaveBeenCalledWith({}, 'e-1', confirm)
    // A workspace with no documents is deleted with no export: no deletionId.
    await workspaceC.remove('u-1', 'w-1', { confirmName: 'Harbor', confirmPhrase: 'DELETE' })
    expect(deletion.deleteWorkspace).toHaveBeenCalledWith({}, 'w-1', {
      deletionId: undefined,
      confirmName: 'Harbor',
      confirmPhrase: 'DELETE',
    })
  })
})
