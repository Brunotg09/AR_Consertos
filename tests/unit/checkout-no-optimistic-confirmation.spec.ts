import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * Trava a correção da confirmação otimista de pagamento.
 *
 * Antes, o checkout gravava `payment_status: "pago"` e
 * `amount_paid: serviceTotal` no INSERT da OS — além de forjar o
 * pagamento, estourava o CHECK (que só aceita inglês) e derrubava o
 * pedido inteiro.
 */
const CHECKOUT = path.join(__dirname, "..", "..", "app", "checkout", "page.tsx");
const PAYMENT_DIALOG = path.join(
  __dirname,
  "..",
  "..",
  "src",
  "components",
  "PaymentDialog.tsx"
);

const checkout = fs.readFileSync(CHECKOUT, "utf8");
const dialog = fs.readFileSync(PAYMENT_DIALOG, "utf8");

/**
 * Remove comentários: as asserções são sobre CÓDIGO. Sem isto, um
 * comentário que descreve o bug antigo (ex.: "havia um timer de 30s")
 * fazia o teste falhar sem que houvesse regressão real.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const dialogCode = stripComments(dialog);

test.describe("checkout não grava pagamento antes do gateway", () => {
  test("não insere OS com payment_status pago", () => {
    expect(checkout).not.toMatch(/payment_status:\s*["']pago["']/);
    expect(checkout).not.toMatch(/payment_status:\s*["']paid["']/);
  });

  test("não insere OS com valor pago otimista", () => {
    expect(checkout).not.toMatch(/amount_paid:\s*serviceTotal/);
  });

  test("OS nasce pendente e zerada", () => {
    expect(checkout).toMatch(/payment_status:\s*["']pending["']/);
    expect(checkout).toMatch(/amount_paid:\s*0/);
  });

  test("não usa mais os valores em português que estouravam o CHECK", () => {
    expect(checkout).not.toMatch(/payment_status:\s*["']pendente["']/);
    expect(checkout).not.toMatch(/payment_status:\s*["']pago_parcial["']/);
  });
});

test.describe("PaymentDialog não afirma aprovação sem o gateway", () => {
  test("não chama onPaid por timer", () => {
    // Cada setTimeout é inspecionado: nenhum pode invocar onPaid.
    const timers = Array.from(dialogCode.matchAll(/setTimeout\(/g));
    for (const timer of timers) {
      const start = timer.index ?? 0;
      const body = dialogCode.slice(start, start + 300);
      expect(body, "onPaid não pode ser chamado dentro de setTimeout").not.toContain(
        "onPaid"
      );
    }
  });

  test("usa resolvePaymentOutcome para decidir", () => {
    expect(dialog).toContain("resolvePaymentOutcome");
  });

  test("confirmação vem da leitura do status no banco", () => {
    expect(dialog).toContain('data?.payment_status === "paid"');
  });

  test("aprovado só quando o outcome é approved", () => {
    expect(dialog).toMatch(/if \(outcome === "approved"\) \{/);
  });
});
