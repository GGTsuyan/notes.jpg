import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against the PRODUCTION build served by Express (one process: API + client/dist, with
 * the real security headers / CSP, worker-thread export builds and rate limits). `npm run
 * test:e2e` builds first. No Gemini key is ever used here: GEMINI_API_KEY is forced empty, so a
 * repo-root .env.local/.env can't make the suite call the real API; /api/process is mocked at the network
 * layer (page.route) only where a test needs an AI answer.
 */
const PORT = 4319;

/** Browsers to run: E2E_BROWSERS=chromium,firefox,webkit (default: all three). */
const browsers = (process.env.E2E_BROWSERS ?? 'chromium,firefox,webkit').split(',');

const chromiumProjects = [
  {
    name: 'desktop',
    use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } },
  },
  {
    name: 'mobile',
    use: {
      ...devices['Desktop Chrome'],
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    },
  },
];

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 90_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // Short download directory: deep checkouts on Windows exceed MAX_PATH (260) under
    // test-results/, and Chromium then cancels downloads / can't open file:// paths.
    launchOptions: { downloadsPath: path.join(tmpdir(), 'notesjpg-e2e-downloads') },
  },
  projects: [
    ...(browsers.includes('chromium') ? chromiumProjects : []),
    ...(browsers.includes('firefox')
      ? [
          {
            name: 'firefox',
            use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 860 } },
          },
        ]
      : []),
    ...(browsers.includes('webkit')
      ? [
          {
            name: 'webkit',
            use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 860 } },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'node server/dist/index.js',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'production',
      PORT: String(PORT),
      GEMINI_API_KEY: '',
      // Never read .env.local / .env: the suite must not be able to reach the real API.
      NOTES_JPG_SKIP_ENV_FILES: '1',
      TRUST_PROXY: 'false',
      // The suite makes hundreds of requests from one IP in a few minutes.
      RATE_LIMIT_PER_MIN: '1000',
      RATE_LIMIT_IMPORT_PER_MIN: '1000',
      RATE_LIMIT_EXPORT_PER_MIN: '1000',
      RATE_LIMIT_BUILD_PER_MIN: '1000',
      EXPORT_QUEUE: '20',
    },
  },
});
