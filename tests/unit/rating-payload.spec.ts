import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * Regressões das correções de exposição de dados.
 *
 * Estes testes leem a migration corretiva e travam as decisões exatas que
 * fecharam os achados: `SELECT *` na RPC pública de avaliação e a policy
 * de leitura pública de parceiros. Se alguém "simplificar" o SQL de volta,
 * o teste falha.
 */
const MIGRATION = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "migrations",
  "20261130043404_homologacao_segura.sql"
);

const sql = fs.readFileSync(MIGRATION, "utf8");

/** Extrai o corpo de uma função pelo nome, entre $$ ... $$. */
function functionBody(name: string): string {
  const re = new RegExp(
    `FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$;`,
    "m"
  );
  const match = sql.match(re);
  if (!match) throw new Error(`Função ${name} não encontrada na migration`);
  return match[1];
}

test.describe("avaliação pública não expõe dados internos", () => {
  test("get_service_order_by_rating_token não usa SELECT *", () => {
    const body = functionBody("get_service_order_by_rating_token");
    expect(body).not.toMatch(/SELECT\s+\*/i);
  });

  test("retorna exatamente as colunas que a página exibe", () => {
    const declared = sql.match(
      /FUNCTION public\.get_service_order_by_rating_token\([\s\S]*?\) RETURNS TABLE \(([\s\S]*?)\)/
    );
    expect(declared, "RETURNS TABLE ausente").toBeTruthy();

    const columns = declared![1]
      .split(",")
      .map((c) => c.trim().split(/\s+/)[0])
      .filter(Boolean);

    expect(columns.sort()).toEqual(
      [
        "id",
        "client_name",
        "category",
        "total",
        "completed_at",
        "status",
        "rating",
        "review",
        "rated_at",
      ].sort()
    );
  });

  test("não devolve PII nem economia do parceiro", () => {
    const body = functionBody("get_service_order_by_rating_token");
    // Só a lista de projeção: o WHERE usa rating_token (é a chave de busca).
    const projected = body.match(/SELECT([\s\S]*?)FROM public\.service_orders/);
    expect(projected, "lista de SELECT ausente").toBeTruthy();
    const columns = projected![1];

    for (const forbidden of [
      "client_cpf",
      "client_phone",
      "client_address",
      "partner_value",
      "commission_value",
      "rating_token",
      "mp_account_id",
      "user_id",
    ]) {
      expect(columns, `coluna ${forbidden} não pode ser retornada`).not.toContain(
        forbidden
      );
    }
  });

  test("a função continua restrita a anon + authenticated", () => {
    expect(sql).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\.get_service_order_by_rating_token\(uuid\) FROM PUBLIC/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.get_service_order_by_rating_token\(uuid\) TO anon, authenticated/
    );
  });
});

test.describe("parceiros não são mais legíveis publicamente", () => {
  test("dropa a policy de leitura pública", () => {
    expect(sql).toMatch(
      /DROP POLICY IF EXISTS "public_read_active_partners" ON public\.partners/
    );
    expect(sql).toMatch(
      /DROP POLICY IF EXISTS "public_select_active_partners" ON public\.partners/
    );
  });

  test("revoga SELECT da tabela bruta para anon", () => {
    expect(sql).toMatch(/REVOKE SELECT ON public\.partners FROM anon/);
  });

  test("a projeção pública expõe apenas 4 colunas seguras", () => {
    const viewMatch = sql.match(
      /CREATE OR REPLACE VIEW public\.active_partners_directory[\s\S]*?FROM public\.partners[\s\S]*?;/
    );
    expect(viewMatch, "view active_partners_directory ausente").toBeTruthy();
    const view = viewMatch![0];
    expect(view).toContain("p.active = true");

    const projected = view.match(/SELECT([\s\S]*?)FROM public\.partners/);
    expect(projected, "lista de SELECT da view ausente").toBeTruthy();

    // Nomes de SAÍDA: coluna simples (p.x) ou alias (AS y).
    const outputColumns = projected![1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const alias = s.match(/\bAS\s+(\w+)$/i);
        if (alias) return alias[1];
        const bare = s.match(/^p\.(\w+)$/);
        return bare ? bare[1] : s;
      });

    expect(outputColumns.sort()).toEqual(
      ["id", "full_name", "categories", "mp_connected"].sort()
    );

    // Nenhuma coluna sensível chega ao cliente.
    for (const forbidden of [
      "cpf",
      "address_",
      "email",
      "phone",
      "user_id",
      "notes",
      "mp_account_id",
      "photo_url",
      "bio",
    ]) {
      expect(outputColumns, `${forbidden} não pode ser projetada`).not.toContain(
        forbidden
      );
    }
  });

  test("a view é explícita sobre rodar com privilégio de dono", () => {
    expect(sql).toMatch(/WITH \(security_invoker = false, security_barrier = true\)/);
    expect(sql).toMatch(
      /GRANT SELECT ON public\.active_partners_directory TO authenticated/
    );
  });
});

test.describe("avaliação autenticada exige dono", () => {
  test("sem order_id, exige vínculo via item de pedido do chamador", () => {
    const body = functionBody("submit_service_rating");
    expect(body).toMatch(/oi\.service_order_id = v_so\.id/);
    expect(body).toMatch(/o\.user_id = auth\.uid\(\)/);
  });

  test("gravação pública é atômica (condição no UPDATE)", () => {
    const body = functionBody("submit_service_rating_public");
    expect(body).toMatch(/WHERE id = v_so\.id\s+AND rated_at IS NULL/);
    expect(body).toMatch(/IF NOT FOUND THEN/);
  });
});

test.describe("RPCs com guarda interna", () => {
  test("get_service_net_total exige admin, service_role ou dono/membro", () => {
    const body = functionBody("get_service_net_total");
    expect(body).toMatch(/current_setting\('request\.jwt\.claim\.role'/);
    expect(body).toMatch(/service_team_members/);
    expect(body).toMatch(/RAISE EXCEPTION 'Não autorizado/);
  });

  test("get_partner_performance exige admin ou o próprio parceiro", () => {
    const body = functionBody("get_partner_performance");
    expect(body).toMatch(/IF NOT public\.is_admin\(\) THEN/);
    expect(body).toMatch(/p\.user_id = auth\.uid\(\)/);
  });
});
