import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { checkTarget, type SecretBox } from '@flowtest/server-kit';
import type { Env } from '../config.js';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';

type EnvRow = {
  id: string;
  projectId: string;
  name: string;
  baseUrl: string;
  username: string | null;
  password: string | null;
  isDefault: boolean;
};
type VarRow = {
  id: string;
  projectId: string;
  environmentId: string | null;
  key: string;
  value: string;
  isSecret: boolean;
};

const envShape = (e: EnvRow) => ({
  id: e.id,
  projectId: e.projectId,
  name: e.name,
  baseUrl: e.baseUrl,
  username: e.username,
  hasPassword: e.password !== null,
  isDefault: e.isDefault,
});

/** Secret values never leave the API in a normal response. */
const varShape = (v: VarRow) => ({
  id: v.id,
  projectId: v.projectId,
  environmentId: v.environmentId,
  key: v.key,
  value: v.isSecret ? null : v.value,
  isSecret: v.isSecret,
  hasValue: v.value !== '',
});

@Injectable()
export class EnvironmentsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(ENV) private readonly env: Env,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- environments ----
  async listEnvironments(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.environment.findMany({
      where: { projectId },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    return { items: rows.map(envShape) };
  }

  /** Refuses addresses no test should reach (cloud metadata, and private networks when the install blocks them). */
  private async assertTarget(address: string) {
    const check = await checkTarget(address, {
      blockPrivate: this.env.BLOCK_PRIVATE_TARGETS,
      allowHosts: this.env.TARGET_ALLOW_HOSTS,
      resolve: false,
    });
    if (!check.ok) throw new UnprocessableEntityException(check.reason);
  }

  async createEnvironment(
    userId: string,
    projectId: string,
    input: z.output<typeof C.CreateEnvironmentSchema>,
  ) {
    const { project } = await this.lib.project(userId, projectId, 'environments.manage', true);
    await this.assertTarget(input.baseUrl);
    try {
      const env = await this.prisma.$transaction(async (tx) => {
        const hasAny = (await tx.environment.count({ where: { projectId } })) > 0;
        const isDefault = input.isDefault === true || !hasAny;
        if (isDefault) {
          await tx.environment.updateMany({ where: { projectId }, data: { isDefault: false } });
        }
        return tx.environment.create({
          data: {
            projectId,
            name: input.name,
            baseUrl: input.baseUrl,
            username: input.username || null,
            password: input.password ? this.box.encrypt(input.password) : null,
            isDefault,
          },
        });
      });
      await this.audit.record({
        action: 'environment.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'environment',
        resourceId: env.id,
        metadata: { name: env.name },
      });
      return envShape(env);
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(
          'This project already has an environment with that name. Choose a different name.',
        );
      throw e;
    }
  }

  async updateEnvironment(
    userId: string,
    id: string,
    input: z.output<typeof C.UpdateEnvironmentSchema>,
  ) {
    const { env, project } = await this.lib.environment(userId, id, 'environments.manage');
    if (input.isDefault === false && env.isDefault) {
      throw new UnprocessableEntityException(
        'A project needs a default environment. Make another environment the default instead.',
      );
    }
    if (input.baseUrl !== undefined) await this.assertTarget(input.baseUrl);
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (input.isDefault) {
          await tx.environment.updateMany({
            where: { projectId: env.projectId },
            data: { isDefault: false },
          });
        }
        return tx.environment.update({
          where: { id },
          data: {
            ...(input.name !== undefined && { name: input.name }),
            ...(input.baseUrl !== undefined && { baseUrl: input.baseUrl }),
            ...(input.username !== undefined && { username: input.username || null }),
            ...(input.password !== undefined && {
              password: input.password ? this.box.encrypt(input.password) : null,
            }),
            ...(input.isDefault && { isDefault: true }),
          },
        });
      });
      await this.audit.record({
        action: 'environment.updated',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'environment',
        resourceId: id,
        // Field names only: a password value never reaches the audit log.
        metadata: { fields: Object.keys(input).join(',') },
      });
      return envShape(updated);
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(
          'This project already has an environment with that name. Choose a different name.',
        );
      throw e;
    }
  }

  async deleteEnvironment(userId: string, id: string) {
    const { env, project } = await this.lib.environment(userId, id, 'environments.manage');
    await this.prisma.$transaction(async (tx) => {
      await tx.environment.delete({ where: { id } });
      if (env.isDefault) {
        const next = await tx.environment.findFirst({
          where: { projectId: env.projectId },
          orderBy: { createdAt: 'asc' },
        });
        if (next)
          await tx.environment.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    await this.audit.record({
      action: 'environment.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'environment',
      resourceId: id,
      metadata: { name: env.name },
    });
  }

  // ---- request headers ----
  private headerShape(h: {
    id: string;
    name: string;
    action: string;
    value: string;
    isSecret: boolean;
    enabled: boolean;
    appliesTo: string;
  }) {
    return {
      id: h.id,
      name: h.name,
      action: h.action === 'remove' ? ('remove' as const) : ('set' as const),
      value: h.isSecret ? null : h.value,
      hasValue: h.value !== '',
      isSecret: h.isSecret,
      enabled: h.enabled,
      appliesTo: h.appliesTo === 'all' ? ('all' as const) : ('site' as const),
    };
  }

  async listHeaders(userId: string, environmentId: string) {
    const { env } = await this.lib.environment(userId, environmentId, 'content.read');
    const rows = await this.prisma.environmentHeader.findMany({
      where: { environmentId: env.id },
      orderBy: { position: 'asc' },
    });
    return { items: rows.map((h) => this.headerShape(h)) };
  }

  /** Saves the whole list in order. A secret header sent without a value keeps the value it has. */
  async setHeaders(
    userId: string,
    environmentId: string,
    input: z.output<typeof C.SetEnvironmentHeadersSchema>,
  ) {
    const { env, project } = await this.lib.environment(
      userId,
      environmentId,
      'environments.manage',
    );
    const existing = await this.prisma.environmentHeader.findMany({
      where: { environmentId: env.id },
    });
    const byId = new Map(existing.map((h) => [h.id, h]));
    const rows = input.headers.map((h, position) => {
      const old = h.id ? byId.get(h.id) : undefined;
      if (h.action === 'set' && h.value === undefined && !(old && h.isSecret && old.isSecret))
        throw new UnprocessableEntityException(
          `Enter a value for the header ${h.name}, or choose "Remove" to take it off requests.`,
        );
      let value = '';
      if (h.action === 'set') {
        value =
          h.value === undefined
            ? (old?.value ?? '')
            : h.isSecret && h.value !== ''
              ? this.box.encrypt(h.value)
              : h.value;
      }
      return {
        environmentId: env.id,
        position,
        name: h.name,
        action: h.action,
        value,
        isSecret: h.action === 'set' && h.isSecret,
        enabled: h.enabled,
        appliesTo: h.appliesTo,
      };
    });
    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.environmentHeader.deleteMany({ where: { environmentId: env.id } });
      await tx.environmentHeader.createMany({ data: rows });
      return tx.environmentHeader.findMany({
        where: { environmentId: env.id },
        orderBy: { position: 'asc' },
      });
    });
    await this.audit.record({
      action: 'environment.headers_updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'environment',
      resourceId: env.id,
      // Header names only: values never reach the audit log.
      metadata: { headers: input.headers.map((h) => h.name).join(',') },
    });
    return { items: saved.map((h) => this.headerShape(h)) };
  }

  // ---- variables ----
  async listVariables(userId: string, projectId: string, environmentId?: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.variable.findMany({
      where: { projectId, ...(environmentId && { environmentId }) },
      orderBy: [{ key: 'asc' }, { createdAt: 'asc' }],
    });
    return { items: rows.map(varShape) };
  }

  private async assertKeyFree(
    projectId: string,
    environmentId: string | null,
    key: string,
    exceptId?: string,
  ) {
    const clash = await this.prisma.variable.findFirst({
      where: { projectId, environmentId, key, ...(exceptId && { id: { not: exceptId } }) },
    });
    if (clash) {
      throw new ConflictException(
        environmentId
          ? `This environment already has a variable named ${key}. Edit that one instead.`
          : `This project already has a shared variable named ${key}. Edit that one instead.`,
      );
    }
  }

  async createVariable(
    userId: string,
    projectId: string,
    input: z.output<typeof C.CreateVariableSchema>,
  ) {
    const { project } = await this.lib.project(userId, projectId, 'environments.manage', true);
    const environmentId = input.environmentId ?? null;
    if (environmentId) {
      const env = await this.prisma.environment.findFirst({
        where: { id: environmentId, projectId },
      });
      if (!env) throw new NotFoundException('That environment was not found in this project.');
    }
    await this.assertKeyFree(projectId, environmentId, input.key);
    const row = await this.prisma.variable.create({
      data: {
        projectId,
        environmentId,
        key: input.key,
        value: input.isSecret && input.value !== '' ? this.box.encrypt(input.value) : input.value,
        isSecret: input.isSecret,
      },
    });
    await this.audit.record({
      action: 'variable.created',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'variable',
      resourceId: row.id,
      metadata: { key: row.key, isSecret: row.isSecret },
    });
    return varShape(row);
  }

  /** Upsert many variables in one scope. Secrets are encrypted; the audit log gets names only. */
  async saveVariables(
    userId: string,
    projectId: string,
    input: z.output<typeof C.SaveVariablesSchema>,
  ) {
    const { project } = await this.lib.project(userId, projectId, 'environments.manage', true);
    const environmentId = input.environmentId ?? null;
    if (environmentId) {
      const env = await this.prisma.environment.findFirst({
        where: { id: environmentId, projectId },
      });
      if (!env) throw new NotFoundException('That environment was not found in this project.');
    }
    // The last line wins when a name appears twice.
    const byKey = new Map(input.variables.map((v) => [v.key, v]));
    let created = 0;
    let updated = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const v of byKey.values()) {
        const value = v.isSecret && v.value !== '' ? this.box.encrypt(v.value) : v.value;
        const old = await tx.variable.findFirst({
          where: { projectId, environmentId, key: v.key },
        });
        if (old) {
          await tx.variable.update({
            where: { id: old.id },
            data: { value, isSecret: v.isSecret },
          });
          updated += 1;
        } else {
          await tx.variable.create({
            data: { projectId, environmentId, key: v.key, value, isSecret: v.isSecret },
          });
          created += 1;
        }
      }
    });
    await this.audit.record({
      action: 'variable.saved',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: { keys: [...byKey.keys()].join(','), created, updated },
    });
    return { created, updated };
  }

  async updateVariable(userId: string, id: string, input: z.output<typeof C.UpdateVariableSchema>) {
    const { variable, project } = await this.lib.variable(userId, id, 'environments.manage');
    const wantsSecret = input.isSecret ?? variable.isSecret;
    if (input.key && input.key !== variable.key) {
      await this.assertKeyFree(variable.projectId, variable.environmentId, input.key, id);
    }
    let value = variable.value;
    if (input.value !== undefined) {
      value = wantsSecret && input.value !== '' ? this.box.encrypt(input.value) : input.value;
    } else if (wantsSecret && !variable.isSecret && value !== '') {
      value = this.box.encrypt(value); // plain -> secret keeps the existing value
    } else if (!wantsSecret && variable.isSecret) {
      throw new UnprocessableEntityException(
        'To show a secret variable as plain text, enter its value again.',
      );
    }
    const row = await this.prisma.variable.update({
      where: { id },
      data: { key: input.key ?? variable.key, value, isSecret: wantsSecret },
    });
    await this.audit.record({
      action: 'variable.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'variable',
      resourceId: id,
      metadata: {
        key: row.key,
        isSecret: row.isSecret,
        valueChanged: input.value !== undefined,
      },
    });
    return varShape(row);
  }

  async deleteVariable(userId: string, id: string) {
    const { variable, project } = await this.lib.variable(userId, id, 'environments.manage');
    await this.prisma.variable.delete({ where: { id } });
    await this.audit.record({
      action: 'variable.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'variable',
      resourceId: id,
      metadata: { key: variable.key },
    });
  }

  /** Owners and Admins only. Every reveal is written to the audit log (the key name, never the value). */
  async reveal(userId: string, id: string) {
    const { variable, project } = await this.lib.variable(userId, id, 'secrets.view');
    let value = variable.value;
    if (variable.isSecret && value !== '') {
      try {
        value = this.box.decrypt(value);
      } catch {
        throw new ConflictException(
          'This secret cannot be read with this install’s encryption key. Enter the value again to replace it.',
        );
      }
    }
    await this.audit.record({
      action: 'variable.revealed',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'variable',
      resourceId: id,
      metadata: { key: variable.key },
    });
    return { id, value };
  }
}
