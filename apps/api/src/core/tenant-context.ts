import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Who a request acts as. A request opens an empty context (TenantMiddleware); the guard that verifies the
 * caller fills it in with `identifyCaller` before anything else touches the database. Nothing outside a
 * request has a context, so background work must say what it acts as (`runAsSystem`). Phase 1's PrismaService
 * reads it to set the caller's id and workspaces on every query for row-level security.
 */
export interface TenantContext {
  userId?: string
  /** Sees every workspace: trusted background work. */
  allWorkspaces?: boolean
  /** Workspaces the caller is limited to when it is not a membership lookup. */
  fixedWorkspaceIds?: string[]
  /** The platform admin, on a route AdminGuard let through after checking the Clerk role: workspace level only. */
  admin?: boolean
  /** A request opening a shared link (#236): no person, the link's workspace, and the database refuses its writes. */
  sharedLinkId?: string
  /** A funder's monitor opening one engagement (#237): the database works out its workspace, or none. */
  monitor?: { userId: string; engagementId: string }
}

const store = new AsyncLocalStorage<TenantContext>()

export function tenantContext(): TenantContext | undefined {
  return store.getStore()
}

/** Opens a fresh, empty context for the work done inside `fn`. */
export function withTenantContext<T>(fn: () => T, initial: TenantContext = {}): T {
  return store.run({ ...initial }, fn)
}

/**
 * Says who the current request acts as. Call it as soon as a guard has verified the caller. A request is
 * always one person in their own workspaces: nothing a guard learns can widen that (runAsSystem is for
 * code that runs outside a request).
 */
export function identifyCaller(who: { userId: string }): void {
  const ctx = store.getStore()
  if (!ctx) return
  ctx.userId = who.userId
  ctx.allWorkspaces = false
  ctx.fixedWorkspaceIds = undefined
  ctx.admin = false
  ctx.sharedLinkId = undefined
  ctx.monitor = undefined
}

/**
 * Marks the current request as the platform admin's. Only AdminGuard calls it, after identifyCaller and after
 * Clerk's backend said the caller's role is admin. PrismaService then sets app.admin = 'on' beside the admin's own
 * user id and workspaces (migration 20261013000200): workspaces, memberships, users and suggestions, never records.
 */
export function identifyAdmin(): void {
  const ctx = store.getStore()
  if (!ctx?.userId) return
  ctx.admin = true
}

/** Runs `fn` seeing every workspace. For audited, trusted code paths only (jobs, webhooks, startup). */
export function runAsSystem<T>(fn: () => T): T {
  return store.run({ allWorkspaces: true }, fn)
}

/** Runs `fn` limited to one workspace, with no signed-in person. */
export function runAsWorkspace<T>(workspaceId: string, fn: () => T): T {
  return store.run({ fixedWorkspaceIds: [workspaceId] }, fn)
}

/**
 * Runs `fn` as the request that opens shared link `linkId` (#236): no person, the link's workspace only, and the
 * app.shared_link mark, under which the database refuses every write but the link's own accesses and access-log lines
 * (migration 20261222000100). What it answers is kept to the link's transactions by SharedViewService.
 */
export function runAsSharedLink<T>(workspaceId: string, linkId: string, fn: () => T): T {
  return store.run({ fixedWorkspaceIds: [workspaceId], sharedLinkId: linkId }, fn)
}

/**
 * Runs `fn` as the funder's monitor `userId` opening `engagementId` (#237): that engagement's workspace while an owner's
 * confirmation stands (worked out by the database on every query), no person's id, and the shared link's mark, under
 * which the database refuses every write but an access-log line and reads only that engagement's submitted months
 * (migration 20261231000900).
 */
export function runAsMonitor<T>(userId: string, engagementId: string, fn: () => T): T {
  return store.run({ monitor: { userId, engagementId } }, fn)
}
