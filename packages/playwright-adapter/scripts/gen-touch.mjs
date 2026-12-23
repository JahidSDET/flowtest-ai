// Copies src/touch.ts into src/touch-source.ts as text, because exported projects carry the same file.
import { readFileSync, writeFileSync } from 'node:fs';

const at = (name) => new URL(`../src/${name}`, import.meta.url);
const code = readFileSync(at('touch.ts'), 'utf8');
writeFileSync(
  at('touch-source.ts'),
  `// Generated from touch.ts by scripts/gen-touch.mjs. Do not edit.\n// prettier-ignore\nexport const TOUCH_SOURCE = ${JSON.stringify(code)};\n`,
);
