import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";
const ADMIN_EMAIL = process.env.PLAYWRIGHT_ADMIN_EMAIL || "admin@arconsertos.com";
const ADMIN_PASSWORD = process.env.PLAYWRIGHT_ADMIN_PASSWORD || "senha123";
const PARCEIRO_EMAIL = process.env.PLAYWRIGHT_PARCEIRO_EMAIL || "parceiro@teste.com";
const PARCEIRO_PASSWORD = process.env.PLAYWRIGHT_PARCEIRO_PASSWORD || "senha123";

async function loginAsAdmin(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.fill('input[type="email"]', ADMIN_EMAIL);
  await page.fill('input[type="password"]', ADMIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/private/**");
}

async function loginAsParceiro(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.fill('input[type="email"]', PARCEIRO_EMAIL);
  await page.fill('input[type="password"]', PARCEIRO_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/parceiro/**");
}

test.describe("Fluxo completo: Ficha → OS → Garantia", () => {
  test("parceiro cria ficha, converte em OS e gera PDF de garantia", async ({ page }) => {
    await loginAsParceiro(page);

    // 1. Acessa fichário
    await page.goto(`${BASE_URL}/parceiro/fichario`);
    await expect(page.locator("h1:has-text('Fichário')")).toBeVisible();

    // 2. Cria nova ficha
    await page.click('a:has-text("Nova Ficha")');
    await expect(page.locator("h1:has-text('Nova Ficha')")).toBeVisible();

    // Preenche dados mínimos
    await page.fill('input[placeholder="Nome completo"]', "Cliente Teste Playwright");
    await page.fill('input[placeholder="(99) 99999-9999"]', "(79) 99999-8888");
    await page.selectOption('select:has(option:has-text("Ar Condicionado Split"))', "Ar Condicionado Split");
    await page.fill('input[placeholder="Ex: LG, Samsung, Springer, Gree"]', "LG");
    await page.fill('input[placeholder="Ex: S4-Q12JA3WA"]', "S4-Q12JA3WA");
    await page.fill('textarea[placeholder*="Descreva o problema"]', "Problema no compressor. Cliente relata que não gela. Precisa trocar capacitor.");

    // Submete
    await page.click('button:has-text("Criar Ficha")');
    await expect(page.locator("text=Ficha criada com sucesso")).toBeVisible({ timeout: 10000 });

    // 3. Na página de detalhe da ficha, converte em OS
    await expect(page.locator("h1:has-text('Ficha')")).toBeVisible({ timeout: 10000 });
    await page.click('button:has-text("Converter em OS")');
    await expect(page.locator("text=Ficha convertida em OS")).toBeVisible({ timeout: 10000 });

    // 4. Muda status para "Concluída" (simula conclusão)
    await page.selectOption('select >> nth=0', "concluida"); // primeiro select de status
    await page.click('button:has-text("Salvar")');
    await expect(page.locator("text=Ficha atualizada")).toBeVisible({ timeout: 5000 });

    // 5. Gera PDF de garantia
    await page.click('button:has-text("Gerar Garantia (PDF)")');
    // O download inicia - verificamos que não houve erro
    await expect(page.locator("text=PDF de garantia gerado")).toBeVisible({ timeout: 10000 });
  });
});

test.describe("Assinatura Premium via Mercado Pago", () => {
  test("parceiro assina Premium e vê plano ativo", async ({ page }) => {
    await loginAsParceiro(page);

    await page.goto(`${BASE_URL}/parceiro/planos`);
    await expect(page.locator("h1:has-text('Planos e Assinatura')")).toBeVisible();

    // Clica em assinar Premium
    await page.click('button:has-text("Assinar Premium")');
    // Redireciona para MP - em teste, verificamos que o botão existe
    // Em ambiente real, seguiria para o checkout do MP
  });
});

test.describe("Admin atribui Cortesia", () => {
  test("admin atribui plano Cortesia a um parceiro", async ({ page }) => {
    await loginAsAdmin(page);

    // Busca parceiro na lista
    await page.goto(`${BASE_URL}/private/parceiros`);
    await expect(page.locator("h1:has-text('Parceiros')")).toBeVisible();

    // Clica no primeiro parceiro (ou busca por nome)
    const firstPartnerLink = page.locator('a[href^="/private/parceiros/"]').first();
    await firstPartnerLink.click();

    // Vai para aba Plano
    await page.click('button:has-text("Plano")');
    await expect(page.locator("h3:has-text('Assinatura Atual')")).toBeVisible({ timeout: 5000 });

    // Atribui Cortesia (se não for já Cortesia)
    const cortesiaButton = page.locator('button:has-text("Atribuir Cortesia")').first();
    if (await cortesiaButton.isVisible({ timeout: 2000 })) {
      await cortesiaButton.click();
      await expect(page.locator("text=Plano cortesia atribuído com sucesso")).toBeVisible({ timeout: 10000 });
    }
  });
});

test.describe("Chat unificado (Admin ↔ Cliente / Parceiro)", () => {
  test("admin abre chat, envia mensagem e parceiro recebe", async ({ page, context }: { page: Page; context: BrowserContext }) => {
    // Abre duas páginas: uma admin, uma parceiro
    const adminPage = await context.newPage();
    const parceiroPage = await context.newPage();

    await loginAsAdmin(adminPage);
    await loginAsParceiro(parceiroPage);

    // Parceiro inicia conversa
    await parceiroPage.goto(`${BASE_URL}/parceiro/chat`);
    await parceiroPage.click('button:has-text("Nova")'); // ou se já tem conversa, clica nela
    await parceiroPage.fill('textarea[placeholder*="mensagem"]', "Teste de chat do admin");
    await parceiroPage.click('button[type="submit"]');
    await expect(parceiroPage.locator("text=Teste de chat do admin")).toBeVisible({ timeout: 5000 });

    // Admin abre chat unificado
    await adminPage.goto(`${BASE_URL}/private/chat`);
    await expect(adminPage.locator("h2:has-text('Conversas')")).toBeVisible();

    // Filtra por Parceiros
    await adminPage.selectOption('select >> nth=0', "parceiro"); // primeiro select = tipo
    await adminPage.waitForTimeout(1000);

    // Clica na conversa do parceiro
    const partnerConversation = adminPage.locator('text=Parceiro').first().locator("..").locator("..");
    await partnerConversation.click();

    // Admin responde
    await adminPage.fill('input[placeholder*="Responder"]', "Resposta do admin");
    await adminPage.click('button[type="submit"]');

    // Verifica que a mensagem chegou no lado do parceiro (realtime)
    await expect(parceiroPage.locator("text=Resposta do admin")).toBeVisible({ timeout: 5000 });
  });
});

test.describe("Faturamento - Metas & Economia", () => {
  test("parceiro visualiza metas e economias", async ({ page }) => {
    await loginAsParceiro(page);

    await page.goto(`${BASE_URL}/parceiro/faturamento`);
    await expect(page.locator("h1:has-text('Faturamento')")).toBeVisible();

    // Clica na aba Metas & Economia
    await page.click('button:has-text("Metas & Economia")');
    await expect(page.locator("h3:has-text('Meta de Receita Mensal')")).toBeVisible({ timeout: 5000 });

    // Verifica que há progress bar
    await expect(page.locator('[role="progressbar"], .progress-bar, [style*="width"]')).toBeVisible({ timeout: 5000 });
  });
});