# OAuth sign-in for the Claude connector: design and threat model

Phase 4 Task 3. Lets Claude on the web, desktop and phones connect to an install's remote connector at
`/api/v1/mcp` without anyone copying a token. Follows the MCP authorization spec (OAuth 2.1).

## How it works

1. Claude calls `POST /api/v1/mcp` with no token. The answer is `401` with
   `WWW-Authenticate: Bearer resource_metadata="<site>/.well-known/oauth-protected-resource/api/v1/mcp"`.
2. Claude reads that document (RFC 9728), then `/.well-known/oauth-authorization-server` (RFC 8414).
3. Claude registers itself at `POST /api/v1/oauth/register` (RFC 7591). This gives it a `client_id` and **no access**.
4. The browser goes to `GET /api/v1/oauth/authorize` with PKCE (S256), `state`, `scope` and `resource`. FlowTest checks
   the app and return address, stores a 10-minute request and sends the browser to the consent screen
   `/oauth/consent?request=...` (signing in first if needed).
5. The person sees the app's self-chosen name ("calls itself"), the exact host they will be sent back to, what it asks
   for (read, edit, run) and which projects. They can allow less. Allow or Deny sends them back to the app.
6. Claude trades the one-time code at `POST /api/v1/oauth/token` with its PKCE verifier and gets a 60-minute access
   token and a 30-day rotating refresh token.
7. Access tokens are ordinary `ft_` API tokens with an expiry, linked to the grant, so the REST API applies the same
   scopes, project limit, role, rate limits and audit as for any token. The connector itself has no powers.
8. People see and disconnect apps under **Integrations, Claude and Codex integration, Connected apps**. Owners and Admins see and can
   disconnect everyone's apps in the organization. Apps can also revoke at `POST /api/v1/oauth/revoke` (RFC 7009).

## Settings (per install, no code change)

| Variable               | Default                | Meaning                                                                                |
| ---------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `APP_URL`              | (required)             | Public address. Issuer, resource and consent URLs are built from it: it must be right. |
| `OAUTH_REGISTRATION`   | `open`                 | `off` stops new apps registering (existing connections keep working).                  |
| `OAUTH_REDIRECT_HOSTS` | empty (any https host) | Lock return addresses to a list, e.g. `claude.ai,claude.com`. Then no app links.       |
| `OAUTH_KNOWN_HOSTS`    | `claude.ai,claude.com` | Hosts shown with a "Known app" badge on the consent screen.                            |
| `OAUTH_ACCESS_MINUTES` | `60`                   | Access token life (5 to 1440).                                                         |
| `OAUTH_GRANT_DAYS`     | `90`                   | A connection ends after this and the person must allow it again (1 to 365).            |

The proxy must send `/.well-known/oauth-*` and `/.well-known/openid-configuration` to the API (both Caddyfiles, the
staging Traefik rule and the Next.js dev rewrite do).

## Threats and what stops them

