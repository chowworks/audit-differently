import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common'
import { RULE_SETS, isRuleSetDue, priorApprovalRules, type RuleSet } from '@ad/types'
import { AdminGuard } from '../auth/admin.guard'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import { CallerService, UserId } from '../core/caller'

export interface RuleSetsResponse {
  ruleSets: (RuleSet & { due: boolean })[]
  priorApprovalCandidates: ReturnType<typeof priorApprovalRules>
}

const ruleSets = (): RuleSetsResponse => {
  const today = new Date().toISOString().slice(0, 10)
  return {
    ruleSets: RULE_SETS.map((s) => ({ ...s, due: isRuleSetDue(s, today) })),
    priorApprovalCandidates: priorApprovalRules(),
  }
}

/**
 * Shared regulation and statute rule sets (#14), read-only. Owners and bookkeepers read them; an auditor does not
 * (Chow, 2026-12-29: the auditor sees the final report, not the team's working tools). Nothing here belongs to a
 * workspace or holds personal data.
 */
@Controller('rule-sets')
@UseGuards(AuthenticatedGuard)
export class RuleSetsController {
  constructor(private readonly callers: CallerService) {}

  @Get()
  async list(@UserId() userId: string): Promise<RuleSetsResponse> {
    const caller = await this.callers.load(userId)
    if (!caller.memberships.some((m) => m.role === 'owner' || m.role === 'bookkeeper'))
      throw new ForbiddenException('Rule sets are for owners and bookkeepers')
    return ruleSets()
  }
}

/** Admin tools → Rule sets: the same page, for a platform admin in any role or none. */
@Controller('admin/rule-sets')
@UseGuards(AuthenticatedGuard, AdminGuard)
export class AdminRuleSetsController {
  constructor(private readonly callers: CallerService) {}

  @Get()
  async list(@UserId() userId: string): Promise<RuleSetsResponse> {
    await this.callers.loadAdmin(userId)
    return ruleSets()
  }
}
