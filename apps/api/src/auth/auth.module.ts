import { Global, Module } from '@nestjs/common'
import { ClerkService } from './clerk.service'
import { AuthenticatedGuard } from './authenticated.guard'
import { AdminGuard } from './admin.guard'
import { PersonLimit } from './request-limits'
import { TermsService } from './terms.service'

@Global()
@Module({
  providers: [ClerkService, TermsService, PersonLimit, AuthenticatedGuard, AdminGuard],
  exports: [ClerkService, TermsService, PersonLimit, AuthenticatedGuard, AdminGuard],
})
export class AuthModule {}
