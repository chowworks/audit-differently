import { Controller, ExecutionContext, Get, INestApplication, Logger } from '@nestjs/common'
import { UseGuards } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { Throttle, ThrottlerModule } from '@nestjs/throttler'
import { AuthenticatedGuard } from './authenticated.guard'
import { ClerkService } from './clerk.service'
import { AddressLimitGuard, PersonLimit, THROTTLERS } from './request-limits'
import { TermsService } from './terms.service'
import { PrismaService } from '../prisma/prisma.service'

@Controller('t')
@UseGuards(AuthenticatedGuard)
class TestController {
  @Get('tight')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  tight() {
    return 'ok'
  }
}

describe('request limits (#254)', () => {
  let app: INestApplication
  let url: string
  let warn: jest.SpyInstance
  // What a platform admin saved for each person's limit.
  let times: number

  beforeEach(async () => {
    times = 1
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(THROTTLERS)],
      controllers: [TestController],
      providers: [
        { provide: APP_GUARD, useClass: AddressLimitGuard },
        PersonLimit,
        AuthenticatedGuard,
        {
          provide: PrismaService,
          useValue: { systemSetting: { findFirst: async () => ({ value: times }) } },
        },
        // "Bearer ana" is ana; "Bearer bad" is nobody.
        {
          provide: ClerkService,
          useValue: { verifyBearerToken: async (t: string) => (t === 'bad' ? null : t) },
        },
        { provide: TermsService, useValue: { hasAccepted: async () => true } },
      ],
    }).compile()
    app = mod.createNestApplication()
    await app.listen(0, '127.0.0.1')
    url = `${await app.getUrl()}/t/tight`
  })
  afterEach(async () => {
    await app.close()
    jest.restoreAllMocks()
  })
  const get = async (who: string) =>
    (await fetch(url, { headers: { authorization: `Bearer ${who}` } })).status

  it('still refuses by address, and logs it once with no person or address', async () => {
    expect([await get('ana'), await get('ana'), await get('ben')]).toEqual([200, 200, 200])
    expect([await get('ben'), await get('ben')]).toEqual([429, 429])
    expect(warn.mock.calls).toEqual([
      ['Address limit refused on TestController.tight: 4 requests, limit 3'],
    ])
  })

  it('counts a token nobody verified against the address alone', async () => {
    const count = jest.spyOn(app.get(PersonLimit), 'count')
    expect([await get('bad'), await get('bad'), await get('bad'), await get('bad')]).toEqual([
      401, 401, 401, 429,
    ])
    expect(count).not.toHaveBeenCalled()
  })

  it('gives two people on one address separate allowances, and in log mode refuses neither', async () => {
    const limit = app.get(PersonLimit)
    const context = {
      getHandler: () => TestController.prototype.tight,
      getClass: () => TestController,
    } as unknown as ExecutionContext
    for (let i = 0; i < 3; i++) await limit.count(context, 'ana')
    for (let i = 0; i < 3; i++) await limit.count(context, 'ben')
    expect(warn).not.toHaveBeenCalled()
    await expect(limit.count(context, 'ana')).resolves.toBeUndefined()
    expect(warn.mock.calls).toEqual([
      ['Person limit passed (log only) on TestController.tight: 4 requests, limit 3'],
    ])
  })

  it("follows the admin's setting, with no code change", async () => {
    times = 2
    const limit = app.get(PersonLimit)
    const context = {
      getHandler: () => TestController.prototype.tight,
      getClass: () => TestController,
    } as unknown as ExecutionContext
    for (let i = 0; i < 6; i++) await limit.count(context, 'ana')
    expect(warn).not.toHaveBeenCalled()
    await limit.count(context, 'ana')
    expect(warn.mock.calls).toEqual([
      ['Person limit passed (log only) on TestController.tight: 7 requests, limit 6'],
    ])
  })
})
