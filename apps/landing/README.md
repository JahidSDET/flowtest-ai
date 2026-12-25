# FlowTest QA landing page

Static site for https://flowtestqa.flowgenius.tech/ (plain HTML, CSS and a little JS; no build step).
Preview: `npx serve apps/landing`. Deploy: `docker build -t flowtest-landing apps/landing` and serve it on port 80 behind the proxy.
Contact links, the YouTube id and the install command are at the top of `index.html`'s sections; change them there.

## Search and AI visibility
`robots.txt`, `sitemap.xml` and `llms.txt` sit next to `index.html`. The site address appears in them, in the canonical link, the Open Graph tags and the JSON-LD block at the top of `index.html`; if the address or product name changes, search for `flowtestqa.flowgenius.tech` in `apps/landing` and replace it. Social preview image: `assets/og-qa.png` (1200x630). Add new pages to `sitemap.xml`. Plan: `flowtest/seo/seo-geo-aeo-plan.md` in the project files.
The old address flowtest-web.flowgenius.tech redirects (301) to the new one in the VPS compose project (Traefik redirect router). Never name a Traefik router/service `flowtest-web`: the app owns it.
Caching: HTML, CSS, JS and assets are re-checked on every visit (ETag), so a replaced file shows at once. If you later cache assets for long, give changed files a new name.
Visitor counter: self-hosted Umami at https://stats.flowgenius.tech (VPS compose project flowtest-stats; secrets live in that project's environment, not in the repo). The script tag and website id are in every page head; the CSP in nginx.conf allows that host. The privacy page at /privacy/ must stay in step with what is counted.
