# ADR 003: Same-origin routing through Caddy

Status: accepted (M1)

The browser talks only to the web app's host name. Caddy sends `/api/*` to NestJS and everything else to Next.js. One origin keeps cookies simple, removes most CORS setup and makes CSRF protection straightforward. In development, the Next.js rewrite (`API_ORIGIN`) plays Caddy's role. A client installs FlowTest on one host name, for example `flowtest.client.com`.
