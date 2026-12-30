// Builds the unpacked extension into dist/. Load that folder in chrome://extensions (Developer mode).
import { build, context } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('src/icons', 'dist/icons', { recursive: true });
for (const f of ['popup.html', 'popup.css']) await cp(`src/${f}`, `dist/${f}`);
// The extension carries the same version as the FlowTest release it was built with.
const manifest = JSON.parse(await readFile('src/manifest.json', 'utf8'));
manifest.version = JSON.parse(await readFile('../../package.json', 'utf8')).version;
await writeFile('dist/manifest.json', JSON.stringify(manifest, null, 2));

const options = {
  entryPoints: {
    background: 'src/background.ts',
    content: 'src/content.ts',
    popup: 'src/popup.ts',
  },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  platform: 'browser',
  minify: !watch,
  sourcemap: watch,
  logLevel: 'info',
};
// The content script is injected as a classic script, so it cannot be an ES module.
const content = { ...options, entryPoints: { content: 'src/content.ts' }, format: 'iife' };
const popup = { ...options, entryPoints: { popup: 'src/popup.ts' }, format: 'iife' };
const worker = { ...options, entryPoints: { background: 'src/background.ts' } };

if (watch) {
  for (const o of [worker, content, popup]) await (await context(o)).watch();
} else {
  await Promise.all([build(worker), build(content), build(popup)]);
}
