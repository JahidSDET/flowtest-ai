import { defineConfig } from 'vitest/config';

// The tests share one database, so files run one after the other.
export default defineConfig({ test: { fileParallelism: false } });
