import { defineConfig, devices } from "@playwright/test";

const PORT = "3100";
const URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests",
  use: { baseURL: URL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: {
    command: "pnpm --filter @dp/server exec alchemy dev --stage e2e --no-input",
    url: `${URL}/api/sites`,
    env: { PORT, ALCHEMY_STATE: "local" },
    timeout: 180_000,
  },
});
