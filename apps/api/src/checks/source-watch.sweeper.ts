import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { SourceWatchService } from './source-watch.service'

/** How often sources due their weekly check are looked for. */
export const SOURCE_SWEEP_MS = 60 * 60_000
/** The first look after the API starts, so a new deploy does not wait an hour. */
const FIRST_SWEEP_MS = 60_000

/**
 * Runs the weekly check of the official sources (#228) inside the API: every hour it checks the ones not checked for
 * a week (`SourceWatchService.checkDue`, trusted work). Never two passes at once, and never under the tests.
 */
@Injectable()
export class SourceWatchSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SourceWatchSweeper.name)
  private timers: NodeJS.Timeout[] = []
  private busy = false

  constructor(private readonly watch: SourceWatchService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return
    this.timers = [
      setTimeout(() => void this.sweep(), FIRST_SWEEP_MS),
      setInterval(() => void this.sweep(), SOURCE_SWEEP_MS),
    ]
    for (const t of this.timers) t.unref()
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  async sweep(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await this.watch.checkDue()
    } catch (e) {
      this.logger.error(`The source watch stopped a pass: ${(e as Error).name}`)
    } finally {
      this.busy = false
    }
  }
}
