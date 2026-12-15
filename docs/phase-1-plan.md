# FlowTest AI Phase 1 implementation plan

Dec 15, 2026 · @jahid

Phase 1 delivers a self-hostable FlowTest install: secure accounts, organizations and projects, a Chrome recorder, a visual test editor and export to plain Playwright TypeScript. Running tests in FlowTest starts in Phase 2. Phase 1 ends on a private staging server on Hostinger.

## Guiding principle: one platform, every client

FlowTest is a reusable, configurable test automation platform that moves from one client to the next unchanged. Every design choice is checked against one question: can the next client get this by configuration, without a code change?

| Mechanism                        | How it delivers reuse                                                                                                                                 | Phase                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| One codebase, versioned releases | Every client runs the same images; no client names or client logic in core code                                                                       | 1                                  |
| Per-install configuration        | Settings, environments, roles and defaults live in the database and .env, editable in the admin UI                                                    | 1                                  |
| Configuration as code            | Export an install's settings to a flowtest.config.json file and import it elsewhere, so a client setup is reproducible and versioned                  | 1                                  |
| Branding                         | Logo, product name and primary color per install                                                                                                      | 1                                  |
| Feature modules                  | Modules such as recorder, data tables and later execution, AI and API testing are switched on or off per install                                      | 1                                  |
| Plugin SDK                       | Custom step types and exporters in a plugins folder, loaded at startup through a versioned plugin API, so client-specific needs never touch core code | 1 (step types), later (more hooks) |
| Portable test libraries          | Project bundles move tests, step groups, data tables and tags between installs                                                                        | 1                                  |
| Starter kit                      | A reusable library of common step groups (login, forms, tables, file upload, navigation) installed into every new client                              | 1                                  |
| Install tooling                  | One-command install, upgrade with rollback, backup and offline bundle                                                                                 | 1                                  |
| Open export                      | Plain Playwright projects that run without FlowTest                                                                                                   | 1                                  |
| Adapters                         | Playwright today; the adapter interface leaves room for others                                                                                        | 1 (interface)                      |

## Purpose and business model

FlowTest is a consultant's toolkit first and a product second. Jahid works with client companies as a test-automation consultant, installs FlowTest on the client's own servers, customizes it for their needs and trains their staff. FlowTest can also be sold as a package, and a hosted version for small clients stays open for later.

That purpose drives five design rules:

- **Self-hosted first.** One install serves one client company. Clients keep their tests and data on their own servers.
- **No lock-in.** Every test exports to plain Playwright TypeScript, so clients can leave with their tests at any time. This is a selling point, not a risk.
- **One codebase.** Client differences come from settings, branding and plugins, never from per-client forks.
- **Easy upgrades.** Playwright and other dependencies can be upgraded without rewriting tests.
- **Easy to use.** The primary user is a manual tester who doesn't write code.

