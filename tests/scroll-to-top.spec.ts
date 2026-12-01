import { expect, test } from "@playwright/test";

async function scrollAwayFromTop(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, Math.min(1000, maxScroll));
  });

  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
}

test.describe("Navegação com reset de scroll", () => {
  test("abre toda rota no topo, inclusive ao revisitar uma rota", async ({ page }) => {
    await page.goto("/servicos");
    await expect(page.locator("h1")).toBeVisible();
    await scrollAwayFromTop(page);

    await page.locator('header a[href="/"]').first().click();
    await expect(page).toHaveURL(/\/$/);

    // Revisão via navegação cliente: a implementação antiga restaura a posição
    // salva de /servicos porque esse pathname já foi visitado.
    await page.locator('a[href="/servicos"]').first().evaluate((link) => {
      (link as HTMLAnchorElement).click();
    });
    await expect(page).toHaveURL(/\/servicos$/);

    // Aguarda o possível requestAnimationFrame da restauração antiga.
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("não restaura a posição ao voltar, avançar ou recarregar", async ({ page }) => {
    await page.goto("/servicos");
    await expect(page.locator("h1")).toBeVisible();
    await scrollAwayFromTop(page);

    await page.locator('header a[href="/"]').first().click();
    await expect(page).toHaveURL(/\/$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/servicos$/);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.goForward();
    await expect(page).toHaveURL(/\/$/);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.goto("/servicos");
    await expect(page.locator("h1")).toBeVisible();
    await scrollAwayFromTop(page);
    await page.reload();
    await expect(page.locator("h1")).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("mantém o reset também no layout administrativo", async ({ page }) => {
    await page.goto("/private/login");
    await expect(page.locator("h1")).toBeVisible();

    await page.locator('a[href="/"]').first().click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/private/login");
    await expect(page.locator("h1")).toBeVisible();

    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("preserva um destino de hash válido", async ({ page }) => {
    await page.goto("/cadastro");
    await expect(page.locator("h1")).toBeVisible();

    await page.evaluate(() => {
      const target = document.createElement("div");
      target.id = "test-scroll-target";
      target.style.height = "1px";
      target.style.marginTop = "1500px";
      document.body.appendChild(target);
      window.location.hash = "test-scroll-target";
    });

    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);
  });
});
