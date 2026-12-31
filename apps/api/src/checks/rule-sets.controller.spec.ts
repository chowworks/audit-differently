import { ForbiddenException } from '@nestjs/common'
import { RuleSetsController } from './rule-sets.controller'

const as = (...roles: string[]) =>
  new RuleSetsController({
    load: async () => ({ memberships: roles.map((role) => ({ workspaceId: 'w', role })) }),
  } as never)

describe('the rule sets', () => {
  it('are for owners and bookkeepers, never an auditor alone', async () => {
    await expect(as('owner').list('u')).resolves.toHaveProperty('ruleSets')
    await expect(as('auditor', 'bookkeeper').list('u')).resolves.toHaveProperty('ruleSets')
    await expect(as('auditor').list('u')).rejects.toBeInstanceOf(ForbiddenException)
    await expect(as().list('u')).rejects.toBeInstanceOf(ForbiddenException)
  })
})