Code lives in [JahidSDET/flowtest-ai](https://github.com/JahidSDET/flowtest-ai).

### Decisions taken

| Area           | Decision                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| Deployment     | Self-hosted Docker Compose bundle per client; Hostinger VPS and domain host the demo and staging site |
| End of Phase 1 | Private staging only, no production clients yet                                                       |
| Recorder       | In Phase 1: record, edit and export. Execution moves to Phase 2                                       |
| Authentication | Better Auth library (v1.7.x) with its NestJS integration and Prisma adapter                           |
| Organizations  | Data model supports many; each user has one active organization, kept in the session                  |
| Signup         | No open signup. An install wizard creates the first admin, who invites everyone else                  |
| Email          | Deferred. Invite and reset links can be copied; the client's own SMTP server is optional              |
| Hosted version | Kept open for later, so the multi-organization model stays                                            |
| Effort         | 20 to 40 hours a week as needed; scope matters more than dates                                        |

## 1. Scope by phase

Phase 1 is done when a client admin can install FlowTest, invite a tester, record a test in Chrome, edit it in plain language and export it as a Playwright file that runs.

### Phase 1: foundation, recorder, editor, export

- **Install:** Docker Compose bundle, first-run wizard that creates the admin, a sample project and default environments.
- **Accounts:** login, logout, sessions, password reset by copyable link, invitations by copyable link.
- **Organizations and roles:** Owner, Admin, QA Engineer and Viewer, enforced on the server.
- **Projects and environments:** create, edit, archive; environments with base URL and variables.
- **Test library:** suites, test cases, tags, drag-and-drop ordering, search, filters and bulk actions.
- **Recorder:** Chrome extension (Manifest V3) that records clicks, typing, navigation and checks, with a screenshot for every step.
- **Visual editor:** plain-language steps, reorder, edit, delete, add checks, reusable step groups and data-driven variables.
- **Export:** generate a Playwright TypeScript project from a test or suite, shown in a read-only code view.
- **Test history:** every save creates a test version that can be viewed and restored.
- **Admin:** branding, system health page, audit log view, test import and export between installs.

### Phase 2: running tests

One-click runs on a job queue with isolated Playwright workers, live progress, run history, logs, failure screenshots and traces, a failure debugging panel, retry, run comparison, browser and environment selection, notifications, CI templates for GitHub Actions, GitLab and Jenkins, and PDF, Excel and CSV reports.

### Later

Self-healing locators, AI test generation with human review, natural-language test creation, AI failure analysis and an assistant chat, customizable dashboard widgets, API testing with OpenAPI import, SSO, editable code with two-way sync, a hosted multi-client version, mobile and desktop testing, and billing.

### Lessons from Katalon Studio

| Katalon strength or weakness           | FlowTest response                                          | Phase   |
| -------------------------------------- | ---------------------------------------------------------- | ------- |
| Reusable keywords and test cases       | Reusable step groups shared across tests                   | 1       |
| Data-driven testing                    | Variables from environments and data tables                | 1       |
| Screenshots and logs                   | Screenshot on every recorded step; run logs and traces     | 1 and 2 |
| Reports, dashboards and CI integration | Run reports, dashboard and CI templates                    | 2       |
| Cross-browser testing                  | Chromium, Firefox and WebKit through Playwright            | 2       |
| Self-healing locators                  | Built on the multi-locator data the recorder already saves | Later   |
| AI-assisted generation                 | Generated tests always need human review before saving     | Later   |
| Vendor lock-in, hard migration         | Open Playwright export; tests are portable                 | 1       |
| Heavy desktop IDE, high memory use     | Lightweight web app plus a small extension                 | 1       |
| Expensive per-seat licensing           | Self-hosted, licensed per client install, no seat counting | 1       |
| Recorded tests hard to maintain        | Plain-language steps, robust locators, reusable groups     | 1       |
| Hard debugging                         | Playwright traces for every failed run                     | 2       |

## 2. Architecture

FlowTest is a modular monolith: one Next.js web app and one NestJS API sharing PostgreSQL, plus a Chrome extension. Workers that run tests join in Phase 2 as separate containers. The API never runs customer test code in its own process.

_Diagram: One domain per install; only the adapter touches Playwright (Phase 1 architecture of one client install)_

Everything a client runs sits behind one Caddy host name. The API is the only service that reads the database, and the Playwright adapter is the only code that knows Playwright exists.

| Layer         | Technology                                                  | Notes                                                                                        |
| ------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Web           | Next.js, React, TypeScript, Tailwind, shadcn/ui             | Server components for the shell, client components with TanStack Query for data              |
| API           | NestJS, TypeScript                                          | REST under /api/v1, OpenAPI spec, Pino JSON logs                                             |
| Auth          | Better Auth 1.7.x, NestJS integration, Prisma adapter       | Database sessions in HttpOnly cookies; organization plugin evaluated for members and invites |
| Database      | PostgreSQL 16, Prisma migrations                            | Large files never stored in the database                                                     |
| File storage  | Storage interface; local disk driver, MinIO driver optional | Step screenshots in Phase 1; traces and videos in Phase 2                                    |
| Contracts     | Zod schemas in a shared package                             | One source of truth: Zod generates OpenAPI, OpenAPI generates the typed web client           |
| Recorder      | Chrome extension, Manifest V3                               | Shares UI components and contracts with the web app                                          |
| Test engine   | FlowTest test format plus a Playwright adapter package      | Only the adapter imports Playwright                                                          |
| Phase 2 queue | pg-boss (preferred) or BullMQ with Redis                    | Decided by ADR at the start of Phase 2                                                       |
| Monorepo      | pnpm workspaces, Turborepo                                  | Pinned Node and pnpm versions                                                                |

### Same-origin routing

The browser only talks to the web app's domain. The reverse proxy (Caddy) sends /api/\* to NestJS and everything else to Next.js. One domain per install keeps cookies simple, removes most CORS setup and makes CSRF protection straightforward. It also means a client installs FlowTest on one host name, such as flowtest.client.com.

### Test format: the core of easy upgrades

Tests are stored in FlowTest's own JSON format, never as Playwright code. Each test version stores a schemaVersion number and an ordered list of steps.

- **Step types:** navigate, click, fill, select, check, hover, press key, wait for, assert visible, assert text, assert URL, assert value, use step group, set variable.
- **Locators:** each target stores several locators ranked by stability: test ID, ARIA role and name, label, text, then CSS. The exporter uses the best one and keeps the rest for future self-healing.
- **Variables:** steps can reference {{variable}} values from the environment or a data table. Secret variables are encrypted at rest, masked in the UI and never written into exported code.
- **Migrations:** when the format changes, a migration function upgrades old tests from version N to N+1. Upgrades run automatically during an install upgrade.

### Playwright adapter

One package, packages/playwright-adapter, turns FlowTest steps into Playwright code (Phase 1) and runs them (Phase 2). Nothing else imports Playwright. Each FlowTest release pins one Playwright version.

- Upgrading Playwright means changing one package and its golden-file tests.
- Generation, export and execution are separate modules behind a common interface, so a Selenium adapter stays possible later.
- Playwright errors are mapped to a common FlowTest error format.
- A weekly Renovate pull request bumps dependencies. CI exports the sample tests and runs them against a demo app, so a breaking change fails in CI before reaching a client.

### Recorder design

- Content scripts are injected only into the tab being recorded.
- Events are captured one at a time, debounced, and sent in small batches with sequence numbers, so a resend never creates duplicate steps.
- Recordings are buffered in extension storage during network drops and synced when the connection returns.
- Controls: start, pause, resume, stop, undo last step, add a check by selecting an element.
- The extension has a setting for the server address, so it works with any client install.

## 3. Repository and workspace

The monorepo lives at [JahidSDET/flowtest-ai](https://github.com/JahidSDET/flowtest-ai), private, with main protected and every change going through a pull request.

```
flowtest-ai/
  apps/
    web/                  Next.js app
    api/                  NestJS API
    extension/            Chrome recorder (Manifest V3)
  packages/
    database/             Prisma schema, migrations, seed
    contracts/            Zod schemas shared by web, API and extension
    test-format/          Test JSON schema, step types, format migrations
    playwright-adapter/   The only package that imports Playwright
    ui/                   Shared React components and design tokens
    config/               TypeScript, ESLint and Prettier presets
  infrastructure/
    compose/              docker-compose.yml for dev, staging and client installs
    caddy/                Reverse proxy config
    scripts/              install, upgrade, backup, restore
  docs/
    PRD.md  ARCHITECTURE.md  DATABASE.md  SECURITY.md
    TEST_FORMAT.md  INSTALL.md  UPGRADE.md  ADMIN_GUIDE.md  USER_GUIDE.md
    adr/                  One file per architecture decision
  .github/workflows/
  CLAUDE.md  package.json  pnpm-workspace.yaml  turbo.json  tsconfig.base.json
```

### Root scripts

| Command                               | What it does                                             |
| ------------------------------------- | -------------------------------------------------------- |
| pnpm dev                              | Runs web, API and extension in watch mode                |
| pnpm build                            | Builds every app and package                             |
| pnpm lint / pnpm typecheck            | Lint and strict type checks across the workspace         |
| pnpm test                             | Unit and integration tests (Vitest)                      |
| pnpm test:e2e                         | Browser tests with Playwright                            |
| pnpm db:migrate / db:seed / db:studio | Prisma migrations, demo data and Prisma Studio           |
| pnpm release                          | Builds versioned Docker images and the extension package |

### Repository rules

- Strict TypeScript; no any without a comment explaining why.
- Packages depend inward only: apps use packages, packages never import apps.
- Pin Node (.nvmrc) and pnpm (packageManager field); CI uses the same versions.
- Never commit .env files, secrets or client data.
- Commit Prisma migrations and review the generated SQL for destructive changes.
- Every user-facing string goes through a translation helper, so the UI can be translated later.

## 4. Database schema

The Phase 1 schema covers identity, organizations, projects, environments and the test library. Execution tables arrive in Phase 2. Better Auth owns its tables (user, session, account, verification), generated through its Prisma adapter; FlowTest adds its fields alongside them.

### Identity and organizations

| Entity          | Key fields                                                                             | Rules                                                                       |
| --------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| User            | id, email, name, emailVerified, image, createdAt, updatedAt                            | Email unique and lowercased; password hash lives in Account, never returned |
| Account         | id, userId, providerId, password (hash)                                                | Better Auth table; SSO providers add rows here later                        |
| Session         | id, userId, token, expiresAt, ipAddress, userAgent, activeOrganizationId               | Opaque token in an HttpOnly cookie; revoked on logout and member removal    |
| Verification    | id, identifier, value, expiresAt                                                       | Password reset and invitation tokens, single use                            |
| Organization    | id, name, slug, logo, settings (JSON), createdAt                                       | Slug unique; settings hold branding and defaults                            |
| Member          | id, organizationId, userId, role, createdAt                                            | Unique (organizationId, userId); at least one Owner always                  |
| Invitation      | id, organizationId, email, role, status, tokenHash, expiresAt, invitedById             | Status PENDING, ACCEPTED, EXPIRED or REVOKED; 7-day expiry                  |
| AuditEvent      | id, organizationId, actorUserId, action, resourceType, resourceId, metadata, createdAt | Append-only; never holds secrets or tokens                                  |
| InstallSettings | id, instanceName, licenseKey, smtpConfig (encrypted), setupCompletedAt                 | One row per install                                                         |

### Projects and test library

| Entity            | Key fields                                                                        | Rules                                                         |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Project           | id, organizationId, name, description, status, createdById                        | Status ACTIVE or ARCHIVED; name unique per organization       |
| Environment       | id, projectId, name, baseUrl, isDefault                                           | Name unique per project                                       |
| Variable          | id, projectId, environmentId (optional), key, value, isSecret                     | Secret values encrypted with AES-256-GCM using an install key |
| DataTable         | id, projectId, name, columns, rows (JSON)                                         | Drives data-driven tests                                      |
| TestSuite         | id, projectId, parentId, name, position                                           | Nested folders; position supports drag-and-drop               |
| TestCase          | id, projectId, suiteId, name, description, status, position, currentVersionId     | Status DRAFT, READY or DEPRECATED                             |
| TestVersion       | id, testCaseId, version, schemaVersion, definition (JSON), createdById, createdAt | Immutable snapshot; every save adds a row                     |
| StepGroup         | id, projectId, name, currentVersionId                                             | Reusable steps; versioned the same way as tests               |
| StepGroupVersion  | id, stepGroupId, version, schemaVersion, definition (JSON)                        | Immutable                                                     |
| Tag / TestCaseTag | id, projectId, name, color / testCaseId, tagId                                    | Tag name unique per project                                   |
| RecordingSession  | id, projectId, userId, status, lastSequence, startedAt                            | Tracks batches so resends are ignored                         |
| Artifact          | id, organizationId, kind, storageKey, mimeType, sizeBytes, createdAt              | Points to a file in storage; never the bytes                  |

Steps live inside TestVersion.definition rather than in their own table. That keeps every version a true snapshot and makes format migrations one function per version. A separate TestStep table can be added later if reporting needs it.

### Schema rules

- UUID primary keys; timestamps as timestamptz in UTC.
- Index every foreign key, plus composite indexes for common filters such as (projectId, status) and (suiteId, position).
- Every tenant query filters by organizationId, reached through project where needed.
- Projects and tests are archived, not deleted. Organizations are never cascade-deleted by accident.
- Phase 2 adds Run, RunResult and StepResult, each pointing at the exact TestVersion that ran.

## 5. Backend API

All endpoints live under /api/v1, are validated by Zod contracts and appear in the generated OpenAPI spec. Better Auth serves its routes under /api/v1/auth. Organization-scoped routes resolve the organization from the session or the resource, never from a browser-supplied ID alone.

### Endpoints

| Area               | Endpoints                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Health             | GET /health (liveness), GET /health/ready (database, storage, migrations)                                                                                     |
| Setup              | GET /setup/status, POST /setup (first admin, organization, sample project; only works once)                                                                   |
| Auth (Better Auth) | sign-up via invite, sign-in, sign-out, get-session, request-password-reset, reset-password, change-password                                                   |
| Me                 | GET /me, PATCH /me, POST /me/active-organization                                                                                                              |
| Organizations      | GET /organizations, PATCH /organizations/:id, GET /organizations/:id/audit-events                                                                             |
| Members            | GET /organizations/:id/members, PATCH /members/:memberId (role), DELETE /members/:memberId, POST /organizations/:id/transfer-ownership                        |
| Invitations        | GET, POST /organizations/:id/invitations; POST /invitations/:id/revoke; POST /invitations/:id/resend; GET /invitations/lookup?token; POST /invitations/accept |
| Projects           | GET, POST /projects; GET, PATCH /projects/:id; POST /projects/:id/archive; POST /projects/:id/unarchive                                                       |
| Environments       | GET, POST /projects/:id/environments; PATCH, DELETE /environments/:id                                                                                         |
| Variables and data | GET, POST /projects/:id/variables; PATCH, DELETE /variables/:id; CRUD /projects/:id/data-tables                                                               |
| Suites             | GET, POST /projects/:id/suites; PATCH, DELETE /suites/:id; POST /suites/reorder                                                                               |
| Test cases         | GET, POST /projects/:id/tests (search, tag and status filters, pagination); GET, PATCH /tests/:id; POST /tests/:id/archive; POST /tests/bulk                  |
| Versions           | GET /tests/:id/versions; GET /tests/:id/versions/:v; POST /tests/:id/versions (save); POST /tests/:id/versions/:v/restore                                     |
| Step groups        | CRUD /projects/:id/step-groups with versions like tests                                                                                                       |
| Tags               | GET, POST /projects/:id/tags; DELETE /tags/:id                                                                                                                |
| Recording          | POST /projects/:id/recordings; POST /recordings/:id/events (sequenced batches); POST /recordings/:id/finish (creates a draft test)                            |
| Artifacts          | POST /artifacts (screenshot upload); GET /artifacts/:id (authorized download)                                                                                 |
| Export             | POST /tests/:id/export; POST /suites/:id/export (returns a zip Playwright project)                                                                            |
| Transfer           | POST /projects/:id/export-bundle; POST /projects/:id/import-bundle (tests, step groups, tags between installs)                                                |
| Admin              | GET /admin/system (version, database, disk, storage, license); PATCH /admin/settings (branding, SMTP, error reporting)                                        |

### Behavior standards

- 201 for creation, 200 for reads and updates, 204 for empty responses.
- 400 invalid input, 401 not signed in, 403 signed in but not allowed, 404 missing or in another organization, 409 conflict.
- Errors use one shape: { error: { code, message, details, requestId } }.
- Lists use cursor pagination with a stable sort and a 50-item default page.
- Every request gets a request ID that appears in logs and error responses.
- Compression and keep-alive are handled by Caddy.

### Role permissions

| Action                                        | Owner | Admin            | QA Engineer | Viewer |
| --------------------------------------------- | ----- | ---------------- | ----------- | ------ |
| Install settings, license, ownership transfer | Yes   | No               | No          | No     |
| Branding, SMTP and organization settings      | Yes   | Yes              | No          | No     |
| Invite members, change roles, remove members  | Yes   | Yes (not Owners) | No          | No     |
| Create and edit projects                      | Yes   | Yes              | Yes         | No     |
| Archive and unarchive projects                | Yes   | Yes              | No          | No     |
| Manage environments and variables             | Yes   | Yes              | Yes         | No     |
| View secret variable values                   | Yes   | Yes              | No          | No     |
| Record, create, edit and archive tests        | Yes   | Yes              | Yes         | No     |
| Manage suites, tags and step groups           | Yes   | Yes              | Yes         | No     |
| Export tests and bundles                      | Yes   | Yes              | Yes         | Yes    |
| View projects, tests and history              | Yes   | Yes              | Yes         | Yes    |
| View audit log                                | Yes   | Yes              | No          | No     |

The last Owner can't be removed or demoted. An organization can have more than one Owner.

## 6. Frontend and user experience

The main user is a manual tester who doesn't write code. The goal everything is measured against: **a new user records, edits and exports their first test in under 10 minutes.**

### Navigation

```
FlowTest (client logo)
  Dashboard
  Projects
    Project
      Tests          suites tree + test table
      Step groups
      Environments and variables
      Data tables
      Settings
  Team               members, invitations
  Settings           organization, branding, account
  Admin              system health, audit log, import/export
```

The left sidebar collapses to icons. Breadcrumbs show the path inside a project. Ctrl+K opens a command palette that searches projects, tests and step groups and runs actions such as "New test" or "Start recording".

### Key screens

| Screen                                 | Must do                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install wizard                         | Create admin, name the organization, upload a logo, create a sample project with demo tests                                                       |
| Sign in, reset password, accept invite | Clear validation, safe error messages, works with copied links when email is off                                                                  |
| Dashboard                              | Project cards with test counts and recent changes; one clear action in the empty state                                                            |
| Test library                           | Suite tree with drag-and-drop, test table with search, tag and status filters, bulk actions, virtualized when large                               |
| Test editor                            | Steps as plain-language sentences with screenshot thumbnails; reorder, edit, insert checks, use step groups and variables; save creates a version |
| Recorder panel (extension)             | Start, pause, resume, stop, undo; live list of captured steps; pick an element to add a check                                                     |
| Export                                 | Read-only, syntax-highlighted code view; download a zip Playwright project or copy one file                                                       |
| Version history                        | List of versions with author and date, side-by-side step diff, restore                                                                            |
| Environments and variables             | Base URLs per environment; secret values masked with show-on-click for allowed roles                                                              |
| Team                                   | Members with roles, pending invites with copy-link, revoke and resend                                                                             |
| Admin                                  | System health, audit log with filters, branding, import and export bundles                                                                        |

### UX rules

- Plain language everywhere: "Click the Sign in button", not a selector.
- Every empty state has one primary action and one line of guidance.
- Permission errors say what's blocked and who can grant access.
- Error messages say how to fix the problem.
- Contextual tooltips on first use and a short onboarding tour, both dismissible.
- Keyboard shortcuts for common actions, listed under ? .
- Color-coded statuses (Draft, Ready, Deprecated) always paired with a text label.
- Light and dark themes; client branding sets the logo and accent color only, so contrast stays safe.
- Desktop first, usable on tablets.
- Accessibility: WCAG 2.2 AA, visible focus, full keyboard use, labelled controls.

### Color palette (draft)

A clean navy-and-blue palette on cool neutrals, set as CSS variables in packages/ui so client branding can override the primary color. Every text color passes WCAG AA (4.5:1) on its background; the ratio shown is against the surface color.

| Token          | Light   | Dark    | Used for                              | Contrast light / dark |
| -------------- | ------- | ------- | ------------------------------------- | --------------------- |
| background     | #F8FAFC | #0B1220 | Page background                       | n/a                   |
| surface        | #FFFFFF | #111827 | Cards, tables, sidebar                | n/a                   |
| border         | #E2E8F0 | #1F2937 | Dividers, input borders               | n/a                   |
| text           | #0F172A | #E5E7EB | Body text, headings                   | 17.9 / 14.3           |
| text-muted     | #475569 | #9CA3AF | Secondary text, labels                | 7.6 / 7.0             |
| primary        | #1D4ED8 | #60A5FA | Buttons, links, focus ring, selection | 6.7 / 7.0             |
| on-primary     | #FFFFFF | #0B1220 | Text on primary buttons               | 6.7 / 7.4             |
| success        | #15803D | #4ADE80 | Passed, Ready                         | 5.0 / 10.2            |
| warning        | #B45309 | #FBBF24 | Flaky, needs review                   | 5.0 / 10.6            |
| danger         | #B91C1C | #F87171 | Failed, destructive actions           | 6.5 / 6.4             |
| info           | #0369A1 | #38BDF8 | Running, tips                         | 5.9 / 8.3             |
| neutral status | #475569 | #9CA3AF | Draft, deprecated                     | 7.6 / 7.0             |

Status colors appear as a small dot or a tinted badge (the color at 12% opacity behind text-colored words) and always carry a text label. Type: Inter for UI text and JetBrains Mono for code, on an 8-pixel spacing scale. This palette is a placeholder to review later.

### Frontend engineering

- One API client generated from OpenAPI, with TanStack Query for caching, retries, deduplication and request cancellation.
- Optimistic updates for renames and reordering; debounced search and filters.
- Charts, the code viewer and the editor load lazily.
- Skeleton screens instead of spinners for page loads.
- Server data lives in TanStack Query only; Zustand only for small UI state if needed.

### Design process

Before building the UI, make a clickable prototype of the install wizard, test library, test editor and recorder panel. Test it with two or three real testers and fix what confuses them. Repeat a short usability check at the end of each milestone.

## 7. Security and operations

Every organization-owned operation checks, on the server, that the signed-in user is a member with the required role. Hiding a button is never the security control.

### Security controls

- Better Auth sessions in HttpOnly, SameSite=Lax cookies, Secure in production; passwords hashed by Better Auth (scrypt by default; Argon2id via its custom hash option if required by a client's policy).
- CSRF protection on state-changing requests through Better Auth's origin checks and a trusted-origins list.
- Rate limits on sign-in, password reset, invitation and recording endpoints.
- Zod validation on every body, query parameter and path ID.
- Central authorization helper: services call requireRole(orgId, role) and every query filters by organizationId.
- Secret variables and SMTP passwords encrypted with AES-256-GCM using an install key from the environment.
- Invitation and reset tokens stored as hashes, single use, with expiry.
- Logs redact passwords, cookies, tokens and secret variable values.
- Security headers at Caddy: HSTS, CSP, X-Content-Type-Options, Referrer-Policy.
- Artifacts served only through authorized API routes, never as public URLs.
- Weekly dependency and image scanning in CI.

### Secrets handling

| Secret                                                                     | Where it lives                                     | Protection                                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Install secrets (database password, BETTER\_AUTH\_SECRET, ENCRYPTION\_KEY) | .env on the client server, generated by install.sh | File readable only by the deploy user; never in Git, images or logs                   |
| User passwords                                                             | Better Auth Account table                          | One-way hash; never returned by any API                                               |
| Sessions                                                                   | Session table plus an HttpOnly cookie              | Opaque random token; revoked on logout, password change and member removal            |
| Invitation and reset tokens                                                | Verification table                                 | Stored as hashes, single use, expire                                                  |
| Test secret variables (test-account passwords, API keys)                   | Variable table                                     | AES-256-GCM with ENCRYPTION\_KEY; masked in the UI; only Owners and Admins can reveal |
| SMTP password                                                              | InstallSettings                                    | Encrypted the same way                                                                |

- **Exported tests never contain secret values.** The exported project reads them from environment variables (process.env.LOGIN\_PASSWORD) and ships a .env.example listing the names.
- **Key rotation:** every encrypted value stores a key version. A rotate-key command re-encrypts all values with a new key, and the old key is removed afterwards.
- **Key backup:** ENCRYPTION\_KEY is backed up separately from database backups. A database dump alone can't reveal secrets, but losing the key means secret variables must be re-entered.
- **Later option:** read install secrets from Docker secrets or a client's vault, such as HashiCorp Vault or Azure Key Vault, for enterprise clients.

### Tenant isolation tests

- A user can't read another organization's projects, tests, variables or artifacts, even by changing IDs.
- A Viewer can't create or edit anything.
- A QA Engineer can't archive a project, view secret values or manage members.
- An Admin can't remove or demote an Owner.
- A removed member loses access on their next request.
- Invitation tokens expire, work once and are stored hashed.
- Recording batches for another user's session are rejected.

### Logging, errors and monitoring

- Pino JSON logs with timestamp, level, requestId, userId and organizationId.
- Audit events for sign-in, member and role changes, invitations, project archive, test archive and restore, exports, imports and settings changes.
- Error reporting through Sentry is opt-in with a configurable address. It's on for the demo server and off by default on client installs.
- The admin system health page shows version, database status, pending migrations, disk use, storage status and license status.
- Docker health checks on every container.

### Backups

- Nightly pg\_dump plus a copy of the storage folder, kept 14 days by default.
- A restore script and a documented restore test, run before each release.

## 8. Development, installation and client delivery

The same Docker Compose bundle runs the Hostinger staging site and every client install. Only the .env file differs.

### Local development on Windows

- Install Git, Node LTS (version from .nvmrc), pnpm, Docker Desktop and VS Code with Claude Code.
- docker compose -f infrastructure/compose/dev.yml up runs PostgreSQL and MinIO only.
- pnpm dev runs web, API and the extension build with hot reload.
- Load apps/extension/dist as an unpacked extension in Chrome.
- Secrets go in .env.local; .env.example lists names with placeholder values.

### Client install bundle

| Service          | Image                                     | Exposed                                                            |
| ---------------- | ----------------------------------------- | ------------------------------------------------------------------ |
| caddy            | caddy:2                                   | Ports 80 and 443 only; automatic HTTPS or the client's certificate |
| web              | ghcr.io/jahidsdet/flowtest-web:VERSION    | Internal                                                           |
| api              | ghcr.io/jahidsdet/flowtest-api:VERSION    | Internal; runs migrations on start                                 |
| postgres         | postgres:16                               | Internal network only, never published                             |
| storage          | Local volume by default; MinIO optional   | Internal                                                           |
| worker (Phase 2) | ghcr.io/jahidsdet/flowtest-worker:VERSION | Internal                                                           |

Environment variables: APP\_URL, DATABASE\_URL, BETTER\_AUTH\_SECRET, ENCRYPTION\_KEY, STORAGE\_DRIVER, STORAGE\_PATH or S3 settings, SMTP settings (optional), SENTRY\_DSN (optional), LOG\_LEVEL, LICENSE\_KEY.

### Install, upgrade and backup scripts

- **install.sh:** checks Docker, asks for the host name, generates secrets, writes .env, pulls images and starts the stack. The browser then opens the setup wizard.
- **Offline install:** a release also ships as a tarball of images (docker save) for networks without internet access.
- **upgrade.sh:** takes a backup, pulls the new version, runs database migrations and test-format migrations, and checks health. If health fails, it rolls back to the previous images and restores the backup.
- **backup.sh and restore.sh:** database dump plus storage folder, with a configurable retention period.
- Releases follow semantic versioning with written release notes, including the Playwright version each release pins.

### Hostinger staging

- The Hostinger VPS hosts the demo and staging install at a subdomain of the existing Hostinger domain, for example flowtest.yourdomain.
- Ubuntu LTS with automatic security updates, SSH keys only, firewall open on 22 (restricted), 80 and 443.
- Deploy by running upgrade.sh with the new version tag after CI publishes images.
- Confirm the exact domain and DNS records in Hostinger before setup.

### Delivering FlowTest to a client

| Step         | What happens                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| 1. Discovery | Review the client's apps, current testing and servers; agree on the scope of the engagement           |
| 2. Install   | Run install.sh on a client server, or use the offline bundle; configure SMTP and branding             |
| 3. Customize | Settings, branding, custom step groups and data tables; plugins for client-specific step types later  |
| 4. Seed      | Record the first critical user journeys together with the client's testers                            |
| 5. Train     | Half-day user training with the user guide and sample project; admin training with the admin guide    |
| 6. Hand over | Exported Playwright project in the client's own Git repository; documented upgrade and backup routine |
| 7. Support   | Upgrades on a schedule, consulting hours for new tests and framework work                             |

Training materials are part of Phase 1: USER\_GUIDE.md, ADMIN\_GUIDE.md, a sample project with demo tests against a public demo app, and a short exercise list.

### Licensing

Decide before the first paid client. Three options: a license key checked offline by the install, a license included in the consulting contract, or source code delivered to the client. The install already stores a license key and shows its status on the health page, so any option fits without code changes.

## 9. Backlog and milestones

Phase 1 is built in six milestones, one vertical slice at a time: UI, API, database and tests together before moving on. A rough size at 20 to 40 hours a week is 12 to 16 weeks; scope matters more than the date.

1. **M1 Foundation:** monorepo, web and API shells, database, CI, Docker images. Gate: CI green on an empty feature.
2. **M2 Accounts and organizations:** setup wizard, auth, members, invitations, roles, audit log. Gate: tenant isolation tests pass.
3. **M3 Projects and library:** projects, environments, variables, suites, tests, tags, versions. Gate: a test can be created by hand and restored from history.
4. **M4 Recorder:** extension, recording API, screenshots, draft test creation. Gate: recording a login flow produces correct steps.
5. **M5 Editor and export:** visual editor, step groups, data tables, Playwright export. Gate: exported sample tests pass against the demo app in CI.
6. **M6 Install and handover:** install, upgrade, backup scripts, admin pages, guides, staging on Hostinger. Gate: the Phase 1 release gate in section 10.

### Backlog

| ID     | Task                               | Acceptance criteria                                                                           |
| ------ | ---------------------------------- | --------------------------------------------------------------------------------------------- |
| FT-001 | Monorepo setup                     | pnpm install works; all root scripts run; README and CLAUDE.md exist                          |
| FT-002 | Next.js shell                      | App shell with collapsible sidebar, breadcrumbs, light and dark theme, i18n helper            |
| FT-003 | NestJS shell                       | /api/v1/health and /health/ready respond; Pino logs; error format; OpenAPI served             |
| FT-004 | Database and Prisma                | First migration applies; seed is repeatable                                                   |
| FT-005 | Contracts and API client           | Zod contracts generate OpenAPI; typed client generated in CI                                  |
| FT-006 | CI pipeline                        | Lint, typecheck, unit, integration and build on every PR; Renovate configured                 |
| FT-007 | Docker images and compose          | Images build; stack starts with one command; Caddy routes /api                                |
| FT-008 | Setup wizard                       | First admin, organization and sample project created once; wizard can't run again             |
| FT-009 | Better Auth integration            | Sign-in, sign-out, sessions, password reset by link; auth tests pass                          |
| FT-010 | Members and roles                  | Role changes, removal, last-Owner protection, permission helper with tests                    |
| FT-011 | Invitations                        | Copyable single-use link, 7-day expiry, revoke, resend, acceptance tested                     |
| FT-012 | Audit log                          | Listed actions recorded; admin view with filters                                              |
| FT-013 | Projects                           | Create, edit, archive, unarchive, scoped to organization                                      |
| FT-014 | Environments and variables         | URL validation; secrets encrypted, masked and role-restricted                                 |
| FT-015 | Test format package                | JSON schema, step types, version migrations with tests                                        |
| FT-016 | Suites and test cases              | Nested suites, drag-and-drop order, search, filters, tags, bulk actions                       |
| FT-017 | Test versions                      | Each save is a version; diff and restore work                                                 |
| FT-018 | Storage and artifacts              | Local disk and MinIO drivers; authorized downloads                                            |
| FT-019 | Chrome extension recorder          | MV3; records click, fill, select, navigation, checks; pause, resume, undo; server URL setting |
| FT-020 | Recording API                      | Sequenced batches, duplicates ignored, offline buffer synced, draft test created              |
| FT-021 | Visual editor                      | Plain-language steps, reorder, edit, insert checks, screenshots, save                         |
| FT-022 | Step groups and data tables        | Reusable groups and data-driven variables usable in tests                                     |
| FT-023 | Playwright adapter and export      | Zip project exports; golden-file tests; sample tests pass in CI                               |
| FT-024 | Dashboard, search, command palette | Project cards, empty states, Ctrl+K search and actions                                        |
| FT-025 | Admin pages                        | System health, branding, import and export bundles                                            |
| FT-026 | Install, upgrade, backup scripts   | Fresh install, upgrade with rollback and restore all tested on a clean VM                     |
| FT-027 | Tenant isolation and E2E tests     | Cross-tenant attempts fail; first-test journey passes in Playwright                           |
| FT-028 | Guides and sample project          | User guide, admin guide, install and upgrade docs, training exercises                         |
| FT-029 | Hostinger staging                  | Staging reachable over HTTPS on the chosen subdomain                                          |

### Reusability tasks

| ID     | Task                             | Acceptance criteria                                                                                                                         |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| FT-030 | Plugin SDK for custom step types | A plugin in the plugins folder adds a step type to the editor and the exporter without core changes; plugin API is versioned and documented |
| FT-031 | Configuration as code            | Settings export to flowtest.config.json and import into a fresh install produce the same setup; secrets excluded                            |
| FT-032 | Feature modules                  | Modules can be switched on or off per install; hidden modules are also blocked in the API                                                   |
| FT-033 | Starter kit                      | A new install can load the shared step-group library in one click                                                                           |

## 10. Testing and definition of done

FlowTest is a testing product, so its own tests are part of the sales pitch. Unit, integration and E2E pipelines run separately in CI, and only affected packages are tested on pull requests.

| Level               | What it checks                                                                        | Tools                                                      |
| ------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Unit                | Permission rules, test-format migrations, step-to-code generation, validation         | Vitest                                                     |
| Integration         | API modules against a real PostgreSQL, migrations, storage drivers                    | Vitest, NestJS testing utilities, Testcontainers           |
| API end-to-end      | Setup, auth, invitations, projects, tests, recording, export                          | Vitest with Supertest                                      |
| Export golden files | Generated Playwright code matches reviewed snapshots                                  | Vitest snapshots                                           |
| Export run          | Exported sample tests pass against the demo app                                       | Playwright in CI                                           |
| Frontend            | Forms, empty states, editor behavior, permission messages                             | Vitest, React Testing Library                              |
| Browser end-to-end  | Install, first test journey, role access                                              | Playwright                                                 |
| Extension           | Event capture and locator ranking on fixture pages                                    | Playwright with the unpacked extension                     |
| Accessibility       | Main screens meet WCAG 2.2 AA                                                         | axe-core in Playwright                                     |
| Security            | Cross-tenant access, role escalation, rate limits, secret leakage in logs and exports | Automated negative tests and a manual review per milestone |
| Install             | Fresh install, upgrade with rollback, backup and restore                              | Scripted run on a clean VM before each release             |

### Definition of done for each feature

- Acceptance criteria met and demonstrated.
- Input validated; errors are clear and safe.
- Authorization enforced on the server, with a negative test.
- Tests cover the important logic and pass.
- UX check: empty state, loading state, error message, keyboard use.
- Logs and exports contain no secrets.
- Lint, typecheck, tests and build pass in CI.
- Docs and ADRs updated when architecture or setup changes.

### Phase 1 release gate

Phase 1 is complete when, on a clean server:

1. install.sh brings up FlowTest and the wizard creates the admin.
2. The admin invites a QA Engineer and a Viewer by link, and each sees only what their role allows.
3. The QA Engineer records a login test with the extension, edits it in plain language and saves it.
4. The exported Playwright project runs and passes against the demo app.
5. upgrade.sh moves the install to a newer version, and backup and restore work.
6. Automated tests prove that a user from another organization can't access the project, even by changing IDs.
7. A new user completes the first-test journey in under 10 minutes in a usability check.

## 11. Claude Code working agreement

Claude Code is an implementation partner, given one backlog task, its acceptance criteria and the relevant docs at a time. Jahid reviews schema, authorization, migrations and tests before merging.

### CLAUDE.md

```markdown
# FlowTest AI engineering rules

## Product

FlowTest is a self-hosted test automation tool installed per client company.
Phase 1: auth, organizations, projects, environments, test library,
Chrome recorder, visual editor and Playwright export. No test execution yet.

## Architecture

- Modular monolith: apps/web (Next.js), apps/api (NestJS), apps/extension.
- Tests are stored in the FlowTest format (packages/test-format), never as code.
- Only packages/playwright-adapter may import Playwright.
- Zod contracts in packages/contracts are the single source of API types.
- Every tenant query filters by organizationId; never trust client-sent IDs.
- Large files go through the storage interface, never into PostgreSQL.
- No per-client code forks; client differences are settings or plugins.

## Engineering

- Strict TypeScript. Validate all external input.
- Tests for business logic, authorization and format migrations.
- Prisma migrations only; explain any destructive SQL before applying.
- No secrets in code, logs or exported tests.
- Explain why before adding any dependency.
- User-facing text goes through the i18n helper.

## Workflow

1. Read the relevant docs and code.
2. Propose a short plan; wait for approval on architectural changes.
3. Implement only the assigned task on a feature branch.
4. Run lint, typecheck and tests; never claim a pass without running them.
5. Summarize changed files, risks and follow-ups.
```

### Task prompt template

```
Read CLAUDE.md and docs/<relevant>.md.

Task: FT-0XX <title>

Acceptance criteria:
- ...

Constraints:
- No unrelated features.
- Keep existing architecture and naming.
- Add or update tests, including a negative authorization test.
- Explain any migration before applying it.

Inspect the code first and propose a short plan before editing.
```

### Review checklist

- Does it match the architecture and package boundaries?
- Is organizationId enforced in every query path?
- Are roles checked on the server?
- Are migrations safe, and test-format changes paired with a migration?
- Are errors useful without leaking internals?
- Are secrets kept out of logs and exports?
- Do tests exercise real behavior rather than mocks?
- Were any unnecessary packages or abstractions added?

## 12. Risks, decisions and next actions

### Risks

| Risk                                            | Mitigation                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Per-client customization turns into forks       | One codebase; settings, branding and plugins only; a client request that needs core code goes into the product for everyone |
| Recorder produces brittle tests                 | Multi-locator capture ranked by stability; plain-language editing; step groups for repeated flows                           |
| Playwright or dependency upgrades break tests   | Own test format, single adapter package, format migrations, golden-file and export-run tests in CI                          |
| Clients fear vendor lock-in                     | Open Playwright export and project bundles; tests live in the client's Git repository                                       |
| Upgrading many client installs by hand          | Versioned images, upgrade.sh with backup and rollback, release notes                                                        |
| Tenant data exposure in a future hosted version | Central authorization helper and tenant isolation tests from day one                                                        |
| Scope creep                                     | Phase boundaries in section 1; new ideas go to the Phase 2 or Later list                                                    |
| Solo-founder bandwidth                          | One milestone at a time; Claude Code for implementation, human review for security-critical code                            |
| Weak usability                                  | Prototype first, 10-minute first-test goal, usability check each milestone                                                  |

### Architecture decision records

Write these in docs/adr before or during the milestone named.

| ADR | Decision                                                           | Milestone        |
| --- | ------------------------------------------------------------------ | ---------------- |
| 001 | Self-hosted per-client install with one Compose bundle             | M1               |
| 002 | Better Auth for authentication and sessions                        | M2               |
| 003 | Same-origin routing through Caddy                                  | M1               |
| 004 | Zod contracts as the single source for OpenAPI and the client      | M1               |
| 005 | FlowTest test format with schemaVersion and migrations             | M3               |
| 006 | Steps stored inside TestVersion JSON                               | M3               |
| 007 | Playwright isolated in one adapter package                         | M5               |
| 008 | Storage interface with local disk and MinIO drivers                | M3               |
| 009 | One active organization per session, multi-organization data model | M2               |
| 010 | Job queue: pg-boss or BullMQ with Redis                            | Start of Phase 2 |

### Deferred and rejected

| Item                                                  | Status                  | Reason                                                           |
| ----------------------------------------------------- | ----------------------- | ---------------------------------------------------------------- |
| Email provider (Resend or similar)                    | Deferred                | Copyable links and optional client SMTP cover Phase 1            |
| Open public signup                                    | Deferred                | Installs are invite-only; revisit for the hosted version         |
| SSO (Microsoft Entra ID, Okta, SAML)                  | Deferred                | Better Auth supports it; first enterprise client decides timing  |
| Licensing model                                       | Deferred                | Decide before the first paid client                              |
| Job priorities, PgBouncer, OpenTelemetry, Web Workers | Deferred                | One client's load doesn't need them                              |
| Horizontal worker scaling, Selenium adapter           | Design for, don't build | The adapter interface keeps the door open                        |
| Turborepo remote caching                              | Rejected for now        | Local caching is enough at this size                             |
| Grafana-style monitoring stack per install            | Rejected                | The admin health page covers it with less to run                 |
| Socket.IO                                             | Rejected                | SSE with polling fallback covers one-way run progress in Phase 2 |

### Next actions

- [ ] Confirm the staging subdomain and DNS records in Hostinger
- [ ] Make a clickable prototype of the wizard, test library, editor and recorder panel, and test it with two or three testers
- [ ] Write ADRs 001 to 004
- [ ] Start FT-001 to FT-007 (milestone M1) in the flowtest-ai repository
- [ ] Choose the public demo app used by the sample project and export tests
- [ ] Draft the licensing options and the consulting package offer
