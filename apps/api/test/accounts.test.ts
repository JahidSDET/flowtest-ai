import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { hashToken } from '../src/accounts/invitations.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

describe.skipIf(!hasDb)('accounts, roles and invitations (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/setup.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    await configureApp(app);
    await app.init();
    prisma = createPrisma();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    app.get(RateLimitGuard).reset();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings" CASCADE',
    );
  });

  function runSetup(email = 'owner@acme.test') {
    return request(http()).post('/api/v1/setup').send({
      adminName: 'Olive Owner',
      adminEmail: email,
      adminPassword: PASSWORD,
      organizationName: 'Acme QA',
    });
  }
  async function signIn(email: string, password = PASSWORD) {
    const agent = request.agent(http());
    const res = await agent
      .post('/api/v1/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email, password });
    return { agent, res };
  }
  /** Owner signs in, invites `email` with `role`, invitee accepts and signs in. Returns invitee agent. */
  async function addMember(
    owner: ReturnType<typeof request.agent>,
    orgId: string,
    email: string,
    role: string,
  ) {
    const inv = await owner
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .send({ email, role })
      .expect(201);
    const token = new URL(inv.body.link).searchParams.get('token')!;
    await request(http())
      .post('/api/v1/invitations/accept')
      .send({ token, name: email.split('@')[0], password: PASSWORD })
      .expect(204);
    return (await signIn(email)).agent;
  }
  async function ownerSession() {
    const setup = await runSetup().expect(201);
    const { agent } = await signIn('owner@acme.test');
    return { agent, orgId: setup.body.organizationId as string };
  }

  describe('setup wizard', () => {
    it('reports not complete, then creates admin, organization and sample project once', async () => {
      expect((await request(http()).get('/api/v1/setup/status')).body).toEqual({
        setupComplete: false,
      });
      const res = await runSetup().expect(201);
      expect(
        await prisma.project.count({ where: { organizationId: res.body.organizationId } }),
      ).toBe(1);
      expect((await request(http()).get('/api/v1/setup/status')).body).toEqual({
        setupComplete: true,
      });
      const again = await runSetup('second@acme.test').expect(409);
      expect(again.body.error.message).toMatch(/already finished/);
    });
    it('the sample project has a demo environment, a step group and two tests that export cleanly', async () => {
      await runSetup().expect(201);
      const { agent } = await signIn('owner@acme.test');
      const [project] = (await agent.get('/api/v1/projects').expect(200)).body.items;
      expect(project).toMatchObject({ name: 'Sample project', testCount: 2, environmentCount: 1 });
      const tests = (await agent.get(`/api/v1/projects/${project.id}/tests`).expect(200)).body
        .items;
      expect(tests.map((t: { name: string; status: string }) => [t.name, t.status])).toEqual([
        ['Sign in with a valid account', 'READY'],
        ['A wrong password shows an error', 'READY'],
      ]);
      const groups = await agent.get(`/api/v1/projects/${project.id}/step-groups`).expect(200);
      expect(groups.body.items.map((g: { name: string }) => g.name)).toEqual(['Sign in']);
      // The demo password is stored encrypted and never returned.
      const vars = await agent.get(`/api/v1/projects/${project.id}/variables`).expect(200);
      const pw = vars.body.items.find((v: { key: string }) => v.key === 'password');
      expect(pw).toMatchObject({ isSecret: true });
      expect(JSON.stringify(vars.body)).not.toContain('SuperSecretPassword');
      const row = await prisma.variable.findFirstOrThrow({ where: { key: 'password' } });
      expect(row.value).toMatch(/^v1\./);
      const files = (
        await agent.post(`/api/v1/tests/${tests[0].id}/export/preview`).send({}).expect(200)
      ).body;
      expect(files.warnings).toEqual([
        expect.stringMatching(/Put password in the exported project's \.env file/),
      ]);
      const spec = files.files.find((f: { path: string }) => f.path.endsWith('.spec.ts'));
      expect(spec.content).toContain('/secure');
      expect(JSON.stringify(files)).not.toContain('SuperSecretPassword');
    });
    it('only one of two simultaneous setup requests wins', async () => {
      const results = await Promise.all([runSetup('a@acme.test'), runSetup('b@acme.test')]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });
    it('rejects a weak password with a helpful message', async () => {
      const res = await request(http())
        .post('/api/v1/setup')
        .send({
          adminName: 'A',
          adminEmail: 'a@b.test',
          adminPassword: 'short',
          organizationName: 'Acme',
        })
        .expect(422);
      expect(res.body.error.message).toMatch(/at least 10/);
    });
  });

  describe('authentication', () => {
    it('signs in, returns the profile, signs out and then is refused', async () => {
      await runSetup().expect(201);
      const { agent, res } = await signIn('owner@acme.test');
      expect(res.status).toBe(200);
      const me = await agent.get('/api/v1/me').expect(200);
      expect(me.body).toMatchObject({
        role: 'OWNER',
        organization: { name: 'Acme QA' },
        user: { email: 'owner@acme.test' },
      });
      await agent.post('/api/v1/auth/sign-out').set('Origin', ORIGIN).send({}).expect(200);
      await agent.get('/api/v1/me').expect(401);
    });
    it('remember me keeps the sign-in cookie for 30 days; without it the cookie ends with the browser', async () => {
      await runSetup().expect(201);
      const cookieFor = async (rememberMe: boolean) => {
        const res = await request(http())
          .post('/api/v1/auth/sign-in/email')
          .set('Origin', ORIGIN)
          .send({ email: 'owner@acme.test', password: PASSWORD, rememberMe })
          .expect(200);
        const cookies = res.headers['set-cookie'] as unknown as string[];
        return cookies.find((c) => c.includes('session_token'))!;
      };
      expect(await cookieFor(true)).toMatch(/Max-Age=2592000/i);
      expect(await cookieFor(false)).not.toMatch(/Max-Age|Expires/i);
    });

    it('refuses a wrong password and unauthenticated calls', async () => {
      await runSetup().expect(201);
      expect((await signIn('owner@acme.test', 'wrong password!!')).res.status).toBe(401);
      await request(http()).get('/api/v1/me').expect(401);
    });
    it('has no open signup', async () => {
      const res = await request(http())
        .post('/api/v1/auth/sign-up/email')
        .set('Origin', ORIGIN)
        .send({ email: 'x@y.test', password: PASSWORD, name: 'X' });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await prisma.user.count()).toBe(0);
    });
    it('never returns the password hash', async () => {
      await runSetup().expect(201);
      const { agent } = await signIn('owner@acme.test');
      const me = await agent.get('/api/v1/me').expect(200);
      expect(JSON.stringify(me.body)).not.toMatch(/password|scrypt/i);
    });
    it('admin-made reset link lets a member choose a new password', async () => {
      const { agent, orgId } = await ownerSession();
      await addMember(agent, orgId, 'qa@acme.test', 'QA_ENGINEER');
      const members = await agent.get(`/api/v1/organizations/${orgId}/members`).expect(200);
      const qa = members.body.items.find((m: { email: string }) => m.email === 'qa@acme.test');
      const { body } = await agent.post(`/api/v1/members/${qa.id}/reset-link`).expect(200);
      const token = new URL(body.link).pathname.split('/').pop()!;
      await request(http())
        .post('/api/v1/auth/reset-password')
        .set('Origin', ORIGIN)
        .send({ token, newPassword: 'a brand new password' })
        .expect(200);
      expect((await signIn('qa@acme.test')).res.status).toBe(401);
      expect((await signIn('qa@acme.test', 'a brand new password')).res.status).toBe(200);
      const log = await agent
        .get(`/api/v1/organizations/${orgId}/audit-events?action=auth.password_reset`)
        .expect(200);
      expect(log.body.items).toHaveLength(1);
    });
  });

  describe('invitations', () => {
    it('creates a single-use link that stores only a hash and expires in 7 days', async () => {
      const { agent, orgId } = await ownerSession();
      const res = await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'Qa@Acme.test', role: 'QA_ENGINEER' })
        .expect(201);
      const token = new URL(res.body.link).searchParams.get('token')!;
      const row = await prisma.invitation.findFirstOrThrow();
      expect(row.email).toBe('qa@acme.test');
      expect(row.tokenHash).toBe(hashToken(token));
      expect(JSON.stringify(row)).not.toContain(token);
      const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThan(7.01);
      const look = await request(http())
        .get(`/api/v1/invitations/lookup?token=${token}`)
        .expect(200);
      expect(look.body).toEqual({
        organizationName: 'Acme QA',
        email: 'qa@acme.test',
        role: 'QA_ENGINEER',
      });
      await request(http())
        .post('/api/v1/invitations/accept')
        .send({ token, name: 'Quinn', password: PASSWORD })
        .expect(204);
      await request(http())
        .post('/api/v1/invitations/accept')
        .send({ token, name: 'Quinn', password: PASSWORD })
        .expect(404);
      const { agent: qa } = await signIn('qa@acme.test');
      expect((await qa.get('/api/v1/me')).body.role).toBe('QA_ENGINEER');
    });
    it('rejects expired, revoked and unknown links', async () => {
      const { agent, orgId } = await ownerSession();
      const a = await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'a@acme.test', role: 'VIEWER' })
        .expect(201);
      const b = await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'b@acme.test', role: 'VIEWER' })
        .expect(201);
      const tokenA = new URL(a.body.link).searchParams.get('token')!;
      const tokenB = new URL(b.body.link).searchParams.get('token')!;
      await prisma.invitation.update({
        where: { id: a.body.invitation.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expired = await request(http())
        .get(`/api/v1/invitations/lookup?token=${tokenA}`)
        .expect(404);
      expect(expired.body.error.message).toMatch(/expired/);
      await agent.post(`/api/v1/invitations/${b.body.invitation.id}/revoke`).expect(204);
      await request(http()).get(`/api/v1/invitations/lookup?token=${tokenB}`).expect(404);
      await request(http()).get('/api/v1/invitations/lookup?token=nope-nope-nope').expect(404);
      const list = await agent.get(`/api/v1/organizations/${orgId}/invitations`).expect(200);
      expect(list.body.items.map((i: { status: string }) => i.status).sort()).toEqual([
        'EXPIRED',
        'REVOKED',
      ]);
    });
    it('resend gives a new link, kills the old one and restarts the 7 days', async () => {
      const { agent, orgId } = await ownerSession();
      const first = await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'a@acme.test', role: 'VIEWER' })
        .expect(201);
      await prisma.invitation.update({
        where: { id: first.body.invitation.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const again = await agent
        .post(`/api/v1/invitations/${first.body.invitation.id}/resend`)
        .expect(200);
      const oldToken = new URL(first.body.link).searchParams.get('token')!;
      const newToken = new URL(again.body.link).searchParams.get('token')!;
      expect(newToken).not.toBe(oldToken);
      await request(http()).get(`/api/v1/invitations/lookup?token=${oldToken}`).expect(404);
      await request(http()).get(`/api/v1/invitations/lookup?token=${newToken}`).expect(200);
    });
    it('refuses duplicates and people who already have an account', async () => {
      const { agent, orgId } = await ownerSession();
      await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'a@acme.test', role: 'VIEWER' })
        .expect(201);
      await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'a@acme.test', role: 'VIEWER' })
        .expect(409);
      await agent
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'owner@acme.test', role: 'VIEWER' })
        .expect(409);
    });
    it('rate limits the public lookup endpoint', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 32; i++)
        codes.push(
          (await request(http()).get('/api/v1/invitations/lookup?token=aaaaaaaaaaaa')).status,
        );
      expect(codes).toContain(429);
    });
  });

  describe('roles and members', () => {
    it('viewers and QA engineers cannot manage members or read the audit log', async () => {
      const { agent: owner, orgId } = await ownerSession();
      const viewer = await addMember(owner, orgId, 'v@acme.test', 'VIEWER');
      const qa = await addMember(owner, orgId, 'q@acme.test', 'QA_ENGINEER');
      for (const who of [viewer, qa]) {
        const res = await who
          .post(`/api/v1/organizations/${orgId}/invitations`)
          .send({ email: 'z@acme.test', role: 'VIEWER' })
          .expect(403);
        expect(res.body.error.message).toMatch(/Admin or Owner/);
        await who.get(`/api/v1/organizations/${orgId}/audit-events`).expect(403);
        await who.patch(`/api/v1/organizations/${orgId}`).send({ name: 'Hacked' }).expect(403);
        await who.get(`/api/v1/organizations/${orgId}/members`).expect(200); // everyone can see the team
      }
    });
    it('admins manage non-owners but cannot touch owners or create owners', async () => {
      const { agent: owner, orgId } = await ownerSession();
      const admin = await addMember(owner, orgId, 'a@acme.test', 'ADMIN');
      await addMember(owner, orgId, 'v@acme.test', 'VIEWER');
      const members = (await owner.get(`/api/v1/organizations/${orgId}/members`)).body.items as {
        id: string;
        email: string;
      }[];
      const ownerM = members.find((m) => m.email === 'owner@acme.test')!;
      const viewerM = members.find((m) => m.email === 'v@acme.test')!;
      await admin.patch(`/api/v1/members/${viewerM.id}`).send({ role: 'QA_ENGINEER' }).expect(200);
      await admin.patch(`/api/v1/members/${viewerM.id}`).send({ role: 'OWNER' }).expect(403);
      await admin.patch(`/api/v1/members/${ownerM.id}`).send({ role: 'VIEWER' }).expect(403);
      await admin.delete(`/api/v1/members/${ownerM.id}`).expect(403);
      await admin
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email: 'o@acme.test', role: 'OWNER' })
        .expect(403);
      await admin
        .post(`/api/v1/organizations/${orgId}/transfer-ownership`)
        .send({ memberId: viewerM.id })
        .expect(403);
    });
    it('protects the last owner from demotion and removal', async () => {
      const { agent: owner, orgId } = await ownerSession();
      const ownerM = (await owner.get('/api/v1/me')).body;
      const members = (await owner.get(`/api/v1/organizations/${orgId}/members`)).body.items as {
        id: string;
        userId: string;
      }[];
      const mine = members.find((m) => m.userId === ownerM.user.id)!;
      await owner.patch(`/api/v1/members/${mine.id}`).send({ role: 'ADMIN' }).expect(409);
      await owner.delete(`/api/v1/members/${mine.id}`).expect(409);
      // with a second owner, demotion works
      await addMember(owner, orgId, 'o2@acme.test', 'OWNER');
      await owner.patch(`/api/v1/members/${mine.id}`).send({ role: 'ADMIN' }).expect(200);
    });
    it('two owners cannot demote each other at the same moment', async () => {
      const { agent: owner, orgId } = await ownerSession();
      const second = await addMember(owner, orgId, 'o2@acme.test', 'OWNER');
      const members = (await owner.get(`/api/v1/organizations/${orgId}/members`)).body.items as {
        id: string;
        email: string;
      }[];
      const m1 = members.find((m) => m.email === 'owner@acme.test')!;
      const m2 = members.find((m) => m.email === 'o2@acme.test')!;
      const [a, b] = await Promise.all([
        owner.patch(`/api/v1/members/${m2.id}`).send({ role: 'VIEWER' }),
        second.patch(`/api/v1/members/${m1.id}`).send({ role: 'VIEWER' }),
      ]);
      expect([a.status, b.status].filter((s) => s === 200)).toHaveLength(1);
      expect(await prisma.member.count({ where: { role: 'OWNER' } })).toBe(1);
    });
    it('removing a member ends their sessions straight away', async () => {
      const { agent: owner, orgId } = await ownerSession();
      const viewer = await addMember(owner, orgId, 'v@acme.test', 'VIEWER');
      await viewer.get('/api/v1/me').expect(200);
      const members = (await owner.get(`/api/v1/organizations/${orgId}/members`)).body.items as {
        id: string;
        email: string;
      }[];
      await owner
        .delete(`/api/v1/members/${members.find((m) => m.email === 'v@acme.test')!.id}`)
        .expect(204);
      await viewer.get('/api/v1/me').expect(401);
    });
    it('transfers ownership', async () => {
      const { agent: owner, orgId } = await ownerSession();
      await addMember(owner, orgId, 'a@acme.test', 'ADMIN');
      const members = (await owner.get(`/api/v1/organizations/${orgId}/members`)).body.items as {
        id: string;
        email: string;
      }[];
      await owner
        .post(`/api/v1/organizations/${orgId}/transfer-ownership`)
        .send({ memberId: members.find((m) => m.email === 'a@acme.test')!.id })
        .expect(204);
      expect((await owner.get('/api/v1/me')).body.role).toBe('ADMIN');
    });
  });

  describe('tenant isolation', () => {
    it("a member of one organization cannot see or change another's data", async () => {
      const { agent: ownerA, orgId: orgA } = await ownerSession();
      const orgB = await prisma.organization.create({
        data: { name: 'Other Co', slug: 'other-co' },
      });
      const outsiderUser = await prisma.user.create({
        data: { id: 'u-b', name: 'Bea', email: 'bea@other.test', emailVerified: true },
      });
      const memberB = await prisma.member.create({
        data: { organizationId: orgB.id, userId: outsiderUser.id, role: 'OWNER' },
      });
      const invB = await prisma.invitation.create({
        data: {
          organizationId: orgB.id,
          email: 'x@other.test',
          role: 'VIEWER',
          tokenHash: 'h',
          expiresAt: new Date(Date.now() + 1e9),
          invitedById: outsiderUser.id,
        },
      });
      await ownerA.get(`/api/v1/organizations/${orgB.id}/members`).expect(404);
      await ownerA.get(`/api/v1/organizations/${orgB.id}/invitations`).expect(404);
      await ownerA.get(`/api/v1/organizations/${orgB.id}/audit-events`).expect(404);
      await ownerA.patch(`/api/v1/organizations/${orgB.id}`).send({ name: 'Mine now' }).expect(404);
      await ownerA
        .post(`/api/v1/organizations/${orgB.id}/invitations`)
        .send({ email: 'e@x.test', role: 'VIEWER' })
        .expect(404);
      await ownerA.patch(`/api/v1/members/${memberB.id}`).send({ role: 'VIEWER' }).expect(404);
      await ownerA.delete(`/api/v1/members/${memberB.id}`).expect(404);
      await ownerA.post(`/api/v1/invitations/${invB.id}/revoke`).expect(404);
      await ownerA.get(`/api/v1/organizations/${orgA}/members`).expect(200);
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: orgB.id } })).name).toBe(
        'Other Co',
      );
    });
  });

  describe('audit log', () => {
    it('records sign-ins, role changes, invitations and removals, and filters them', async () => {
      const { agent: owner, orgId } = await ownerSession();
      await addMember(owner, orgId, 'v@acme.test', 'VIEWER');
      const members = (await owner.get(`/api/v1/organizations/${orgId}/members`)).body.items as {
        id: string;
        email: string;
      }[];
      const vm = members.find((m) => m.email === 'v@acme.test')!;
      await owner.patch(`/api/v1/members/${vm.id}`).send({ role: 'QA_ENGINEER' }).expect(200);
      await owner.delete(`/api/v1/members/${vm.id}`).expect(204);
      const all = await owner.get(`/api/v1/organizations/${orgId}/audit-events`).expect(200);
      const actions = all.body.items.map((e: { action: string }) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'setup.completed',
          'auth.sign_in',
          'invitation.created',
          'invitation.accepted',
          'member.role_changed',
          'member.removed',
        ]),
      );
      expect(JSON.stringify(all.body)).not.toMatch(/token|password/i);
      const only = await owner
        .get(`/api/v1/organizations/${orgId}/audit-events?action=member.role_changed`)
        .expect(200);
      expect(only.body.items).toHaveLength(1);
      expect(only.body.items[0]).toMatchObject({
        actorName: 'Olive Owner',
        metadata: { from: 'VIEWER', to: 'QA_ENGINEER' },
      });
      const page1 = await owner
        .get(`/api/v1/organizations/${orgId}/audit-events?limit=2`)
        .expect(200);
      expect(page1.body.items).toHaveLength(2);
      expect(page1.body.nextCursor).toBeTruthy();
      const page2 = await owner
        .get(`/api/v1/organizations/${orgId}/audit-events?limit=2&cursor=${page1.body.nextCursor}`)
        .expect(200);
      expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
    });
  });
});
