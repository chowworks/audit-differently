import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  WRITE_ROLES,
  DEFAULT_TAG_TYPES,
  PAYROLL_BUDGET_KINDS,
  WORKSPACE_SETUP_ITEMS,
  type WorkspaceSetupItem,
  MEMBER_ROLES,
  ROLES,
  ROLE_LABELS,
  storedFunders,
  RECEIPTS_ADDRESS_PATTERN,
  retentionError,
  retentionOf,
  retentionWords,
  type ActivityEntry,
  type AdminWorkspaceDetail,
  type AdminWorkspaceDto,
  type CreateWorkspaceRequest,
  type CustomField,
  type TagValue,
  type LoggedChange,
  type MonitorChoice,
  type Role,
  type SuggestionDto,
  type TagTarget,
  type TagUses,
  type WorkspaceDetail,
  type WorkspaceDto,
  type WorkspaceMemberDto,
} from '@ad/types'
import { ClerkService } from '../auth/clerk.service'
import { AccessLogService } from '../core/access-log.service'
import { allow, staffName, workspaceRole, type Caller } from '../core/caller'
import { changesOf, type Fields } from '../core/changes'
import { systemValue } from '../core/system-settings.service'
import { runAsSystem } from '../core/tenant-context'
import { aiConfigured } from '../imports/ai-guess'
import { receiptsEmail } from '../inbound/config'
import { PrismaService } from '../prisma/prisma.service'
import { cleanTagTypes, removedTags, tagTypesOf, tagTypeWords, type RemovedTag } from './tags'
import {
  cleanCustomFields,
  customFieldsOf,
  customFieldWords,
  lockedCustomFields,
  removedCustomValues,
  sameFields,
  staleFields,
  staleValues,
} from './custom-fields'

/** The tag types by their words, "Age group (Participants): Under 18, 18 to 24": owners' labels, never personal. */
const TAG_TYPE_FIELDS: Fields = { tagTypes: { label: 'Tag types', show: 'list' } }
/** The custom fields by their words, "Program officer (Text, required; Grant)": owners' labels, never a value. */
const CUSTOM_FIELD_FIELDS: Fields = { customFields: { label: 'Custom fields', show: 'list' } }
const NAME_FIELDS: Fields = { name: { label: 'Workspace name', show: 'text' } }
/** The local part of the receipts address: the owners' own words for the team, never personal. */
const RECEIPTS_ADDRESS_FIELDS: Fields = {
  receiptsAddress: { label: 'Documents address', show: 'text' },
}
/**
 * A receipts address in use, or used before and not released, by any workspace: one answer for both, from the check
 * and from the database's unique index alike, so an owner never learns which, or whose.
 */
const ADDRESS_TAKEN = "That address isn't available; choose another"
/** The address was already what the owner chose, by the time the change held the row: nothing to change or log. */
class Unchanged extends Error {}
/** How long documents are kept (#238), in the words of File Management's setting. */
const RETENTION_FIELDS: Fields = { retentionYears: { label: 'Keep documents', show: 'text' } }
const EMAILED_AI_FIELDS: Fields = {
  readEmailedReceiptsWithAi: {
    label: 'Read emailed documents with AI',
    show: 'text',
    labels: { true: 'on', false: 'off' },
  },
}

/** A membership's role, in the words of the people list and the invite form (Owner, Bookkeeper, Auditor). */
export const ROLE_FIELDS: Fields = { role: { label: 'Role', show: 'text', labels: ROLE_LABELS } }

/** A monitor's engagements (#237), by name. */
const MONITOR_FIELDS: Fields = { engagements: { label: 'Engagements', show: 'list' } }

/** Refuses granting or changing a monitor's engagements until the owner confirmed personal documents (#237). */
const confirmMonitor = (who: string, confirmed?: boolean) => {
  if (confirmed !== true)
    throw new BadRequestException(
      `Confirm that ${who} may see and download every submitted month of these engagements, including personal documents such as pay stubs.`
    )
}

/** A role inside a sentence of the log: "as auditor". */
export const roleWord = (role: string) => (ROLE_LABELS[role as Role] ?? role).toLowerCase()

/** A member as the access log names them: by email (`staffName` in core/caller.ts), never a display name. */
const personEmail = (u: { email: string | null } | null, id: string) => u?.email || id

/**
 * An email address: something, @, then dot-separated labels with no dot inside them. Each part matches its own
 * characters only, so the check runs in linear time on any input (the older pattern let two parts both take a dot,
 * which is quadratic on a long string of them: CodeQL's polynomial regular expression alert).
 */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/

/** Who runs a workspace's people and lists: its owners, and the platform admin on an admin route. */
const runs = (caller: Caller, id: string) => !!caller.admin || workspaceRole(caller, id, ['owner'])

/**
 * A line of the platform admin's, marked so the workspace's log shows it unmistakably: "(by a platform admin)" at the
 * end. The lines where the admin seats themself name them instead (`seatedAdmin`). A member's line is unchanged.
 */
const byAdmin = (caller: Caller, text: string) =>
  caller.admin ? `${text} (by a platform admin)` : text
/** The admin as a line names them when they seat themself: "admin@example.org (platform admin)". */
const seatedAdmin = (caller: Caller) => `${staffName(caller)} (platform admin)`

/** A workspace's name: trimmed, required, at most 120 characters. */
function workspaceName(given: unknown): string {
  const name = typeof given === 'string' ? given.trim() : ''
  if (!name) throw new BadRequestException('A workspace needs a name')
  if (name.length > 120) throw new BadRequestException('Keep the name under 120 characters')
  return name
}

type MemberRow = {
  userId: string
  role: string
  user: { displayName: string | null; email: string | null }
  monitorEngagements?: { engagement: { id: string; name: string } }[]
}

