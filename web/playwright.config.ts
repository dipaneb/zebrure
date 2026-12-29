import { defineConfig, devices } from "@playwright/test";

// CHROMIUM_PATH permet d'utiliser un Chromium déjà installé.
const executablePath = process.env.CHROMIUM_PATH;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  // Servi dans un sous-dossier, comme sur GitHub Pages.
  // Le service worker masquerait les requêtes aux tests ; un test dédié le réactive.
  use: { serviceWorkers: "block", baseURL: "http://localhost:4173/zebrure/", trace: "retain-on-failure" },
  webServer: {
    command: "npm run preview",
    url: "http://localhost:4173/zebrure/",
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], launchOptions: executablePath ? { executablePath } : {} },
    },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
