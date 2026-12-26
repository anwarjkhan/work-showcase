import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { PORTFOLIO_BUNDLE_ALIAS, syntheticBundleFile } from './scripts/data-source-alias.mjs';
import { TERMINOLOGY_ALIAS, terminologyOverrideFile } from './scripts/terminology-alias.mjs';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: TERMINOLOGY_ALIAS, replacement: terminologyOverrideFile(rootDir) },
      // Unit tests never depend on a snapshot: always the synthetic bundle.
      { find: PORTFOLIO_BUNDLE_ALIAS, replacement: syntheticBundleFile(rootDir) },
      { find: /^@\//, replacement: `${rootDir}${path.sep}` },
    ],
  },
  test: {
    // Database test files take turns, and emptying the tables is slow while every other test runs.
    hookTimeout: 60_000,
    // The scripts, slide packs and estate scans some tests run take seconds: up to 14 for one estate scan test
    // with the computer to itself, and more beside another suite. The limit is there to stop a test that hangs.
    testTimeout: 60_000,
    // Logic tests run in Node; a test that renders React can opt in with
    // `// @vitest-environment jsdom` at the top of the file.
    environment: 'node',
    // Unit tests never depend on the shell's build switches: synthetic data, demo clock, the sample section profile and no previews.
    env: { DATA_SOURCE: '', APP_CLOCK: '', NEXT_PUBLIC_SECTIONS_PROFILE: '', NEXT_PUBLIC_SECTIONS_PREVIEW: '' },
    // Prints one line when the database tests will be skipped (no DATABASE_URL).
    globalSetup: ['./scripts/vitest-db-note.mjs'],
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['node_modules/**', 'e2e/**', '.next/**', 'out/**'],
  },
});