/** A value as JSON with every object's keys sorted, so two lists compare by value whatever order their keys are in. */
const sameShape = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x
  )

const memberDto = (m: MemberRow): WorkspaceMemberDto => ({
  userId: m.userId,
  displayName: m.user.displayName ?? m.user.email ?? m.userId,
  email: m.user.email,
  role: m.role as Role,
  pending: m.userId.startsWith('pending-'),
})

/** A member as the workspace's owners see them: a monitor with the engagements they confirmed (#237). */
const memberForOwner = (m: MemberRow): WorkspaceMemberDto =>
  m.role === 'monitor'
    ? {
        ...memberDto(m),
        engagements: (m.monitorEngagements ?? [])
          .map((g) => ({ id: g.engagement.id, name: g.engagement.name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }
    : memberDto(m)

/**
 * A workspace is the team's container: the engagements it accounts for, the people who work in it and the
 * lists its owners keep. It is also the line row-level security draws: a person sees the workspaces they
 * belong to and nothing else.
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService,
    private readonly clerk: ClerkService
  ) {}

  private readonly include = {
    _count: { select: { memberships: true, engagements: true } },
  }

  private dto(
    caller: Caller,
    w: {
      id: string
      name: string
      featuredDemo: boolean
      tagTypes: unknown
      customFields?: unknown
      receiptsAddress: string | null
      readEmailedReceiptsWithAi: boolean
      termsAcceptedAt?: Date | null
      _count: { memberships: number; engagements: number }
      bookkeepersSeeStaffPayroll?: boolean
      retentionYears?: number | null
      ruleSets?: string[]
    }
  ): WorkspaceDto {
    return {
      id: w.id,
      name: w.name,
      featuredDemo: w.featuredDemo,
      myRole: caller.memberships.find((m) => m.workspaceId === w.id)?.role ?? null,
      memberCount: w._count.memberships,
      engagementCount: w._count.engagements,
      tagTypes: tagTypesOf(w),
      customFields: customFieldsOf(w),
      ruleSets: w.ruleSets ?? [],
      canManage: workspaceRole(caller, w.id, ['owner']),
      receiptsAddress: w.receiptsAddress,
      receiptsEmail: receiptsEmail(w.receiptsAddress),
      readEmailedReceiptsWithAi: w.readEmailedReceiptsWithAi,
      aiAvailable: aiConfigured(),
      termsAcceptedAt: w.termsAcceptedAt?.toISOString() ?? null,
      bookkeepersSeeStaffPayroll: w.bookkeepersSeeStaffPayroll ?? true,
      retentionYears: w.retentionYears ?? null,
    }
  }

  async list(caller: Caller): Promise<WorkspaceDto[]> {
    const rows = await this.prisma.workspace.findMany({
      where: { id: { in: caller.workspaceIds } },
      include: this.include,
      orderBy: { name: 'asc' },
    })
    return rows.map((w) => this.dto(caller, w))
  }

  async get(caller: Caller, id: string): Promise<WorkspaceDetail> {
    const w = await this.prisma.workspace.findFirst({
      where: { id, ...(caller.workspaceIds.includes(id) ? {} : { id: '-' }) },
      include: {
        ...this.include,
        memberships: {
          include: {
            user: true,
            monitorEngagements: { include: { engagement: { select: { id: true, name: true } } } },
          },
          orderBy: { createdAt: 'asc' },
        },
        suggestions: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    })
    if (!w) throw new NotFoundException()
    const members = w.memberships.map(
      workspaceRole(caller, id, ['owner']) ? memberForOwner : memberDto
    )
    return {
      ...this.dto(caller, w),
      members,
      // Owners' and bookkeepers' requests to us: not part of what an auditor reads (#185).
      suggestions: workspaceRole(caller, id, WRITE_ROLES)
        ? suggestionDtos(members, w.suggestions)
        : [],
      tagUses: workspaceRole(caller, id, ['owner']) ? await this.tagUses(id) : {},
      setup: workspaceRole(caller, id, ['owner']) ? await this.setup(w) : [],
      retentionEnded: workspaceRole(caller, id, ['owner'])
        ? await this.retentionEnded(id, w.retentionYears)
        : [],
    }
  }

  /**
   * The engagements whose retention period has ended (#238), for the owners' reminder in File Management: names and
   * dates only, oldest first. Nothing is deleted; the owner exports and deletes each the usual way.
   */
  private async retentionEnded(
    id: string,
    workspaceYears: number | null
  ): Promise<WorkspaceDetail['retentionEnded']> {
    const rows = await this.prisma.engagement.findMany({
      where: { workspaceId: id, awardedOn: { not: null } },
      select: { id: true, name: true, awardedOn: true, retentionOwn: true, retentionYears: true },
    })
    const today = new Date().toISOString().slice(0, 10)
    return rows
      .map((e) => ({
        id: e.id,
        name: e.name,
        r: retentionOf(
          { ...e, awardedOn: e.awardedOn ? e.awardedOn.toISOString().slice(0, 10) : null },
          workspaceYears,
          today
        ),
      }))
      .filter((e) => e.r.ended)
      .map((e) => ({ id: e.id, name: e.name, endsOn: e.r.endsOn as string }))
      .sort((a, b) => a.endsOn.localeCompare(b.endsOn) || a.name.localeCompare(b.name))
  }

  /**
   * The setup list (#143): each item a first month-end needs, and whether it is set. Counts only, nothing read back.
   * The tags are set once they differ from the fictional list a workspace starts with.
   */
  private async setup(w: {
    id: string
    tagTypes: unknown
    receiptsAddress: string | null
    programNames: unknown
  }): Promise<WorkspaceDetail['setup']> {
    const [rollup, quickbooks, staff, untagged, engagements] = await Promise.all([
      this.prisma.lineAlias.findMany({
        where: { workspaceId: w.id, list: 'payroll' },
        select: { name: true, engagementId: true },
      }),
      this.prisma.lineAlias.count({ where: { workspaceId: w.id, list: 'quickbooks' } }),
      this.prisma.staffMember.count({ where: { workspaceId: w.id } }),
      this.prisma.staffMember.count({ where: { workspaceId: w.id, assignments: { none: {} } } }),
      this.prisma.engagement.findMany({ where: { workspaceId: w.id }, select: { id: true } }),
    ])
    // A category is set by a row for every engagement, or by a row of its own on each engagement.
    const mapped = (k: string) =>
      rollup.some((r) => r.name === k && r.engagementId === null) ||
      (engagements.length > 0 &&
        engagements.every((e) => rollup.some((r) => r.name === k && r.engagementId === e.id)))
    const done: Record<WorkspaceSetupItem, boolean> = {
      'payroll-rollup': PAYROLL_BUDGET_KINDS.every(mapped),
      'financial-categories': quickbooks > 0,
      'program-names': Array.isArray(w.programNames) && w.programNames.length > 0,
      'receipts-address': !!w.receiptsAddress,
      // Compared by value: the database keeps a list's keys in its own order.
      tags: sameShape(tagTypesOf(w)) !== sameShape(DEFAULT_TAG_TYPES),
      staff: staff > 0 && untagged === 0,
    }
    return WORKSPACE_SETUP_ITEMS.map((key) => ({ key, done: done[key] }))
  }

  /**
   * How many records of each kind hold each tag, for the owners' warning before a removal. Counts only: no row of a
   * record (a participant's tags are personal) leaves the database.
   */
  private async tagUses(id: string): Promise<TagUses> {
    const rows = await this.prisma.$queryRaw<{ kind: TagTarget; tag: string; n: number }[]>`
      SELECT 'engagement' AS kind, t AS tag, count(*)::int AS n FROM "Engagement", unnest("tags") t
        WHERE "workspaceId" = ${id} GROUP BY t
      UNION ALL SELECT 'expense', t, count(*)::int FROM "Expense", unnest("tags") t
        WHERE "workspaceId" = ${id} GROUP BY t
      UNION ALL SELECT 'payroll', t, count(*)::int FROM "WexPayment", unnest("tags") t
        WHERE "workspaceId" = ${id} GROUP BY t
      UNION ALL SELECT 'participant', t, count(*)::int FROM "Participant", unnest("tags") t
        WHERE "workspaceId" = ${id} GROUP BY t`
    const out: TagUses = {}
    for (const r of rows ?? []) (out[r.tag] ??= {})[r.kind] = Number(r.n)
    return out
  }

  /**
   * Every workspace, for the platform admin: its name, when it was made and its people. Nothing below the workspace
   * is asked for (no engagement count), and the database would show the admin none of it (migration 20261013000200).
   */
  async adminList(caller: Caller): Promise<AdminWorkspaceDto[]> {
    allow(!!caller.admin, 'Platform admins only')
    const rows = await this.prisma.workspace.findMany({
      include: { memberships: { include: { user: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: { name: 'asc' },
    })
    return rows.map((w) => adminDto(w))
  }

  /** One workspace for the platform admin: its people, its lists and its suggestions. */
  async adminGet(caller: Caller, id: string): Promise<AdminWorkspaceDetail> {
    allow(!!caller.admin, 'Platform admins only')
    const w = await this.prisma.workspace.findFirst({
      where: { id },
      include: {
        memberships: { include: { user: true }, orderBy: { createdAt: 'asc' } },
        suggestions: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    })
    if (!w) throw new NotFoundException()
    const dto = adminDto(w)
    return {
      ...dto,
      receiptsAddress: w.receiptsAddress,
      receiptsEmail: receiptsEmail(w.receiptsAddress),
      tagTypes: tagTypesOf(w),
      suggestions: suggestionDtos(dto.members, w.suggestions),
    }
  }

  /** The newest lines of the workspace's access log: who read, listed, downloaded, exported or changed what. */
  async activity(caller: Caller, id: string): Promise<ActivityEntry[]> {
    await this.load(caller, id)
    allow(
      workspaceRole(caller, id, ['owner', 'auditor']),
      'Only an owner or auditor reads the access log'
    )
    const rows = await this.prisma.dataAccessLog.findMany({
      where: { workspaceId: id },
      orderBy: { createdAt: 'desc' },
      take: 500,
    })
    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      actorName: r.actorName,
      action: r.action,
      resource: r.resource,
      description: r.description,
      changes: (r.changes as LoggedChange[] | null) ?? null,
      detail: r.detail,
    }))
  }

  /** A member asks for something to be added to a list, or asks for a new rule set (#14). Kept; later sent on. An auditor changes nothing. */
  async suggest(
    caller: Caller,
    id: string,
    input: string | { kind: 'rule-set'; name: string; links: string[] }
  ): Promise<WorkspaceDetail> {
    await this.load(caller, id)
    allow(workspaceRole(caller, id, WRITE_ROLES), 'Only an owner or bookkeeper suggests')
    if (typeof input === 'string') {
      const clean = input?.trim()
      if (!clean) throw new BadRequestException('Say what to add')
      if (clean.length > 300) throw new BadRequestException('Keep it under 300 characters')
      await this.log.change(
        caller,
        (tx) =>
          tx.suggestion.create({
            data: { workspaceId: id, userId: caller.userId, kind: 'list', text: clean },
          }),
        (made) => ({
          workspaceId: made.workspaceId,
          resource: 'workspace',
          subjectId: made.id,
          action: 'create',
          // The form sits in the "More lists" card, under "Missing something today? Say so."
          description: 'Suggested an addition to the lists',
          changes: [{ field: 'Suggestion' }],
        })
      )
      return this.get(caller, id)
    }
    // parseSuggestionBody checked the name and every link, and the whole request's length.
    const text = `${input.name} — ${input.links.join(', ')}`
    await this.log.change(
      caller,
      (tx) =>
        tx.suggestion.create({
          data: { workspaceId: id, userId: caller.userId, kind: 'rule-set', text },
        }),
      (made) => ({
        workspaceId: made.workspaceId,
        resource: 'workspace',
        subjectId: made.id,
        action: 'create',
        description: 'Requested a new rule set',
        changes: [{ field: 'Rule set request' }],
      })
    )
    return this.get(caller, id)
  }

  /**
   * A new workspace for a customer, made by the platform admin with its first owner named by email: the person's
   * account if they have signed in before, else an invitation's placeholder that their first sign-in claims (GET /me).
   * The admin accepts no Terms for it: the Terms fields stay empty until that owner has accepted (MeController). The
   * workspace, the owner's seat and the line are one transaction, under the admin's database flag. An admin who names
   * one of their own addresses is seated as themself, and the line says so.
   */
  async create(caller: Caller, input: CreateWorkspaceRequest): Promise<AdminWorkspaceDetail> {
    allow(!!caller.admin, 'Only a platform admin creates a workspace')
    const name = workspaceName(input?.name)
    const email = input.ownerEmail?.trim().toLowerCase()
    if (!email || !EMAIL.test(email))
      throw new BadRequestException("The first owner's email address is needed")
    const self = await this.ownAddress(caller, email)
    const made = await this.log.change(
      caller,
      async (tx) => {
        const w = await tx.workspace.create({
          data: { name, tagTypes: DEFAULT_TAG_TYPES as unknown as Prisma.InputJsonValue },
        })
        const ownerId = self ? caller.userId : (await findOrInvite(tx, email, input.ownerName)).id
        await tx.membership.create({ data: { userId: ownerId, workspaceId: w.id, role: 'owner' } })
        return w
      },
      (w) => ({
        workspaceId: w.id,
        resource: 'workspace',
        subjectId: w.id,
        action: 'create',
        description: self
          ? `Created the workspace ${name} with ${seatedAdmin(caller)} as its first owner, themself`
          : byAdmin(caller, `Created the workspace ${name} with first owner ${email}`),
      })
    )
    return this.adminGet(caller, made.id)
  }

  /** An owner renames their workspace; the platform admin any workspace (trigger Workspace_4_admin_lists). */
  async rename(caller: Caller, id: string, given: unknown): Promise<void> {
    const w = await this.load(caller, id)
    allow(runs(caller, id), 'Only an owner renames the workspace')
    const name = workspaceName(given)
    if (name === w.name) return
    await this.log.change(caller, (tx) => tx.workspace.update({ where: { id }, data: { name } }), {
      workspaceId: id,
      resource: 'workspace',
      subjectId: id,
      action: 'update',
      description: byAdmin(caller, `Renamed the workspace from ${w.name} to ${name}`),
      changes: changesOf(w, { name }, NAME_FIELDS),
    })
  }

  /**
   * The workspace's receipts address (its local part; the domain is the environment's): set and changed by its owners
   * only. The platform admin changes a workspace's name, lists and memberships, and this is none of them: it decides
   * where a workspace's mail lands. Never cleared once set (trigger Workspace_6_receipts_address_kept). Unique across
   * every address any workspace ever used (ReceiptsAddress, migration 20261017000400): the database keeps the old one
   * there with when it was removed, refuses mail still sent to it, and a platform admin may release it later.
   */
  async setReceiptsAddress(caller: Caller, id: string, given: unknown): Promise<void> {
    const w = await this.load(caller, id)
    allow(
      !caller.admin && workspaceRole(caller, id, ['owner']),
      'Only an owner sets the documents address'
    )
    if (given !== null && typeof given !== 'string')
      throw new BadRequestException('The documents address must be text')
    const local = (given ?? '').trim().toLowerCase() || null
    if (local && !RECEIPTS_ADDRESS_PATTERN.test(local))
      throw new BadRequestException(
        'Use 3 to 40 lowercase letters, digits and hyphens, starting and ending with a letter or digit'
      )
    if (local === w.receiptsAddress) return
    if (!local) throw new BadRequestException('The documents address is changed, never cleared')
    if (await this.receiptsAddressTaken(local)) throw new ConflictException(ADDRESS_TAKEN)
    try {
      await this.log.change(
        caller,
        async (tx) => {
          // The address it replaces, read and locked in this transaction: another owner may have changed it since
          // the read above, and the line names what this change replaced.
          const [locked] = await tx.$queryRaw<{ receiptsAddress: string | null }[]>(
            Prisma.sql`SELECT "receiptsAddress" FROM "Workspace" WHERE "id" = ${id} FOR UPDATE`
          )
          if (!locked) throw new NotFoundException()
          if (locked.receiptsAddress === local) throw new Unchanged()
          await tx.workspace.update({ where: { id }, data: { receiptsAddress: local } })
          return { receiptsAddress: locked.receiptsAddress }
        },
        (before) => ({
          workspaceId: id,
          resource: 'workspace',
          subjectId: id,
          action: 'update',
          description: before.receiptsAddress
            ? `Changed the documents address from ${before.receiptsAddress} to ${local}`
            : 'Set the documents address',
          changes: changesOf(before, { receiptsAddress: local }, RECEIPTS_ADDRESS_FIELDS),
        })
      )
    } catch (e) {
      // Another owner set this very address a moment ago: nothing to change, and nothing to log.
      if (e instanceof Unchanged) return
      // Taken a moment ago by another workspace, or kept in the history since: the database's own check.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException(ADDRESS_TAKEN)
      throw e
    }
  }

  /** Whether any workspace uses `local` now or used it before: yes or no only, since owners never see the history. */
  private async receiptsAddressTaken(local: string): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<{ taken: boolean }[]>(
      Prisma.sql`SELECT "app_receipts_address_taken"(${local}) AS taken`
    )
    return !!row?.taken
  }

  /**
   * "Read emailed documents with AI": the yes for the paths with no person present to give it (emailed receipts, and
   * emailed award documents, #156). Its owners only; the
   * platform admin never sets it (the admin route refuses it, and so does trigger Workspace_4_admin_lists).
   */
  async setReadEmailedReceiptsWithAi(caller: Caller, id: string, given: unknown): Promise<void> {
    const w = await this.load(caller, id)
    allow(
      !caller.admin && workspaceRole(caller, id, ['owner']),
      'Only an owner turns on reading emailed documents with AI'
    )
    if (typeof given !== 'boolean') throw new BadRequestException('Say true or false')
    if (given === w.readEmailedReceiptsWithAi) return
    const data = { readEmailedReceiptsWithAi: given }
    await this.log.change(caller, (tx) => tx.workspace.update({ where: { id }, data }), {
      workspaceId: id,
      resource: 'workspace',
      subjectId: id,
      action: 'update',
      description: given
        ? 'Turned on reading emailed documents with AI'
        : 'Turned off reading emailed documents with AI',
      changes: changesOf(w, data, EMAILED_AI_FIELDS),
    })
  }

  /**
   * How long the workspace keeps documents (#238): whole years after each engagement's award date, or null to keep them
   * indefinitely. Its owners only; the platform admin never sets it (Workspace_4_admin_lists refuses it). A reminder only:
   * nothing is deleted when the time is up.
   */
  async setRetentionYears(caller: Caller, id: string, given: unknown): Promise<void> {
    const w = await this.load(caller, id)
    allow(
      !caller.admin && workspaceRole(caller, id, ['owner']),
      'Only an owner sets how long documents are kept'
    )
    const problem = retentionError(given, await systemValue(this.prisma, 'max-retention-years'))
    if (problem) throw new BadRequestException(problem)
    const years = given as number | null
    if (years === (w.retentionYears ?? null)) return
    const words = (n: number | null) =>
      n == null ? 'Indefinitely' : `${retentionWords(n)} after the award date`
    await this.log.change(
      caller,
      (tx) => tx.workspace.update({ where: { id }, data: { retentionYears: years } }),
      {
        workspaceId: id,
        resource: 'workspace',
        subjectId: id,
        action: 'update',
        description: `Set how long documents are kept: ${words(years).toLowerCase()}`,
        changes: changesOf(
          { retentionYears: words(w.retentionYears ?? null) },
          { retentionYears: words(years) },
          RETENTION_FIELDS
        ),
      }
    )
  }

  /**
   * The workspace's tag types and their values ("Funding source" is one like any other), kept like the other lists: by
   * the owners, and by the platform admin (trigger Workspace_4_admin_lists). A rename keeps the key, so every record
   * shows the new name. A value or type removed comes off every engagement, expense, payroll item and participant
   * that has it, in the same transaction, and the line says how many of each.
   */
  async setTagTypes(caller: Caller, id: string, given: unknown): Promise<void> {
    const w = await this.load(caller, id)
    allow(runs(caller, id), 'Only an owner edits the lists')
    const before = tagTypesOf(w)
    const clean = cleanTagTypes(given, before)
    const changes = changesOf(
      { tagTypes: before.map(tagTypeWords) },
      { tagTypes: clean.map(tagTypeWords) },
      TAG_TYPE_FIELDS
    )
    if (changes.length === 0) return
    const removed = removedTags(before, clean)
    // The tagged records are below the workspace, where a platform admin who is not a member sees no row.
    if (removed.length && !caller.memberships.some((m) => m.workspaceId === id))
      throw new ConflictException(
        "Only the workspace's owners remove a tag: it comes off their records, which they see"
      )
    await this.log.change(
      caller,
      async (tx) => {
        const tags = removed.map((r) => r.tag)
        if (tags.length) {
          // A closed or submitted month's ledger does not change (trigger month_is_draft): say so before anything.
          const where = {
            workspaceId: id,
            tags: { hasSome: tags },
            monthlyReport: { status: { not: 'draft' } },
          }
          const locked =
            (await tx.expense.count({ where })) + (await tx.wexPayment.count({ where }))
          if (locked)
            throw new ConflictException(
              `${locked === 1 ? 'An expense or payroll item' : `${locked} expenses or payroll items`} in a closed or submitted month ${locked === 1 ? 'has' : 'have'} this tag, and those months do not change. Reopen the month to take it off, or keep the tag.`
            )
        }
        const counts: { removed: RemovedTag; uses: Record<TagTarget, number> }[] = []
        for (const r of removed) counts.push({ removed: r, uses: await ripTag(tx, id, r.tag) })
        await tx.workspace.update({
          where: { id },
          data: { tagTypes: clean as unknown as Prisma.InputJsonValue },
        })
        return { workspaceId: id, counts }
      },
      ({ counts }) => ({
        workspaceId: id,
        resource: 'workspace',
        subjectId: id,
        action: 'update',
        description: byAdmin(
          caller,
          counts.length
            ? `Removed ${counts.map((c) => `the ${c.removed.type.toLowerCase()} ${c.removed.value} from ${usesWords(c.uses)}`).join('; ')}`
            : 'Changed the tags'
        ),
        changes,
      })
    )
  }

  /**
   * The workspace's custom fields for engagements (GitHub issue #95). Its owners keep them, never the platform admin
   * (trigger Workspace_4_admin_lists). A rename keeps the key, so every engagement keeps its value; a field or a list
   * value removed is cleared from every engagement that has it, in the same transaction, and the line says how many.
   */
  async setCustomFields(
    caller: Caller,
    id: string,
    given: unknown,
    /** The list as the owner's page read it: a save made from an older page is refused, not applied over newer. */
    base?: unknown,
    /** How many values the owner was told this clears: more, counted under the lock, is refused. */
    clears?: unknown
  ): Promise<void> {
    if (clears !== undefined && !(Number.isInteger(clears) && (clears as number) >= 0))
      throw new BadRequestException('customFieldsClears must be a whole number')
    const w = await this.load(caller, id)
    allow(
      !caller.admin && workspaceRole(caller, id, ['owner']),
      'Only an owner edits the custom fields'
    )
    const before = customFieldsOf(w)
    const clean = cleanCustomFields(given, before)
    const changes = changesOf(
      { customFields: before.map(customFieldWords) },
      { customFields: clean.map(customFieldWords) },
      CUSTOM_FIELD_FIELDS
    )
    // Compared whole: two lists can read the same in the log ("North, South" as one value or two) and still differ.
    if (sameFields(before, clean)) return
    const removed = removedCustomValues(before, clean)
    await this.log.change(
      caller,
      async (tx) => {
        // Another owner's save in between would make this list stale: it could bring back a field just removed.
        const now = await lockedCustomFields(tx, id)
        if (!sameFields(now, before)) throw staleFields()
        if (base !== undefined && !sameFields(now, customFieldsOf({ customFields: base })))
          throw staleFields()
        const cleared: string[] = []
        let total = 0
        for (const r of removed) {
          const n = await clearCustomValue(tx, id, r.field, r.option)
          total += n
          if (n > 0)
            cleared.push(
              `${r.option ? `the value ${r.option.label} of ${r.field.label}` : `the field ${r.field.label}`} from ${n} engagement${n === 1 ? '' : 's'}`
            )
        }
        // Someone chose a value being removed after the owner's warning counted: nothing is cleared unwarned.
        if (typeof clears === 'number' && total > clears) throw staleValues()
        await tx.workspace.update({
          where: { id },
          data: { customFields: clean as unknown as Prisma.InputJsonValue },
        })
        return { workspaceId: id, cleared }
      },
      ({ cleared }) => ({
        workspaceId: id,
        resource: 'workspace',
        subjectId: id,
        action: 'update',
        description: cleared.length ? `Removed ${cleared.join('; ')}` : 'Changed the custom fields',
        changes,
      })
    )
  }

  /**
   * Invite by email. A person not yet signed in gets a placeholder User row that sign-in claims. The platform admin may
   * name one of their own addresses: they are then seated as themself, and the line says so.
   */
  async addMember(
    caller: Caller,
    id: string,
    input: {
      email: string
      displayName?: string
      role: Role
      engagementIds?: string[]
      confirmPersonal?: boolean
    }
  ): Promise<void> {
    await this.load(caller, id)
    allow(runs(caller, id), 'Only an owner invites people')
    const monitor = input.role === 'monitor'
    if (monitor) allow(!caller.admin, "Only a workspace's own owner invites a monitor")
    const email = input.email?.trim().toLowerCase()
    if (!email || !EMAIL.test(email)) throw new BadRequestException('An email address is needed')
    if (!(ROLES as readonly string[]).includes(input.role))
      throw new BadRequestException('role must be owner, bookkeeper, auditor or monitor')
    if (!monitor && input.engagementIds?.length)
      throw new BadRequestException('Only a monitor is given engagements')
    const engagements = monitor ? await this.monitored(id, input.engagementIds ?? []) : []
    if (monitor) confirmMonitor(email, input.confirmPersonal)
    const self = await this.ownAddress(caller, email)
    // An owner cannot see people outside their workspaces, so the lookup and the placeholder are trusted work.
    const invited = caller.admin
      ? null
      : await runAsSystem(() => findOrInvite(this.prisma, email, input.displayName))
    await this.log.change(
      caller,
      async (tx) => {
        // The platform admin's own database flag admits the lookup and the placeholder (migration 20261013000200), so
        // they go inside the change: an invitation that fails leaves no placeholder without its line.
        const userId =
          invited?.id ??
          (self ? caller.userId : (await findOrInvite(tx, email, input.displayName)).id)
        const already = await tx.membership.findFirst({ where: { userId, workspaceId: id } })
        if (already) throw new BadRequestException(`${email} is already in this workspace`)
        const seat = await tx.membership.create({
          data: { userId, workspaceId: id, role: input.role },
        })
        if (monitor)
          await tx.monitorEngagement.createMany({
            data: engagements.map((e) => ({
              membershipId: seat.id,
              engagementId: e.id,
              createdById: caller.userId,
            })),
          })
        return seat
      },
      (seat) => ({
        workspaceId: seat.workspaceId,
        resource: 'member',
        subjectId: seat.userId,
        action: 'create',
        description: self
          ? `${seatedAdmin(caller)} added themself as ${roleWord(input.role)}`
          : byAdmin(
              caller,
              `Invited ${email} as ${roleWord(input.role)}${monitor ? ` of ${engagements.map((e) => e.name).join(', ')}` : ''}`
            ),
        changes: [
          ...changesOf(null, { role: input.role }, ROLE_FIELDS),
          ...(monitor
            ? changesOf(null, { engagements: engagements.map((e) => e.name) }, MONITOR_FIELDS)
            : []),
        ],
      })
    )
  }

  /** The engagements of this workspace an owner chose for a monitor (#237): at least one, each of them its own. */
  private async monitored(id: string, given: string[]): Promise<{ id: string; name: string }[]> {
    const ids = [...new Set(given)]
    if (!ids.length)
      throw new BadRequestException('Choose at least one engagement for the monitor to see')
    const found = await this.prisma.engagement.findMany({
      where: { workspaceId: id, id: { in: ids } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    })
    if (found.length !== ids.length) throw new NotFoundException('No such engagement here')
    return found
  }

  /**
   * What an owner chooses a monitor's engagements from (#237). The funder contacts' emails come with them, so the page
   * suggests the awards a monitor's own address is on; nothing is given until the owner chooses it.
   */
  async monitorChoices(caller: Caller, id: string): Promise<MonitorChoice[]> {
    await this.load(caller, id)
    allow(workspaceRole(caller, id, ['owner']), 'Only an owner chooses what a monitor sees')
    const rows = await this.prisma.engagement.findMany({
      where: { workspaceId: id },
      select: { id: true, name: true, funders: true, funder: true, funderContact: true },
      orderBy: { name: 'asc' },
    })
    return rows.map((e) => ({
      id: e.id,
      name: e.name,
      contactEmails: storedFunders(e)
        .map((f) => f.contactEmail?.toLowerCase())
        .filter((x): x is string => !!x),
    }))
  }

  /** Changes which engagements a monitor may open (#237), to exactly this list. One taken away closes at once. */
  async setMonitorEngagements(
    caller: Caller,
    id: string,
    userId: string,
    given: string[],
    confirmPersonal = false
  ): Promise<void> {
    await this.load(caller, id)
    allow(
      !caller.admin && workspaceRole(caller, id, ['owner']),
      'Only an owner chooses what a monitor sees'
    )
    const m = await this.prisma.membership.findFirst({
      where: { userId, workspaceId: id, role: 'monitor' },
      include: { user: true },
    })
    if (!m) throw new NotFoundException('Not a monitor of this workspace')
    const after = await this.monitored(id, given)
    confirmMonitor(personEmail(m.user, userId), confirmPersonal)
    // Not `log.change`, which always writes a line: whether anything changes is known only once the seat is held.
    await this.prisma.$transaction(async (tx) => {
      // Two owners saving at once take turns on the seat: the second replaces what the first chose.
      await tx.$queryRaw`SELECT 1 AS "locked" FROM "Membership" WHERE "id" = ${m.id} FOR UPDATE`
      const now = await tx.membership.findFirst({
        where: { id: m.id },
        include: {
          monitorEngagements: { include: { engagement: { select: { name: true, id: true } } } },
        },
      })
      if (!now) throw new NotFoundException('Not a monitor of this workspace')
      const before = now.monitorEngagements
        .map((g) => g.engagement)
        .sort((a, b) => a.name.localeCompare(b.name))
      if (before.length === after.length && after.every((a) => before.some((b) => b.id === a.id)))
        return
      await tx.monitorEngagement.deleteMany({
        where: { membershipId: m.id, engagementId: { notIn: after.map((e) => e.id) } },
      })
      await tx.monitorEngagement.createMany({
        data: after.map((e) => ({
          membershipId: m.id,
          engagementId: e.id,
          createdById: caller.userId,
        })),
        // Kept ones stay as they were first confirmed.
        skipDuplicates: true,
      })
      await this.log.also(tx, caller, {
        workspaceId: id,
        resource: 'member',
        subjectId: userId,
        action: 'update',
        description: `Changed the engagements ${personEmail(m.user, userId)} monitors`,
        changes: changesOf(
          { engagements: before.map((e) => e.name) },
          { engagements: after.map((e) => e.name) },
          MONITOR_FIELDS
        ),
      })
    })
  }

  async setRole(caller: Caller, id: string, userId: string, role: Role): Promise<void> {
    await this.load(caller, id)
    allow(runs(caller, id), 'Only an owner changes roles')
    const again =
      'Remove them and invite them again to make someone a monitor, or a monitor a member'
    if ((role as string) === 'monitor') throw new BadRequestException(again)
    if (!(MEMBER_ROLES as readonly string[]).includes(role))
      throw new BadRequestException('role must be owner, bookkeeper or auditor')
    const m = await this.prisma.membership.findFirst({
      where: { userId, workspaceId: id },
      include: { user: true },
    })
    if (!m) throw new NotFoundException('Not a member of this workspace')
    if (m.role === 'monitor') throw new BadRequestException(again)
    if (role !== 'owner') await this.keepAnOwner(id, userId)
    await this.log.change(
      caller,
      (tx) => tx.membership.update({ where: { id: m.id }, data: { role } }),
      (seat) => ({
        workspaceId: seat.workspaceId,
        resource: 'member',
        subjectId: userId,
        action: 'update',
        description:
          caller.admin && userId === caller.userId
            ? `${seatedAdmin(caller)} changed their own role from ${roleWord(m.role)} to ${roleWord(role)}`
            : byAdmin(
                caller,
                `Changed the role of ${personEmail(m.user, userId)} from ${roleWord(m.role)} to ${roleWord(role)}`
              ),
        changes: changesOf(m, { role }, ROLE_FIELDS),
      })
    )
  }

  async removeMember(caller: Caller, id: string, userId: string): Promise<void> {
    await this.load(caller, id)
    allow(runs(caller, id), 'Only an owner removes people')
    await this.keepAnOwner(id, userId)
    const m = await this.prisma.membership.findFirst({
      where: { userId, workspaceId: id },
      include: { user: true },
    })
    if (!m) throw new NotFoundException('Not a member of this workspace')
    await this.log.change(
      caller,
      (tx) => tx.membership.deleteMany({ where: { userId, workspaceId: id } }),
      {
        workspaceId: id,
        resource: 'member',
        subjectId: userId,
        action: 'delete',
        description: byAdmin(caller, `Removed ${personEmail(m.user, userId)} from the workspace`),
        changes: changesOf(m, null, ROLE_FIELDS),
      }
    )
  }

  /** The workspace, if the caller may act on it: a member, or the platform admin on an admin route. */
  private async load(caller: Caller, id: string) {
    if (!caller.admin && !caller.workspaceIds.includes(id)) throw new NotFoundException()
    const w = await this.prisma.workspace.findFirst({ where: { id } })
    if (!w) throw new NotFoundException()
    return w
  }

  /**
   * Whether `email` (lowercased) is the platform admin's own: the address on their User row or any verified address
   * on their Clerk account. `findOrInvite` matches one address only, so a second address of the admin's would
   * otherwise become an invitation's placeholder. Only on the admin path; a member's invitation never asks Clerk.
   */
  private async ownAddress(caller: Caller, email: string): Promise<boolean> {
    if (!caller.admin) return false
    if (caller.email?.toLowerCase() === email) return true
    return (await this.clerk.verifiedEmails(caller.userId)).includes(email)
  }

  /** A workspace keeps at least one owner. */
  private async keepAnOwner(workspaceId: string, exceptUserId: string) {
    const isOwner = await this.prisma.membership.count({
      where: { workspaceId, role: 'owner', userId: exceptUserId },
    })
    if (isOwner === 0) return
    const others = await this.prisma.membership.count({
      where: { workspaceId, role: 'owner', userId: { not: exceptUserId } },
    })
    if (others === 0)
      throw new BadRequestException('Make someone else an owner first; a workspace keeps one')
  }
}

/** The account an email names, or an invitation's placeholder under it that the person's first sign-in claims. */
async function findOrInvite(
  db: Pick<PrismaService, 'user'> | Prisma.TransactionClient,
  email: string,
  displayName?: string
) {
  const existing = await db.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
  })
  if (existing) return existing
  return db.user.create({
    data: { id: `pending-${randomUUID()}`, email, displayName: displayName?.trim() || null },
  })
}

function adminDto(w: {
  id: string
  name: string
  featuredDemo: boolean
  createdAt: Date
  termsAcceptedAt: Date | null
  memberships: MemberRow[]
}): AdminWorkspaceDto {
  return {
    id: w.id,
    name: w.name,
    featuredDemo: w.featuredDemo,
    createdAt: w.createdAt.toISOString(),
    memberCount: w.memberships.length,
    members: w.memberships.map(memberDto),
    termsAcceptedAt: w.termsAcceptedAt?.toISOString() ?? null,
  }
}

/** Suggestions name who made them by the members' display names; someone no longer a member is "someone who left". */
function suggestionDtos(
  members: WorkspaceMemberDto[],
  rows: { id: string; kind?: string; text: string; userId: string; createdAt: Date }[]
): SuggestionDto[] {
  const names = new Map(members.map((m) => [m.userId, m.displayName]))
  return rows.map((x) => ({
    id: x.id,
    kind: x.kind === 'rule-set' ? 'rule-set' : 'list',
    text: x.text,
    by: names.get(x.userId) ?? 'someone who left',
    createdAt: x.createdAt.toISOString(),
  }))
}

/**
 * Takes one tag off every engagement, expense, payroll item and participant of the workspace that has it, and says how
 * many of each. Parameterized; the tables are named here, never from the request.
 */
export async function ripTag(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  tag: string
): Promise<Record<TagTarget, number>> {
  return {
    engagement:
      await tx.$executeRaw`UPDATE "Engagement" SET "tags" = array_remove("tags", ${tag}), "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND ${tag} = ANY ("tags")`,
    expense:
      await tx.$executeRaw`UPDATE "Expense" SET "tags" = array_remove("tags", ${tag}), "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND ${tag} = ANY ("tags")`,
    payroll:
      await tx.$executeRaw`UPDATE "WexPayment" SET "tags" = array_remove("tags", ${tag}), "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND ${tag} = ANY ("tags")`,
    participant:
      await tx.$executeRaw`UPDATE "Participant" SET "tags" = array_remove("tags", ${tag}), "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND ${tag} = ANY ("tags")`,
  }
}

const USE_WORDS: Record<TagTarget, [string, string]> = {
  expense: ['expense', 'expenses'],
  payroll: ['payroll item', 'payroll items'],
  participant: ['participant', 'participants'],
  engagement: ['engagement', 'engagements'],
}

/** "3 expenses, 1 participant and 2 engagements", or "no records". */
export function usesWords(uses: Partial<Record<TagTarget, number>>): string {
  const parts = (Object.keys(USE_WORDS) as TagTarget[])
    .filter((k) => (uses[k] ?? 0) > 0)
    .map((k) => `${uses[k]} ${USE_WORDS[k][uses[k] === 1 ? 0 : 1]}`)
  if (!parts.length) return 'no records'
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/**
 * Clears a removed custom field (`option` null), or one removed value of a list, from every engagement of the workspace
 * that has it, and says how many changed. A pick-several field keeps its other values, and has none once the last goes.
 * Parameterized: the key and the value are the workspace's own, never built into the SQL.
 */
export async function clearCustomValue(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  workspaceId: string,
  field: CustomField,
  option: TagValue | null
): Promise<number> {
  const k = field.key
  if (!option)
    return tx.$executeRaw`UPDATE "Engagement" SET "customValues" = "customValues" - ${k}::text, "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND "customValues" ? ${k}::text`
  if (field.type === 'multi')
    return tx.$executeRaw`UPDATE "Engagement" SET "customValues" = CASE WHEN jsonb_array_length(("customValues" -> ${k}::text) - ${option.key}::text) = 0 THEN "customValues" - ${k}::text ELSE jsonb_set("customValues", ARRAY[${k}::text], ("customValues" -> ${k}::text) - ${option.key}::text) END, "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND ("customValues" -> ${k}::text) ? ${option.key}::text`
  return tx.$executeRaw`UPDATE "Engagement" SET "customValues" = "customValues" - ${k}::text, "updatedAt" = now() WHERE "workspaceId" = ${workspaceId} AND "customValues" ->> ${k}::text = ${option.key}::text`
}
