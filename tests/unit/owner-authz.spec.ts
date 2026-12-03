import { expect, test } from "@playwright/test";
import { canAccessOwnerPanel } from "../../src/lib/owner-authz";

test("somente role owner acessa a central", () => {
  expect(canAccessOwnerPanel("owner")).toBe(true);
  expect(canAccessOwnerPanel("admin")).toBe(false);
  expect(canAccessOwnerPanel("partner_gestor")).toBe(false);
  expect(canAccessOwnerPanel(null)).toBe(false);
  expect(canAccessOwnerPanel(undefined)).toBe(false);
});
