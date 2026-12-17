import { z } from './zod.js';

/**
 * The built-in dashboard widgets. A client-specific widget is one more entry here, one more provider in
 * apps/api/src/library/dashboard-widgets.ts and nothing else: the web app draws any widget from its data shape.
 */
export const WIDGETS = [
  { id: 'passRateTrend', title: 'Pass rate over time', kind: 'trend' },
  { id: 'passRateByType', title: 'Pass rate by test type', kind: 'table' },
  { id: 'recentRuns', title: 'Recent runs', kind: 'table' },
  { id: 'flakyTests', title: 'Flaky tests', kind: 'table' },
  { id: 'slowestTests', title: 'Slowest tests', kind: 'table' },
  { id: 'healedLocators', title: 'Healed locators', kind: 'table' },
  { id: 'failuresByCause', title: 'Failures by cause', kind: 'table' },
  { id: 'apiResponseTimes', title: 'API response times', kind: 'table' },
  { id: 'scheduleStatus', title: 'Schedules', kind: 'table' },
] as const;
export type WidgetId = (typeof WIDGETS)[number]['id'];
export const WidgetIdSchema = z.enum(WIDGETS.map((w) => w.id) as [WidgetId, ...WidgetId[]]);

export const WIDGET_SIZES = ['s', 'm', 'l'] as const;
export const WidgetPlacementSchema = z.object({
  id: WidgetIdSchema,
  size: z.enum(WIDGET_SIZES).default('m'),
});
export const SaveLayoutSchema = z.object({
  widgets: z
    .array(WidgetPlacementSchema)
    .max(20)
    .refine((w) => new Set(w.map((x) => x.id)).size === w.length, {
      message: 'Each widget can be on the dashboard once.',
    }),
});
export const DEFAULT_LAYOUT: z.output<typeof SaveLayoutSchema>['widgets'] = [
  { id: 'passRateTrend', size: 'm' },
  { id: 'passRateByType', size: 's' },
  { id: 'recentRuns', size: 'm' },
  { id: 'failuresByCause', size: 'm' },
  { id: 'flakyTests', size: 'm' },
  { id: 'scheduleStatus', size: 's' },
  { id: 'healedLocators', size: 's' },
];
export const DashboardLayoutSchema = z.object({
  widgets: z.array(WidgetPlacementSchema),
  /** Where the layout comes from: the person's own, the organization's default, or the built-in one. */
  source: z.enum(['personal', 'organization', 'builtin']),
  /** Widgets this person may add (an admin-only widget is not offered to others). */
  available: z.array(
    z.object({ id: WidgetIdSchema, title: z.string(), kind: z.enum(['trend', 'table', 'stat']) }),
  ),
});

export const WidgetQuerySchema = z.object({
  projectId: z.string().optional(),
  environmentId: z.string().optional(),
  days: z.coerce
    .number()
    .int()
    .refine((d) => [7, 14, 30, 90].includes(d), { message: 'Choose 7, 14, 30 or 90 days.' })
    .default(30),
});

export const WidgetDataSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('trend'),
    unit: z.enum(['percent', 'ms', 'count']),
    points: z.array(z.object({ label: z.string(), value: z.number(), total: z.number() })),
  }),
  z.object({
    kind: z.literal('table'),
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string())),
    /** Shown when there are no rows, in plain words. */
    empty: z.string(),
  }),
  z.object({ kind: z.literal('stat'), value: z.string(), caption: z.string() }),
]);
export type WidgetData = z.output<typeof WidgetDataSchema>;
export type DashboardLayout = z.output<typeof DashboardLayoutSchema>;
export type SaveLayoutInput = z.output<typeof SaveLayoutSchema>;
export type WidgetQuery = z.output<typeof WidgetQuerySchema>;