| Threat                                                                     | Defence                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Code stolen on the way back** (log, history, malicious app on the phone) | PKCE S256 is required for every client; `plain` is refused. A code works once, for 5 minutes, only for the client it was issued to, only with the same `redirect_uri`. A second use of a code ends every token it produced.                                                                                                                                                                                                    |
| **Open redirect / code sent to an attacker's site**                        | Return addresses are registered up front and matched character for character (only a loopback port may differ, RFC 8252). Unknown client or unregistered address: FlowTest shows its own error page and sends nothing anywhere. Registration refuses `http` (except loopback), fragments, user info, wildcards and `javascript:`, `data:`, `file:` and similar schemes. An install can lock hosts with `OAUTH_REDIRECT_HOSTS`. |
| **Malicious app registers and phishes for consent**                        | Registering gives nothing. The consent screen shows the name only as "calls itself", shows the real return host prominently, badges only hosts on `OAUTH_KNOWN_HOSTS`, and warns for anything else. The person can allow less than asked. Installs can set `OAUTH_REGISTRATION=off` or restrict hosts.                                                                                                                         |
| **CSRF on the consent decision**                                           | The decision is a `POST` with the session cookie, checked by the site's Origin guard (cross-site Origin is refused) on top of SameSite cookies. The request id is random (192 bits) and answered once (atomic update), so a replayed or double click does nothing.                                                                                                                                                             |
| **CSRF / mix-up on the app side**                                          | `state` is returned unchanged; the `iss` parameter (RFC 9207) is added to every answer so apps can detect mix-up.                                                                                                                                                                                                                                                                                                              |
| **Clickjacking the Allow button**                                          | `/oauth/*` is sent with `X-Frame-Options: DENY` and `frame-ancestors 'none'` (and the install Caddyfile denies framing site-wide).                                                                                                                                                                                                                                                                                             |
| **API token used to approve apps** (escalation from a leaked CI token)     | The consent and Connected-apps endpoints refuse calls made with an API token; only a signed-in person can approve or disconnect.                                                                                                                                                                                                                                                                                               |
| **Refresh token stolen**                                                   | Refresh tokens rotate: each works once. Presenting a spent one ends the whole connection (both copies), revokes its access tokens and writes `oauth.refresh_reused` to the audit log. Refresh tokens are not bearer tokens (prefix `ftr_`), so they cannot call the API.                                                                                                                                                       |
| **Access token stolen**                                                    | It expires in 60 minutes, carries only the scopes and projects the person allowed, and still acts within the person's role. Disconnecting stops it at once; the connector answers `401 invalid_token` so the app knows.                                                                                                                                                                                                        |
| **Token used for another server** (confused deputy)                        | `resource` (RFC 8707) must be this install's connector or site address, or the request is refused with `invalid_target`. Tokens only work on this install.                                                                                                                                                                                                                                                                     |
| **Scope escalation**                                                       | Consent can only narrow what was asked. A refresh can only ask for the same or fewer scopes. Scopes map onto the existing token rules (`token-scopes.ts`), so no endpoint outside them is reachable. Nothing can delete, or change members or settings.                                                                                                                                                                        |
| **Secrets at rest** (database dump or backup leak)                         | Codes, access tokens, refresh tokens and client secrets are stored only as SHA-256 hashes. Client secrets are compared in constant time. Audit metadata never contains token values. Logs redact the `Authorization` header.                                                                                                                                                                                                   |
| **Brute force and flooding**                                               | Per-address limits a minute: register 10, authorize 30, token 60, revoke 30; consent page 30 and decision 10 per person. Unused registered apps are deleted after 7 days, finished requests after a day. API token limits apply to OAuth tokens as to any token.                                                                                                                                                               |
| **Token probing at revocation**                                            | Unknown tokens answer `200` like known ones (RFC 7009). Missing and foreign grants answer the same "not found".                                                                                                                                                                                                                                                                                                                |
| **Long-lived access after someone leaves**                                 | Connections end after `OAUTH_GRANT_DAYS`. Removing a person from the organization makes their tokens fail the role checks. Admins can disconnect anyone's apps.                                                                                                                                                                                                                                                                |
| **Sign-in page used as an open redirect** (`/sign-in?next=`)               | `next` must be a path on this site (no `//`, no backslash, no scheme); anything else goes to `/`.                                                                                                                                                                                                                                                                                                                              |
| **Browser-based apps** need CORS on the protocol endpoints                 | Metadata, register, token and revoke allow any origin without credentials. They never read cookies, and the Origin guard skips only those three paths; the consent decision stays same-origin.                                                                                                                                                                                                                                 |

## Audit events

`oauth.client_registered`, `oauth.approved` (app, return host, scopes, number of projects), `oauth.denied`,
`oauth.revoked` (by the person, an admin or the app), `oauth.refresh_reused`, `oauth.code_reused`. Refreshes are not
audited (one an hour per app would drown the log); the Connected apps list shows last use and the last tool instead.

## Not done (later)

- No signed (JWT) access tokens: tokens are opaque and checked in the database, which keeps revocation instant.
- No client ID metadata documents (the newer MCP alternative to registration). Registration covers Claude today.
- Limits are in memory per API process; several API replicas would each have their own counters.
