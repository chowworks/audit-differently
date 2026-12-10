import 'reflect-metadata'
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
  RequestMethod,
} from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'
import { AppModule } from '../app.module'
import { AdminGuard } from '../auth/admin.guard'
import { AuthenticatedGuard } from '../auth/authenticated.guard'

type Ctor = { new (...args: never[]): unknown; prototype: Record<string, unknown> }

/** The controllers reachable from AppModule through its imports (as route-gates.spec.ts reads them). */
function controllersOf(mod: Ctor, seen = new Set<Ctor>()): Ctor[] {
  if (seen.has(mod)) return []
  seen.add(mod)
  const own = (Reflect.getMetadata('controllers', mod) ?? []) as Ctor[]
  const imports = (Reflect.getMetadata('imports', mod) ?? []) as Ctor[]
  return [...own, ...imports.flatMap((m) => controllersOf(m, seen))]
}

const WRITES = [RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH]

/** Every POST, PUT and PATCH route, with its path parameters filled in. */
function writeRoutes(controllers: Ctor[]): { method: string; path: string }[] {
  const out: { method: string; path: string }[] = []
  for (const ctrl of controllers) {
    const base = (Reflect.getMetadata(PATH_METADATA, ctrl) as string | undefined) ?? ''
    for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
      const handler = ctrl.prototype[name]
      if (typeof handler !== 'function' || name === 'constructor') continue
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined
      if (method === undefined || !WRITES.includes(method)) continue
      const own = (Reflect.getMetadata(PATH_METADATA, handler) as string | undefined) ?? ''
      const path = ['api', base, own]
        .map((p) => p.replace(/^\/+|\/+$/g, ''))
        .filter(Boolean)
        .join('/')
        .replace(/:\w+/g, 'x1')
      out.push({ method: RequestMethod[method], path: `/${path}` })
    }
  }
  return out
}

/** Signed in as anyone, admin included: this spec is about the body, not the gate (route-gates.spec.ts). */
@Injectable()
class SignedIn implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    ctx.switchToHttp().getRequest<{ userId?: string }>().userId = 'u1'
    return true
  }
}

/** Any service: every property is another stand-in, every call answers `{}`, and it reads as '' where text is needed. */
const standIn = (): unknown =>
  new Proxy(function () {}, {
    get: (_t, key) =>
      key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : standIn(),
    apply: () => Promise.resolve({}),
  })

/**
 * A request with no body, or an empty one, is the caller's mistake: every write route answers it below 500 (#155),
 * never as a TypeError from reading a field of a body that isn't there. Each route runs end to end over HTTP on its
 * real controller and body reader, with the services stood in, so this covers the request's own handling only.
 */
describe('write routes with no request body (#155)', () => {
  const controllers = controllersOf(AppModule as unknown as Ctor)
  const routes = writeRoutes(controllers)
  let app: INestApplication
  let base: string

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ controllers })
      .useMocker(() => standIn())
      .overrideGuard(AuthenticatedGuard)
      .useClass(SignedIn)
      .overrideGuard(AdminGuard)
      .useClass(SignedIn)
      .compile()
    app = mod.createNestApplication({ logger: false })
    app.setGlobalPrefix('api')
    await app.listen(0)
    base = (await app.getUrl()).replace('[::1]', 'localhost')
  })
  afterAll(async () => app.close())

  it('finds the write routes', () => {
    expect(routes.length).toBeGreaterThan(50)
  })

  const sends: [string, RequestInit][] = [
    ['no body', {}],
    ['an empty JSON body', { headers: { 'content-type': 'application/json' }, body: '' }],
  ]
  it.each(sends)(
    'answers %s below 500 on every write route',
    async (_what, init) => {
      const failed: string[] = []
      for (const { method, path } of routes) {
        const r = await fetch(`${base}${path}`, { ...init, method })
        if (r.status >= 500) failed.push(`${method} ${path}: ${r.status}`)
      }
      expect(failed).toEqual([])
    },
    60_000
  )
})
