# Phase 8: UI improvements

Six small changes asked for by jahid, built in one pull request.

1. **Dashboard.** The "Project overview" card list is gone. The dashboard keeps the numbers, the chart, recent runs and what needs attention. Projects are one click away in the menu.
2. **Projects tab.** UI and API project cards are the same height. UI cards are green, API cards are violet.
3. **Tags.** Every project has **Smoke** and **Regression** tags ready to pick. Nothing is tagged automatically, and people can still make their own tags. New projects get them when they are created; a migration adds them to existing projects.
4. **Flat suites.** A suite holds tests, not other suites. The "Inside" option is removed from the create form, and the API ignores any `parentId` sent on create or update.
   - Existing nested suites: the migration lifts them to the top level. Tests stay in the suite they were in, so no test is lost; only the nesting goes. Suite names are already unique per project, so nothing clashes.
   - A Postman import follows the same rule: each collection folder becomes its own top-level suite.
5. **Data tables.** Every project has one default data table named after it (created with the project; added to existing projects by the migration). People can add more. The create-table form has a Project dropdown, set to the current project, so each table belongs to one project.
6. **Metrics tab.** Runs now has a fourth tab next to Runs, Schedules and Reports. It shows, for the last 30 days: pass rate, total runs, average run time, flaky tests and failures. A flaky test is one that both passed and failed in the period.

No new endpoint, so no contract change. One migration: `phase8_defaults`.
