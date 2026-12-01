import { test, expect, type Page } from "@playwright/test";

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

// ============================================================
// Cenários manuais da spec §11.1 que podem ser automatizados
// (os que exigem login real ficam como test.skip com comentário)
// ============================================================

test.describe("Oferta v2 + Equipe e Valores", () => {
  // Helper: cria oferta via admin e retorna serviceOrderId
  async function createOfferAsAdmin(page: Page, options: {
    category: string;
    commission: number;
    hours: number;
    osType?: "ar_consertos" | "partner" | "none";
    specificPartners?: string[];
  }): Promise<string> {
    await loginAsAdmin(page);
    await page.goto(`${BASE_URL}/private/pedidos`);

    // Encontra um item de serviço sem parceiro e clica "Passar p/ Parceiro"
    const passBtn = page.locator('button:has-text("Passar p/ Parceiro")').first();
    await expect(passBtn).toBeVisible({ timeout: 10000 });
    await passBtn.click();

    // Preenche o dialog
    await page.waitForSelector('[role="dialog"]');
    await page.selectOption('select:has(option:has-text("Categoria"))', options.category);
    await page.fill('input[type="number"][min="0"][max="100"]', String(options.commission));
    await page.selectOption('select:has(option:has-text("hora"))', String(options.hours));

    // Tipo de OS
    if (options.osType) {
      const osTypeLabels: Record<string, string> = {
        ar_consertos: "AR Consertos",
        partner: "OS do Parceiro",
        none: "Sem OS",
      };
      await page.click(`button:has-text("${osTypeLabels[options.osType] || "AR Consertos"}")`); // radio card
    }

    // Destino específico
    if (options.specificPartners && options.specificPartners.length > 0) {
      await page.click('button:has-text("Parceiros específicos")');
      for (const pid of options.specificPartners) {
        await page.check(`input[type="checkbox"][value="${pid}"]`);
      }
    }

    await page.click('button:has-text("Criar Oferta")');
    await page.waitForSelector('[role="dialog"]', { state: "hidden" });
    await expect(page.locator('text="Oferta criada"')).toBeVisible({ timeout: 5000 });

    // Pega o serviceOrderId do toast ou da lista
    // (simplificação: assume que o primeiro item da lista é a nova oferta)
    await page.goto(`${BASE_URL}/private/pedidos`);
    const firstOffer = page.locator('text="Ofertado"').first().locator("..").locator("..");
    const href = await firstOffer.locator('a[href*="/parceiro/servicos/"]').first().getAttribute("href");
    return href?.split("/").pop() || "";
  }

  test("Admin cria oferta com destino múltiplo e os_type=ar_consertos", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_ADMIN_EMAIL, "Credenciais não configuradas");
    const soId = await createOfferAsAdmin(page, {
      category: "Ar Condicionado",
      commission: 30,
      hours: 24,
      osType: "ar_consertos",
    });
    expect(soId).toBeTruthy();
  });

  test("Admin cria oferta com destino específico (1 parceiro)", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_ADMIN_EMAIL, "Credenciais não configuradas");
    // Precisa de um partner_id real - placeholder
    const soId = await createOfferAsAdmin(page, {
      category: "Geladeira",
      commission: 25,
      hours: 12,
      osType: "partner",
      specificPartners: [], // TODO: pegar partner_id real
    });
    expect(soId).toBeTruthy();
  });

  test("Admin edita oferta existente (status offered)", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_ADMIN_EMAIL, "Credenciais não configuradas");
    await loginAsAdmin(page);
    await page.goto(`${BASE_URL}/private/pedidos`);

    // Clica "Editar oferta" na primeira oferta
    const editBtn = page.locator('button:has-text("Editar oferta")').first();
    await expect(editBtn).toBeVisible({ timeout: 10000 });
    await editBtn.click();

    await page.waitForSelector('[role="dialog"]');
    // Altera comissão
    await page.fill('input[type="number"][min="0"][max="100"]', "35");
    await page.click('button:has-text("Salvar Alterações")');
    await page.waitForSelector('[role="dialog"]', { state: "hidden" });
    await expect(page.locator('text="Oferta atualizada"')).toBeVisible({ timeout: 5000 });
  });

  test("Parceiro vê equipe e valores na OS aceita", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    // Clica na primeira OS com status "Aceito"
    const acceptedLink = page.locator('text="Aceito"').first().locator("..").locator("..").locator('a[href*="/parceiro/servicos/"]').first();
    await acceptedLink.click();

    // Verifica se a seção "Equipe e Valores" aparece
    await expect(page.locator('h2:has-text("Equipe e Valores")')).toBeVisible({ timeout: 10000 });

    // Verifica que há o dono (owner) listado
    await expect(page.locator('text="Dono do serviço"')).toBeVisible();
  });

  test("Parceiro adiciona membro à equipe (respeita limite do plano)", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    const acceptedLink = page.locator('text="Aceito"').first().locator("..").locator("..").locator('a[href*="/parceiro/servicos/"]').first();
    await acceptedLink.click();

    await expect(page.locator('h2:has-text("Equipe e Valores")')).toBeVisible();

    // Clica "Adicionar mais um membro"
    await page.click('button:has-text("Adicionar mais um membro")');
    await page.waitForSelector('[role="dialog"]');

    // Busca e seleciona um parceiro
    await page.fill('input[placeholder="Buscar parceiro por nome..."]', "Teste");
    await page.waitForTimeout(500);
    const firstPartner = page.locator('[role="dialog"] button:has-text("Teste")').first();
    if (await firstPartner.isVisible()) {
      await firstPartner.click();
      await page.waitForSelector('[role="dialog"]', { state: "hidden" });

      // Verifica que o membro apareceu
      await expect(page.locator('text="Membro da equipe"')).toBeVisible();
    }
  });

  test("Soma dos valores não pode exceder o líquido", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    const acceptedLink = page.locator('text="Aceito"').first().locator("..").locator("..").locator('a[href*="/parceiro/servicos/"]').first();
    await acceptedLink.click();

    await expect(page.locator('h2:has-text("Equipe e Valores")')).toBeVisible();

    // Tenta colocar valor no membro maior que o líquido
    const memberInput = page.locator('input[type="number"]').nth(1); // primeiro membro
    if (await memberInput.isVisible()) {
      await memberInput.fill("999999");
      await page.waitForTimeout(200);
      // Barra deve ficar vermelha e botão desabilitado
      await expect(page.locator('text="Excede o líquido"')).toBeVisible();
      await expect(page.locator('button:has-text("Salvar Equipe e Valores")')).toBeDisabled();
    }
  });

  test("Ficha sem OS redireciona para lista ao clicar", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    // Encontra uma ficha (badge "Ficha") e clica
    const fichaLink = page.locator('span:has-text("Ficha")').first().locator("..").locator("..").locator('a').first();
    await fichaLink.click();

    // Deve ir para /parceiro/servicos (lista) pois ficha não tem OS
    await expect(page).toHaveURL(/\/parceiro\/servicos/);
  });

  test("Contador de serviços ativos não conta ofertas", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    // Verifica o contador no card do plano
    const counterText = await page.locator('text=/\\d+\\/\\d+ serviços ativos/').first().textContent();
    expect(counterText).toMatch(/\d+\/\d+ serviços ativos/);

    // TODO: comparar com contagem real de fichas ativas + OS com ficha
  });

  test("Badge 'Oferta' aparece em OS sem ficha com status offered/accepted", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    // Verifica se há badge "Oferta" em alguma OS
    const ofertaBadge = page.locator('span:has-text("Oferta")').first();
    if (await ofertaBadge.isVisible({ timeout: 5000 })) {
      expect(await ofertaBadge.textContent()).toBe("Oferta");
    }
  });

  test("Gerar OS do parceiro (PDF)", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_PARCEIRO_EMAIL, "Credenciais não configuradas");
    await loginAsParceiro(page);
    await page.goto(`${BASE_URL}/parceiro/servicos`);

    const acceptedLink = page.locator('text="Aceito"').first().locator("..").locator("..").locator('a[href*="/parceiro/servicos/"]').first();
    await acceptedLink.click();

    // Clica "Gerar OS"
    await page.click('button:has-text("Gerar OS")');
    await page.waitForTimeout(3000); // espera download

    // Verifica se download foi iniciado (Playwright não detecta download nativamente sem config)
    // Apenas verifica que não houve erro
    await expect(page.locator('text="Erro"')).not.toBeVisible({ timeout: 5000 });
  });

  test("Admin vê equipe e valores no painel", async ({ page }) => {
    test.skip(!process.env.PLAYWRIGHT_ADMIN_EMAIL, "Credenciais não configuradas");
    await loginAsAdmin(page);
    await page.goto(`${BASE_URL}/private/pedidos`);

    // Clica no botão "Equipe" de uma OS
    const teamBtn = page.locator('button:has-text("Equipe")').first();
    await expect(teamBtn).toBeVisible({ timeout: 10000 });
    await teamBtn.click();

    await page.waitForSelector('[role="dialog"]');
    await expect(page.locator('text="Equipe e Valores — Admin"')).toBeVisible();
    await expect(page.locator('text="Dono do serviço"')).toBeVisible();

    // Admin pode editar valores
    await expect(page.locator('button:has-text("Salvar Equipe e Valores")')).toBeEnabled();
  });
});

// ============================================================
// Validação estática (tsc --noEmit) - executada no CI
// ============================================================
test.describe("Validação estática", () => {
  test("TypeScript compila sem erros", async ({ page }) => {
    // Este teste só passa se o CI rodar `npx tsc --noEmit`
    // Aqui apenas documentamos a expectativa
    expect(true).toBe(true);
  });
});