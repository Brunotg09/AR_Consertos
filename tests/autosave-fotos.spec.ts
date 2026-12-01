import { test, expect, type Page } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";
const PARCEIRO_EMAIL = process.env.PLAYWRIGHT_PARCEIRO_EMAIL || "parceiro@teste.com";
const PARCEIRO_PASSWORD = process.env.PLAYWRIGHT_PARCEIRO_PASSWORD || "senha123";

async function loginAsParceiro(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.fill('input[type="email"]', PARCEIRO_EMAIL);
  await page.fill('input[type="password"]', PARCEIRO_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/parceiro/**");
}

/** PNG 1x1 em memória (evita depender de arquivo no repositório). */
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

/** Abre o primeiro serviço em andamento do parceiro. */
async function abrirServicoEmAndamento(page: Page): Promise<string> {
  await loginAsParceiro(page);
  await page.goto(`${BASE_URL}/parceiro/servicos`);

  const link = page.locator('a[href*="/parceiro/servicos/"]').first();
  await expect(link).toBeVisible({ timeout: 15000 });
  const href = await link.getAttribute("href");
  await link.click();
  await page.waitForURL("**/parceiro/servicos/**");
  return href?.split("/").pop() || "";
}

test.describe("Autosave de fotos do serviço", () => {
  test.beforeEach(async () => {
    test.skip(
      !process.env.PLAYWRIGHT_PARCEIRO_EMAIL,
      "Credenciais não configuradas"
    );
  });

  test("Foto adicionada continua na OS depois de recarregar", async ({ page }) => {
    const orderId = await abrirServicoEmAndamento(page);
    expect(orderId).toBeTruthy();

    // Sobe uma foto no campo ANTES (input de galeria, sem capture)
    const input = page.locator('input[type="file"][accept="image/*"]:not([capture])').first();
    await input.setInputFiles({
      name: "foto-teste.png",
      mimeType: "image/png",
      buffer: PNG_1x1,
    });

    // Toast de sucesso + indicador de salvo
    await expect(page.locator('text=Foto adicionada')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('text=✓ Salvo')).toBeVisible({ timeout: 15000 });

    // Recarrega: a foto tem que continuar (prova o autosave)
    await page.reload();
    await expect(page.locator('img[alt="antes"]').first()).toBeVisible({
      timeout: 15000,
    });
  });

  test("Foto apagada some da OS e da lista", async ({ page }) => {
    await abrirServicoEmAndamento(page);

    const input = page.locator('input[type="file"][accept="image/*"]:not([capture])').first();
    await input.setInputFiles({
      name: "foto-teste.png",
      mimeType: "image/png",
      buffer: PNG_1x1,
    });
    await expect(page.locator('text=Foto adicionada')).toBeVisible({ timeout: 15000 });

    const antes = page.locator('img[alt="antes"]');
    const total = await antes.count();
    expect(total).toBeGreaterThan(0);

    // Apaga (o botão usa confirm())
    page.once("dialog", (d) => d.accept());
    await page.locator('button[title="Apagar foto"]').first().click();

    await expect(page.locator('text=✓ Salvo')).toBeVisible({ timeout: 15000 });

    // Recarrega: tem que continuar sem a foto
    await page.reload();
    await expect(page.locator('img[alt="antes"]')).toHaveCount(total - 1, {
      timeout: 15000,
    });
  });
});
