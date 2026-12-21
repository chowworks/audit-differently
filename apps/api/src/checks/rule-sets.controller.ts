import { Controller, Get, UseGuards } from '@nestjs/common'
import { RULE_SETS, isRuleSetDue, priorApprovalRules, type RuleSet } from '@ad/types'
import { AuthenticatedGuard } from '../auth/authenticated.guard'

export interface RuleSetsResponse {
  ruleSets: (RuleSet & { due: boolean })[]
  priorApprovalCandidates: ReturnType<typeof priorApprovalRules>
}

/**
 * Shared regulation and statute rule sets (#14). Read-only for every signed-in member: users read them and
 * cannot edit them. Nothing here belongs to a workspace or holds personal data.
 */
@Controller('rule-sets')
@UseGuards(AuthenticatedGuard)
export class RuleSetsController {
  @Get()
  list(): RuleSetsResponse {
    const today = new Date().toISOString().slice(0, 10)
    return {
      ruleSets: RULE_SETS.map((s) => ({ ...s, due: isRuleSetDue(s, today) })),
      priorApprovalCandidates: priorApprovalRules(),
    }
  }
}
