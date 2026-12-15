import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is needed so Nest's decorator metadata works under Vitest.
export default defineConfig({
  test: {
    globals: false,
    fileParallelism: false, // integration tests share one database
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
