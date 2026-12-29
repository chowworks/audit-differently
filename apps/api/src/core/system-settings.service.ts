import { BadRequestException, Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { DEFAULT_MAX_FUNDERS, MAX_FUNDERS_RANGE, type SystemSettingsDto } from '@ad/types'
import { PrismaService } from '../prisma/prisma.service'
import type { Caller } from './caller'

const MAX_FUNDERS_KEY = 'max-funders'
/** How many saves the history shows, newest first. */
const HISTORY = 100

/** The most funders an award may have, as a platform admin set it (#96). */
export async function maxFunders(
  db: Pick<Prisma.TransactionClient, 'systemSetting'>
): Promise<number> {
  const row = await db.systemSetting.findFirst({
    where: { key: MAX_FUNDERS_KEY },
    orderBy: { changedAt: 'desc' },
  })
  return row?.value ?? DEFAULT_MAX_FUNDERS
}

/**
 * The numbers that hold for every workspace, set by a platform admin in Admin tools → System settings. Append-only
 * (migration 20261231000100): the rows are their own history, and the newest per key is in force.
 */
@Injectable()
export class SystemSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<SystemSettingsDto> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: MAX_FUNDERS_KEY },
      orderBy: { changedAt: 'desc' },
      take: HISTORY + 1,
    })
    return {
      maxFunders: rows[0]?.value ?? DEFAULT_MAX_FUNDERS,
      history: rows.slice(0, HISTORY).map((row, i) => ({
        changedAt: row.changedAt.toISOString(),
        changedByEmail: row.changedByEmail,
        before: rows[i + 1]?.value ?? DEFAULT_MAX_FUNDERS,
        after: row.value,
      })),
    }
  }

  /** A platform admin sets the limit, in their own name. No award loses a funder: a lower one holds from the next save. */
  async setMaxFunders(admin: Caller, value: number): Promise<SystemSettingsDto> {
    const { min, max } = MAX_FUNDERS_RANGE
    if (!Number.isInteger(value) || value < min || value > max)
      throw new BadRequestException(`Enter a whole number of funders, ${min} to ${max}`)
    // The number already in force is no change, and adds nothing to the history.
    if (value !== (await maxFunders(this.prisma)))
      await this.prisma.systemSetting.create({
        data: {
          key: MAX_FUNDERS_KEY,
          value,
          changedById: admin.userId,
          changedByEmail: admin.email,
        },
      })
    return this.get()
  }
}
