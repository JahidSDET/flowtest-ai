// Exports the sample project, then installs and runs it like a client would, against the demo app.
// CI runs this so a Playwright or exporter change that breaks exported tests fails before it ships.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createDemoServer } from '../demo/server.mjs';
import { sampleExport } from '../src/fixtures.js';
import { playwrightAdapter } from '../src/index.js';

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`)),
    );
  });
}

const dir = await mkdtemp(join(tmpdir(), 'flowtest-export-'));
for (const f of playwrightAdapter.generate(sampleExport)) {
  const target = join(dir, f.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, f.content);
}
console.log(`Exported the sample project to ${dir}`);

const server = createDemoServer();
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  await run('npm', ['install', '--no-audit', '--no-fund'], dir);
  if (!process.env.FLOWTEST_SKIP_BROWSER_INSTALL)
    await run('npx', ['playwright', 'install', 'chromium'], dir);
  await run('npx', ['tsc', '--noEmit'], dir);
  await run('npx', ['playwright', 'test', '--trace', 'off'], dir, {
    BASE_URL: baseUrl,
    DEMO_PASSWORD: 'demo-pass',
  });
  console.log('The exported sample tests passed.');
} finally {
  server.close();
}
