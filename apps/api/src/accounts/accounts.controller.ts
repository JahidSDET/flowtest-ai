import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Inject,
} from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, Public, type AuthUser } from '../auth/session.guard.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AccountsService } from './accounts.service.js';
import { InvitationsService } from './invitations.service.js';
import { MembersService } from './members.service.js';

@Controller()
@UseGuards(RateLimitGuard)
export class AccountsController {
  constructor(
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(MembersService) private readonly members: MembersService,
    @Inject(InvitationsService) private readonly invitations: InvitationsService,
  ) {}

  // ---- setup ----
  @Public()
  @Get('setup/status')
  setupStatus() {
    return this.accounts.setupStatus();
  }
  @Public()
  @RateLimit(10)
  @Post('setup')
  setup(
    @Body(new ZodPipe(C.SetupRequestSchema)) body: ReturnType<typeof C.SetupRequestSchema.parse>,
  ) {
    return this.accounts.runSetup(body);
  }

  // ---- me ----
  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.accounts.me(u);
  }
  @Patch('me')
  updateMe(@CurrentUser() u: AuthUser, @Body(new ZodPipe(C.UpdateMeSchema)) b: { name: string }) {
    return this.accounts.updateMe(u, b.name);
  }

  // ---- organizations ----
  @Patch('organizations/:orgId')
  updateOrg(
    @CurrentUser() u: AuthUser,
    @Param('orgId') orgId: string,
    @Body(new ZodPipe(C.UpdateOrganizationSchema))
    b: ReturnType<typeof C.UpdateOrganizationSchema.parse>,
  ) {
    return this.accounts.updateOrganization(u.id, orgId, b);
  }
  @Get('organizations/:orgId/audit-events')
  audit(
    @CurrentUser() u: AuthUser,
    @Param('orgId') orgId: string,
    @Query() q: Record<string, string>,
  ) {
    const query = { ...q, ...(q.limit ? { limit: Number(q.limit) } : {}) };
    return this.accounts.listAudit(u.id, orgId, query);
  }

  // ---- members ----
  @Get('organizations/:orgId/members')
  listMembers(@CurrentUser() u: AuthUser, @Param('orgId') orgId: string) {
    return this.members.list(u.id, orgId);
  }
  @Patch('members/:memberId')
  changeRole(
    @CurrentUser() u: AuthUser,
    @Param('memberId') id: string,
    @Body(new ZodPipe(C.UpdateMemberSchema)) b: { role: C.Role },
  ) {
    return this.members.changeRole(u.id, id, b.role);
  }
  @Delete('members/:memberId')
  @HttpCode(204)
  async removeMember(@CurrentUser() u: AuthUser, @Param('memberId') id: string) {
    await this.members.remove(u.id, id);
  }
  @Post('members/:memberId/reset-link')
  @HttpCode(200)
  resetLink(@CurrentUser() u: AuthUser, @Param('memberId') id: string) {
    return this.members.createResetLink(u.id, id);
  }
  @Post('organizations/:orgId/transfer-ownership')
  @HttpCode(204)
  async transfer(
    @CurrentUser() u: AuthUser,
    @Param('orgId') orgId: string,
    @Body(new ZodPipe(C.TransferOwnershipSchema)) b: { memberId: string },
  ) {
    await this.members.transferOwnership(u.id, orgId, b.memberId);
  }

  // ---- invitations ----
  @Public()
  @RateLimit(30)
  @Get('invitations/lookup')
  lookup(@Query('token') token: string) {
    return this.invitations.lookup(token ?? '');
  }
  @Public()
  @RateLimit(10)
  @Post('invitations/accept')
  @HttpCode(204)
  async accept(
    @Body(new ZodPipe(C.AcceptInvitationSchema))
    b: ReturnType<typeof C.AcceptInvitationSchema.parse>,
  ) {
    await this.invitations.accept(b);
  }
  @Get('organizations/:orgId/invitations')
  listInvitations(@CurrentUser() u: AuthUser, @Param('orgId') orgId: string) {
    return this.invitations.list(u.id, orgId);
  }
  @Post('organizations/:orgId/invitations')
  createInvitation(
    @CurrentUser() u: AuthUser,
    @Param('orgId') orgId: string,
    @Body(new ZodPipe(C.CreateInvitationSchema)) b: { email: string; role: C.Role },
  ) {
    return this.invitations.create(u.id, orgId, b);
  }
  @Post('invitations/:invitationId/revoke')
  @HttpCode(204)
  async revoke(@CurrentUser() u: AuthUser, @Param('invitationId') id: string) {
    await this.invitations.revoke(u.id, id);
  }
  @Post('invitations/:invitationId/resend')
  @HttpCode(200)
  resend(@CurrentUser() u: AuthUser, @Param('invitationId') id: string) {
    return this.invitations.resend(u.id, id);
  }
}
