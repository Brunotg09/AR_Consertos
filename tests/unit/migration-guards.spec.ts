import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * Regressões encontradas na revisão independente da migration.
 *
 * A mais grave: as guards foram escritas com SECURITY DEFINER, o que faz
 * `current_user` ser sempre o dono da função (postgres) — ou seja, a
 * guarda avaliaria "privilegiado" para TODO mundo e nunca bloquearia
 * nada. Estas asserções impedem que isso volte.
 */
const MIGRATION = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "migrations",
  "20261130043404_homologacao_segura.sql"
);
const PGTAP = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "tests",
  "homologacao_segura_test.sql"
);

const sql = fs.readFileSync(MIGRATION, "utf8");
const pgtap = fs.readFileSync(PGTAP, "utf8");

/** Cabeçalho da função (do CREATE ao AS $$) para inspecionar SECURITY. */
function functionHeader(name: string): string {
  const re = new RegExp(`FUNCTION public\\.${name}\\([\\s\\S]*?AS \\$\\$`, "m");
  const match = sql.match(re);
  if (!match) throw new Error(`Função ${name} não encontrada`);
  return match[0];
}

test.describe("guards que dependem de current_user são INVOKER", () => {
  const guards = [
    "block_direct_security_profile_change",
    "guard_order_item_financial_columns",
    "guard_service_order_payment_insert",
    "guard_order_completion",
  ];

  for (const name of guards) {
    test(`${name} não é SECURITY DEFINER`, () => {
      const header = functionHeader(name);
      expect(header).toContain("SECURITY INVOKER");
      expect(header).not.toContain("SECURITY DEFINER");
    });
  }

  test("so_sync_order_item continua DEFINER (precisa atravessar as guards)", () => {
    expect(functionHeader("so_sync_order_item")).toContain("SECURITY DEFINER");
  });
});

test.describe("coluna real do item de pedido", () => {
  test("usa service_order_id (item_service_order_id é alias de RPC)", () => {
    expect(sql).not.toContain("oi.item_service_order_id");
    expect(sql).toContain("oi.service_order_id = v_so.id");
  });
});

test.describe("sincronização dispara em mudança financeira", () => {
  test("a trigger não depende só de status", () => {
    const trigger = sql.match(
      /CREATE TRIGGER trg_so_sync_order_item[\s\S]*?EXECUTE FUNCTION public\.so_sync_order_item\(\);/
    );
    expect(trigger, "trigger trg_so_sync_order_item ausente").toBeTruthy();

    const text = trigger![0];
    expect(text).toContain("OLD.payment_status IS DISTINCT FROM NEW.payment_status");
    expect(text).toContain("OLD.amount_paid    IS DISTINCT FROM NEW.amount_paid");
    expect(text).toContain("OLD.status           IS DISTINCT FROM NEW.status");
  });
});

test.describe("constraint de notificação", () => {
  test("inclui payment_overdue (escrito pelo webhook de assinatura)", () => {
    expect(sql).toContain("'payment_overdue'");
  });

  test("NOT VALID: não aborta por dados legados", () => {
    expect(sql).toMatch(/partner_notifications_type_check[\s\S]*?NOT VALID;/);
  });
});

test.describe("pgTAP usa casts válidos", () => {
  test("não usa ::regproc com assinatura de função", () => {
    expect(pgtap).not.toMatch(/::regproc\)/);
  });

  test("plan(N) bate com o número de testes", () => {
    const planned = Number(pgtap.match(/SELECT plan\((\d+)\)/)?.[1]);
    const assertions = (pgtap.match(/^SELECT (ok|is|has_|hasnt_)/gm) || []).length;

    // has_/hasnt_ contam como uma asserção cada; ok/is idem.
    expect(planned).toBeGreaterThan(0);
    expect(assertions).toBe(planned);
  });
});
