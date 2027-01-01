import { Logger } from '@nestjs/common'
import type { PrismaService } from '../prisma/prisma.service'
import { systemValues } from './system-settings.service'

const logger = new Logger('AiBudget')

type Mode = 'log' | 'enforce'

/**
 * Whether each daily AI budget (#254) stops a read or only records that it would have. Both start in log mode, until a
 * month-end closing has shown what a normal day is; then one at a time goes to 'enforce'. Before the first does, the
 * screens must say in plain words that the day's AI reading is used up.
 */
export const AI_BUDGET_MODE: { workspace: Mode; app: Mode } = { workspace: 'log', app: 'log' }

/**
 * Asked once right before each call to AI: counts it, and answers whether it may go. Every function that calls AI takes
 * one, so a new one can't be written without it. False means the caller goes on as if AI were off.
 */
export type AiGate = () => Promise<boolean>

/** The gate for AI reads made for `workspaceId`: its own budget for the day, and the whole app's. */
export function aiBudget(
  prisma: PrismaService,
  workspaceId: string,
  mode: { workspace: Mode; app: Mode } = AI_BUDGET_MODE
): AiGate {
  const enforcing = mode.workspace === 'enforce' || mode.app === 'enforce'
  return async () => {
    try {
      const values = await systemValues(prisma)
      const limits = {
        workspace: values['ai-reads-workspace-day'],
        app: values['ai-reads-app-day'],
      }
      const enforced = (k: 'workspace' | 'app') => (mode[k] === 'enforce' ? limits[k] : null)
      const [row] = await prisma.$queryRaw<
        { taken: boolean; workspaceReads: number; appReads: number }[]
      >`SELECT * FROM "ai_read_take"(${workspaceId}, ${enforced('workspace')}::int, ${enforced('app')}::int)`
      const reads = { workspace: row!.workspaceReads, app: row!.appReads }
      // The limit, the workspace's id and the count only: never a file, a person or anything read.
      for (const k of ['workspace', 'app'] as const) {
        const refused = !row!.taken && mode[k] === 'enforce' && reads[k] >= limits[k]
        if (refused || reads[k] > limits[k])
          logger.warn(
            `Daily AI budget (${k}, ${mode[k]}) ${refused ? 'used up' : 'passed'}: workspace ${workspaceId}, ${reads[k]} of ${limits[k]} reads`
          )
      }
      return row!.taken
    } catch (e) {
      // A count that fails never stops a read in log mode; once a budget is enforced, a read not counted is not sent.
      logger.error(`An AI read of workspace ${workspaceId} was not counted: ${(e as Error).name}`)
      return !enforcing
    }
  }
}
