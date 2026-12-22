import { defineConfig, devices } from "@playwright/test";

const API_URL = "http://localhost:3100";
const WEB_URL = "http://localhost:4173";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL: WEB_URL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: [
    {
      command: "pnpm --filter @dp/server start",
      url: `${API_URL}/api/sites`,
      env: { PORT: "3100", DATABASE_FILE: ":memory:" },
    },
    {
      command: "pnpm --filter @dp/web preview --port 4173 --strictPort",
      url: WEB_URL,
      env: { API_URL },
    },
  ],
});
