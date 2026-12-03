import { expect, test } from "@playwright/test";
import { getPlanValueVisibility, renderPlanValue } from "../../src/lib/owner-plan-view";

test("administrador comum não vê valor individual", () => {
  expect(getPlanValueVisibility(false)).toBe("restricted");
  expect(renderPlanValue(false, 49.99)).toBe("Valor restrito");
});

test("proprietário vê valor formatado", () => {
  expect(getPlanValueVisibility(true)).toBe("visible");
  expect(renderPlanValue(true, 49.99)).toBe("R$ 49,99");
});

test("plano gratuito continua indicando gratuidade para o dono", () => {
  expect(renderPlanValue(true, 0)).toBe("Grátis");
});
