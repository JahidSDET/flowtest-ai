import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is needed so Nest's decorator metadata works under Vitest.
export default defineConfig({
  test: {
    globals: false,
    fileParallelism: false, // integration tests share one database
    hookTimeout: 30_000, // the first test file boots the whole Nest app on a cold CI runner
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
