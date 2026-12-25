# Tabs and cards redesign: plan (Phase 14, task 1)

Status: plan and assets only. A first implementation (PR 113) was reverted on 2026-12-20 because the UI looked wrong; redo later with a stronger model. No app code uses these files.

## Tab bar usages found

Route tab bars (all go through the shared `FolderTabs`, `apps/web/src/components/ui/folder-tabs.tsx`):

- `apps/web/src/app/projects/[projectId]/layout.tsx`: Library (Suites, Tests or API tests, Groups, Pages, Data tables), Execution (Runs, Schedules, Reports, Metrics), Config (Environments, Settings).
- `apps/web/src/app/settings/page.tsx`: jump-link tabs (`#section`), colors from `TAB_COLORS`.
- Integrations page (`/integrations`, nav key `nav.integrations`) has no tab bar yet; its folder cards are the Admin-style cards. If it gets tabs, use `FolderTabs`.

Hand-rolled `role="tablist"` bars (not using `FolderTabs`, need migrating or styling with the same classes):

- `apps/web/src/components/response-panel.tsx:84` (API response tabs)
- `apps/web/src/components/connect-claude.tsx:154` (Claude/Codex connect tabs, has `tabpanel`)
- `apps/web/src/app/projects/[projectId]/tests/[testId]/page.tsx:295` (test editor)
- `apps/web/src/app/projects/[projectId]/import/page.tsx:124` (OpenAPI import method, has `tabpanel`)

## Palette (three colors, one per section, not per tab)

Tab text is chosen per background. All pairs verified WCAG AA (ratio shown).

| Section | Mode | Inactive (text on bg) | Hover | Active |
|---|---|---|---|---|
| Teal: Library | light | #0b4f47 on #d9f0ec 7.9 | #0b4f47 on #c3e6e0 7.1 | #ffffff on #0f766e 5.5 |
| Teal | dark | #a8e6dc on #12332f 9.8 | #c4f1ea on #1a4741 8.5 | #06201d on #5fd3c2 9.4 |
| Gold: Execution | light | #6b3a00 on #f8e8c8 7.8 | #6b3a00 on #f2d9a6 6.8 | #ffffff on #9a5400 5.8 |
| Gold | dark | #f3d08a on #3a2c10 9.2 | #f8e0ac on #4d3a14 8.4 | #2a1a00 on #e8b85c 9.2 |
| Indigo: Config, Settings, Integrations | light | #2c3a8c on #e1e5fa 8.0 | #2c3a8c on #cdd4f5 6.9 | #ffffff on #3d4fb8 7.0 |
| Indigo | dark | #c3ccff on #1c2350 9.5 | #dde2ff on #283270 9.2 | #10163a on #9fb0ff 8.5 |

Settings jump-link tabs use indigo (one color, not the rainbow `TAB_COLORS`).

## Cards (exactly two colors)

| Card | Light bg | Dark bg | Text light / muted | Text dark / muted |
|---|---|---|---|---|
| UI (test case) project/suite | #e6f5f1 | #13302b | #0f1b1a 15.7 / #4f5c56 6.2 | #e8f1f0 12.3 / #9db5b2 6.5 |
| API project/suite | #e8ebfb | #1b2247 | #0f1b1a 14.9 / #4a5163 6.7 | #e8f1f0 13.4 / #aab4d6 7.5 |

Focus rings keep `--ft-focus`. Never rely on color alone: cards also show a kind label (UI / API).

## Icons

`apps/web/public/tab-icons/*.svg`: 24x24 line icons, `stroke="currentColor"`, one per tab: suites, tests, groups, pages, data-tables, api, runs, schedules, reports, metrics, environments, settings, integrations, git, slack, email, claude, about. Preview: `_preview.png`. Shown inside a 28px circle filled with the tab's tint (inactive) or a translucent white/black (active); `aria-hidden`, label text stays the accessible name. Inline them as a small `TabIcon` component (a map of name to path data) rather than `<img>` so `currentColor` works.

## Implementation

1. `packages/ui/src/tokens.css`: add `--ft-tab-{teal,gold,indigo}-{bg,bg-hover,fg,active-bg,active-fg}` and `--ft-card-ui-{bg,fg,muted}`, `--ft-card-api-*`, with `.dark` overrides from the tables above. Expose in the Tailwind theme.
2. `folder-tabs.tsx`: keep the name and `FolderTab` type; replace `color` with `tone: 'teal' | 'gold' | 'indigo'` and add optional `icon`. Pill/card shape: rounded-xl, soft `shadow-card`, active tab with subtle gradient, `transition-colors`, `motion-reduce` respected. Row scrolls horizontally on narrow screens (already `overflow-x-auto`); min height 44px. Hover uses brightness or the hover token, never opacity on gold (axe failure before).
3. Callers: `layout.tsx` passes tone by section; `settings/page.tsx` drops `TAB_COLORS`.
4. Add a `Tabs` (role tablist, arrow-key navigation, `aria-selected`) variant from the same styles and migrate the four hand-rolled bars.
5. Project and suite cards (`projects/page.tsx` and the suites page): background from the kind tokens.

## Test checklist

- Every tab on Library, Execution, Config, Settings, Integrations navigates and shows the right active tab (existing e2e).
- Keyboard: Tab reaches the bar, Enter activates links; tablist bars support arrow keys; `aria-current` and `aria-selected` preserved.
- axe passes in light and dark (contrast, target size) on each section; screenshot at 360px width shows no overflow.
- API vs UI cards show different colors, both themes; text contrast spot-checked.
- Unit/lint/typecheck green; update any e2e that depends on tab colors or `TAB_COLORS`.
