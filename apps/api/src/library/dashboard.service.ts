import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import type { Prisma, PrismaClient } from '@flowtest/db';
import { AccessService } from '../accounts/access.service.js';
import { PRISMA } from '../common/tokens.js';
import { PROVIDERS } from './dashboard-widgets.js';

@Injectable()
export class DashboardService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  private parse(raw: unknown): C.SaveLayoutInput['widgets'] {
    const r = C.SaveLayoutSchema.safeParse({ widgets: raw });
    // A widget removed by an upgrade is dropped rather than breaking the page.
    if (r.success) return r.data.widgets;
    const ok = Array.isArray(raw)
      ? raw.filter((w) => C.WidgetPlacementSchema.safeParse(w).success)
      : [];
    return C.SaveLayoutSchema.safeParse({ widgets: ok }).success
      ? C.SaveLayoutSchema.parse({ widgets: ok }).widgets
      : C.DEFAULT_LAYOUT;
  }

  private available(role: Parameters<typeof C.can>[0]) {
    return C.WIDGETS.filter((w) => !('adminOnly' in w) || C.can(role, 'org.settings')).map((w) => ({
      id: w.id,
      title: w.title,
      kind: w.kind,
    }));
  }

  async layout(userId: string): Promise<C.DashboardLayout> {
    const m = await this.access.organizationOf(userId);
    const [mine, org] = await Promise.all([
      this.prisma.dashboardLayout.findUnique({
        where: { organizationId_userId: { organizationId: m.organizationId, userId } },
      }),
      this.prisma.dashboardLayout.findUnique({
        where: { organizationId_userId: { organizationId: m.organizationId, userId: '' } },
      }),
    ]);
    const available = this.available(m.role);
    const allowed = new Set(available.map((a) => a.id));
    const pick = (raw: unknown) => this.parse(raw).filter((w) => allowed.has(w.id));
    if (mine) return { widgets: pick(mine.widgets), source: 'personal', available };
    if (org) return { widgets: pick(org.widgets), source: 'organization', available };
    return { widgets: pick(C.DEFAULT_LAYOUT), source: 'builtin', available };
  }

  async save(userId: string, input: C.SaveLayoutInput, asDefault: boolean) {
    const m = await this.access.organizationOf(userId);
    if (asDefault && !C.can(m.role, 'org.settings'))
      throw new NotFoundException('Only an Owner or Admin can set the dashboard for everyone.');
    const allowed = new Set(this.available(m.role).map((a) => a.id));
    const widgets = input.widgets.filter((w) => allowed.has(w.id));
    const key = { organizationId: m.organizationId, userId: asDefault ? '' : userId };
    await this.prisma.dashboardLayout.upsert({
      where: { organizationId_userId: key },
      create: { ...key, widgets: widgets as unknown as Prisma.InputJsonValue },
      update: { widgets: widgets as unknown as Prisma.InputJsonValue },
    });
    return this.layout(userId);
  }

  async reset(userId: string) {
    const m = await this.access.organizationOf(userId);
    await this.prisma.dashboardLayout.deleteMany({
      where: { organizationId: m.organizationId, userId },
    });
    return this.layout(userId);
  }

  async widget(userId: string, id: string, query: C.WidgetQuery) {
    const m = await this.access.organizationOf(userId);
    const provider = (PROVIDERS as Record<string, (typeof PROVIDERS)[C.WidgetId]>)[id];
    if (!provider) throw new NotFoundException('That widget does not exist.');
    if (query.projectId) {
      const p = await this.prisma.project.findFirst({
        where: { id: query.projectId, organizationId: m.organizationId },
      });
      if (!p) throw new NotFoundException('That project was not found.');
    }
    return provider({
      prisma: this.prisma,
      organizationId: m.organizationId,
      role: m.role,
      query,
    });
  }
}
