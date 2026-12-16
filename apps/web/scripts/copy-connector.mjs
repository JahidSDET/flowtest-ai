// Puts the one-file Claude connector (built by @flowtest/mcp) where the web app serves it, so people can
// download it from Settings even on an install with no internet access.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';

const from = new URL('../../../packages/mcp/dist/flowtest-mcp.mjs', import.meta.url);
if (!existsSync(from)) {
  console.warn('flowtest-mcp.mjs not built yet; run "pnpm --filter @flowtest/mcp build" first.');
} else {
  mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
  copyFileSync(from, new URL('../public/flowtest-mcp.mjs', import.meta.url));
}
