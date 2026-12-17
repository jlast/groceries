import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
export default defineConfig({
  testDir: "./e2e", fullyParallel: false, workers: 1,
  use: { baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: { command: "npm run dev -- --port 3100", url: "http://127.0.0.1:3100", reuseExistingServer: false, timeout: 60000, env: { DATABASE_PATH: `./data/e2e-${randomUUID()}.sqlite`, OPENAI_API_KEY: "", JUMBO_MCP_URL: "", JUMBO_MCP_TOKEN: "", EMAIL_FROM: "", APP_URL: "", HOUSEHOLD_INVITE_CODE: "e2e-household-invite" } },
});
