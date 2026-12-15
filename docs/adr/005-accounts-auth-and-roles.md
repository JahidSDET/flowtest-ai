# 005. Accounts, authentication and roles

Status: accepted (Milestone 2)

## Decisions

- **Better Auth owns identity only.** It manages `user`, `session`, `account` and `verification`, served under `/api/v1/auth`. Sessions are database rows with an HttpOnly cookie, so removing a member can end their access at once.
- **Organizations, members, invitations and the audit log are our own tables**, not the Better Auth organization plugin. We need copyable single-use links without email, hashed tokens, last-Owner protection under concurrency, and an audit trail with exactly the fields in the plan. A plugin would hide those rules.
- **No open signup.** `disableSignUp` is on. Accounts come from the setup wizard (first Owner) or an invitation. Both create the user directly in one transaction.
- **Setup runs once.** A conditional update of `InstallSettings.setupCompletedAt` claims it, so two simultaneous requests cannot both succeed.
- **No email needed.** Invitation and password-reset links are shown to an Admin to copy. Invitation tokens are stored as SHA-256 hashes, are single use and expire after 7 days. Reset links come from Better Auth and expire after 24 hours. Sending them by SMTP is a later, optional add-on.
- **Roles are checked on the server** with one permission matrix in `packages/contracts/src/permissions.ts` (shared with the web app only to hide buttons). `AccessService` is the only place that answers "may this user do this in this organization". A user who is not in an organization gets 404, the same as a missing one.
- **One active organization per user.** The data model allows many; `/me` returns the first membership.
- **Rate limits.** Sign-in, password reset and token routes use Better Auth's limiter. Setup and the public invitation routes use a small in-memory limiter per client address (Caddy forwards the address).

## Not in Milestone 2

Password reset requested by the user themself (needs email), SSO, multiple organizations per user, ownership transfer UI.
