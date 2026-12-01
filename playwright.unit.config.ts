import { defineConfig } from "@playwright/test";

/**
 * Configuração dos testes unitários.
 *
 * Roda apenas funções puras em Node, sem navegador, sem `webServer` e sem
 * rede. A suíte E2E continua em `playwright.config.ts`, que ignora este
 * diretório para não executar estes testes contra o app.
 */
export default defineConfig({
  testDir: "./tests/unit",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"]],
  use: {
    trace: "off",
  },
  projects: [
    {
      name: "unit",
      use: {},
    },
  ],
  timeout: 15000,
  expect: {
    timeout: 5000,
  },
});
