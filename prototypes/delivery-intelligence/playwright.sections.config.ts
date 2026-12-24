import { defineConfig, devices } from '@playwright/test';

// Browser tests for the section switches (work packet 32): one build with the `test` profile, which has
// `evidence` off, `plan.dependencies` off and `global.map` on except for the Counterparty & Credit Risk portfolio.
// It uses its own port and its own build folder contents, so it never reuses a server of the default build.
const PORT = process.env.E2E_SECTIONS_PORT ? Number(process.env.E2E_SECTIONS_PORT) : 4175;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const launchOptions = process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {};

export default defineConfig({
  testDir: './e2e-sections',
  fullyParallel: true,
  reporter: [['list']],
  timeout: 30_000,
  use: { baseURL: BASE_URL, trace: 'off', viewport: { width: 1920, height: 1080 } },
  projects: [{ name: 'chromium-sections', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 }, launchOptions } }],
  webServer: {
    command: `npm run build && node scripts/serve-static.mjs ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
    // Previews are on so the estate discovery screen (a preview in every profile built from `sample`) can be looked at.
    env: { NEXT_PUBLIC_SECTIONS_PROFILE: 'test', NEXT_PUBLIC_SECTIONS_PREVIEW: '1' },
  },
});
