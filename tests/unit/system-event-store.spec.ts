import { expect, test } from "@playwright/test";
import { buildSystemEventFilters } from "../../src/lib/system-event-store";

test("filtros do painel têm limites seguros", () => {
  const result = buildSystemEventFilters({ status: "open", severity: "critical", limit: 9999 });
  expect(result.status).toBe("open");
  expect(result.severity).toBe("critical");
  expect(result.limit).toBe(100);
});
