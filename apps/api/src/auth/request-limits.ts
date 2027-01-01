import { ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import {
  ThrottlerGuard,
  ThrottlerStorage,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
} from '@nestjs/throttler'
import { SYSTEM_SETTINGS } from '@ad/types'
import { systemValue } from '../core/system-settings.service'
import { PrismaService } from '../prisma/prisma.service'

/** 120 requests a minute on every route; uploads, signed links and sign-in bootstrap are tighter (@Throttle). */
export const DEFAULT_LIMIT = { name: 'default', ttl: 60_000, limit: 120 }
export const THROTTLERS: ThrottlerModuleOptions = [DEFAULT_LIMIT]

const routeOf = (context: ExecutionContext) =>
  `${context.getClass().name}.${context.getHandler().name}`

/** Logs a limit passed at most once a minute for each route, so a burst of requests is one line. */
class LimitLog {
  private readonly logger = new Logger('RequestLimits')
  private readonly lastAt = new Map<string, number>()

  passed(what: string, route: string, limit: number, count: number) {
    const now = Date.now()
    if (now - (this.lastAt.get(route) ?? Number.NEGATIVE_INFINITY) < 60_000) return
    this.lastAt.set(route, now)
    // The route, the limit and the count only: never an address or a person.
    this.logger.warn(`${what} on ${route}: ${count} requests, limit ${limit}`)
  }
}

/**
 * The limit that applies today, by network address, before anyone is known. It also logs when it refuses, which is how
 * often people sharing one address run out together (#254).
 */
@Injectable()
export class AddressLimitGuard extends ThrottlerGuard {
  private readonly log = new LimitLog()

  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail
  ): Promise<void> {
    this.log.passed('Address limit refused', routeOf(context), detail.limit, detail.totalHits)
    return super.throwThrottlingException(context, detail)
  }
}

/**
 * Counts a signed-in person's requests on each route against the route's own limit, times the "person-limit-times"
 * system setting (#254). Log mode: it refuses nothing, and the address limit still applies. AuthenticatedGuard calls it after the token is verified, so a token nobody
 * verified never chooses whose count goes up.
 */
@Injectable()
export class PersonLimit {
  private readonly log = new LimitLog()
  private times: number = SYSTEM_SETTINGS['person-limit-times'].initial
  private readAt = Number.NEGATIVE_INFINITY

  constructor(
    @Inject(ThrottlerStorage) private readonly storage: ThrottlerStorage,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService
  ) {}

  /** The setting, read at most once a minute. A read that fails keeps the last value: counting never fails a request. */
  private async multiple(): Promise<number> {
    if (Date.now() - this.readAt >= 60_000) {
      this.readAt = Date.now()
      try {
        this.times = await systemValue(this.prisma, 'person-limit-times')
      } catch (e) {
        new Logger('RequestLimits').error(`The person limit was not read: ${(e as Error).name}`)
      }
    }
    return this.times
  }

  async count(context: ExecutionContext, userId: string): Promise<void> {
    // What @Throttle({ default: ... }) keeps on the handler; every one in this app is a plain number.
    const own = (key: string) =>
      this.reflector.getAllAndOverride<number | undefined>(`${key}${DEFAULT_LIMIT.name}`, [
        context.getHandler(),
        context.getClass(),
      ])
    const limit = (own('THROTTLER:LIMIT') ?? DEFAULT_LIMIT.limit) * (await this.multiple())
    const ttl = own('THROTTLER:TTL') ?? DEFAULT_LIMIT.ttl
    const route = routeOf(context)
    const hit = await this.storage.increment(`person:${route}:${userId}`, ttl, limit, ttl, 'person')
    if (hit.isBlocked)
      this.log.passed('Person limit passed (log only)', route, limit, hit.totalHits)
  }
}
