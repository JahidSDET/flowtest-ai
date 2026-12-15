// Bundles the page script the in-app recorder injects into every page it opens.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/inject.ts'],
  outfile: 'dist/inject.iife.js',
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  platform: 'browser',
  minify: true,
  logLevel: 'warning',
});
