import { DEFAULT_MAX_FUNDERS } from '@ad/types'
import { maxFunders, SystemSettingsService } from './system-settings.service'
import { member } from './testing/callers'

/** The table as rows, newest first. */
function settings(values: number[] = []) {
  const rows = values.map((value, i) => ({
    value,
    changedByEmail: 'admin@example.org',
    changedAt: new Date(Date.UTC(2026, 11, 29 - i)),
  }))
  const prisma = {
    systemSetting: {
      findFirst: jest.fn(async () => rows[0] ?? null),
      findMany: jest.fn(async () => rows),
      create: jest.fn(async ({ data }: { data: { value: number; changedByEmail: string } }) => {
        rows.unshift({ ...data, changedAt: new Date(Date.UTC(2026, 11, 30)) })
      }),
    },
  }
  return { prisma, service: new SystemSettingsService(prisma as never) }
}

describe('the system settings (#96)', () => {
  const admin = { ...member('owner'), admin: true }

  it('starts at the default, and the newest save is in force', async () => {
    expect(await maxFunders(settings().prisma as never)).toBe(DEFAULT_MAX_FUNDERS)
    expect(await maxFunders(settings([4, 12]).prisma as never)).toBe(4)
  })

  it('keeps each change with who made it and what it was before', async () => {
    const { service, prisma } = settings()
    const saved = await service.setMaxFunders(admin, 15)
    expect(prisma.systemSetting.create).toHaveBeenCalledWith({
      data: {
        key: 'max-funders',
        value: 15,
        changedById: admin.userId,
        changedByEmail: admin.email,
      },
    })
    expect(saved).toMatchObject({ maxFunders: 15, history: [{ before: 10, after: 15 }] })
    await service.setMaxFunders(admin, 15)
    expect(prisma.systemSetting.create).toHaveBeenCalledTimes(1)
  })

  it.each([1, 51, 2.5, NaN])('refuses %s and keeps nothing', async (value) => {
    const { service, prisma } = settings()
    await expect(service.setMaxFunders(admin, value)).rejects.toThrow(
      'Enter a whole number of funders, 2 to 50'
    )
    expect(prisma.systemSetting.create).not.toHaveBeenCalled()
  })
})
