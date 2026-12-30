import { BadRequestException, Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import {
  EMAIL_PAGE_SETTINGS,
  INITIAL_SYSTEM_VALUES,
  SYSTEM_SETTINGS,
  SYSTEM_SETTING_KEYS,
  systemSettingProblem,
  type AdminHistoryEntry,
  type SystemSettingKey,
  type SystemSettingsDto,
  type SystemValues,
} from '@ad/types'
import { PrismaService } from '../prisma/prisma.service'
import type { Caller } from './caller'

type Db = Pick<Prisma.TransactionClient, 'systemSetting'>

/** One setting as a platform admin set it (its newest row), else as the app ships it. */
export async function systemValue(db: Db, key: SystemSettingKey): Promise<number> {
  const row = await db.systemSetting.findFirst({ where: { key }, orderBy: { changedAt: 'desc' } })
  return row?.value ?? SYSTEM_SETTINGS[key].initial
}

/** The most funders an award may have (#96). */
export const maxFunders = (db: Db) => systemValue(db, 'max-funders')

/** Every setting in force: each key's newest row, else as the app ships it. */
export async function systemValues(db: Db): Promise<SystemValues> {
  const rows = await db.systemSetting.findMany({
    distinct: ['key'],
    orderBy: [{ key: 'asc' }, { changedAt: 'desc' }],
  })
  const values = { ...INITIAL_SYSTEM_VALUES }
  for (const r of rows) if (r.key in values) values[r.key as SystemSettingKey] = r.value
  return values
}

/** How many saves the Admin change history reads. */
const HISTORY = 200

/**
 * The numbers that hold for every workspace, set by a platform admin in Admin tools → System settings (and Email
 * administration's own). Append-only (migrations 20261231000100 and ..0200): the rows are their own history, and the
 * newest per key is in force.
 */
@Injectable()
export class SystemSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every value in force, for any signed-in page that shows or checks one. */
  values(): Promise<SystemValues> {
    return systemValues(this.prisma)
  }

  async get(): Promise<SystemSettingsDto> {
    const rows = await this.prisma.systemSetting.findMany({
      distinct: ['key'],
      orderBy: [{ key: 'asc' }, { changedAt: 'desc' }],
    })
    const values = { ...INITIAL_SYSTEM_VALUES }
    const lastChange: SystemSettingsDto['lastChange'] = {}
    for (const r of rows) {
      if (!(r.key in values)) continue
      const key = r.key as SystemSettingKey
      values[key] = r.value
      lastChange[key] = { changedAt: r.changedAt.toISOString(), changedByEmail: r.changedByEmail }
    }
    return { values, lastChange }
  }

  /**
   * A platform admin saves the page, in their own name: each value that differs from the one in force is a new row, all
   * in one transaction, so a refused value saves nothing. Lowering a limit removes nothing: it holds from the next save.
   */
  async save(admin: Caller, changes: Partial<Record<string, unknown>>): Promise<SystemSettingsDto> {
    const unknown = Object.keys(changes).filter((k) => !(k in SYSTEM_SETTINGS))
    if (unknown.length) throw new BadRequestException(`Not a setting: ${unknown.join(', ')}`)
    await this.prisma.$transaction(async (tx) => {
      // One save at a time, so each checks the values the one before it committed (one may lower a limit another
      // relies on).
      await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext('system-settings'))`
      const now = await systemValues(tx)
      const next = { ...now, ...(changes as Partial<SystemValues>) }
      const problems = SYSTEM_SETTING_KEYS.filter((k) => k in changes).flatMap((k) => {
        const p = systemSettingProblem(k, next[k], next)
        return p ? [`${SYSTEM_SETTINGS[k].label}: ${p}`] : []
      })
      if (problems.length) throw new BadRequestException(problems.join('. '))
      // Stamped after the lock, later than every row saved, so the newest row is always the last save (the database's
      // own time is when the transaction began, which a save that waited on the lock would put first).
      const last = await tx.systemSetting.findFirst({ where: {}, orderBy: { changedAt: 'desc' } })
      const changedAt = new Date(Math.max(Date.now(), (last?.changedAt.getTime() ?? 0) + 1))
      for (const key of SYSTEM_SETTING_KEYS)
        if (key in changes && next[key] !== now[key])
          await tx.systemSetting.create({
            data: {
              key,
              value: next[key],
              changedAt,
              changedById: admin.userId,
              changedByEmail: admin.email,
            },
          })
    })
    return this.get()
  }

  /** Every save, newest first, as the Admin change history shows it: the setting, and its value before and after. */
  async history(limit = HISTORY): Promise<AdminHistoryEntry[]> {
    const rows = await this.prisma.systemSetting.findMany({
      orderBy: { changedAt: 'desc' },
      take: limit,
    })
    // The value before a save is the key's next older row; the oldest one read for a key looks further back.
    const entries: AdminHistoryEntry[] = []
    for (const [i, r] of rows.entries()) {
      if (!(r.key in SYSTEM_SETTINGS)) continue
      const key = r.key as SystemSettingKey
      const older = rows.slice(i + 1).find((o) => o.key === key)
      const before =
        older?.value ??
        (
          await this.prisma.systemSetting.findFirst({
            where: { key, changedAt: { lt: r.changedAt } },
            orderBy: { changedAt: 'desc' },
          })
        )?.value ??
        SYSTEM_SETTINGS[key].initial
      const s = SYSTEM_SETTINGS[key]
      entries.push({
        at: r.changedAt.toISOString(),
        byEmail: r.changedByEmail,
        area: EMAIL_PAGE_SETTINGS.includes(key) ? 'email' : 'settings',
        subject: s.label,
        changes: [`${before} → ${r.value} ${s.unit}`],
      })
    }
    return entries
  }
}
