import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['tests/**/*.test.{ts,tsx}'],
      exclude: ['node_modules', 'dist', 'e2e', 'playwright-report', 'test-results'],
      maxWorkers: process.env.CI ? 2 : 4,
    },
  })
);
