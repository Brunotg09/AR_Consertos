import { expect, test } from "@playwright/test";
import { processMercadoPagoWebhook } from "../../src/lib/mercadopago-webhook-processor";

const SECRET = "test_webhook_secret_123";

// Vetor fixo (mesmo do teste de assinatura): manifest
// id:123456789;request-id:req-abc-001;ts:1764500000;
const DATA_ID = "123456789";
const REQUEST_ID = "req-abc-001";
const VALID_HEADER =
  "ts=1764500000,v1=667202b1a3a5bb634943c6c147e9ebf558941bb719a2015dea9e33fa1d1189f0";

interface Harness {
  calls: {
    fetch: number;
    process: number;
    mark: number;
  };
  result: Awaited<ReturnType<typeof processMercadoPagoWebhook>>;
}

async function run(options?: {
  signatureHeader?: string | null;
  secret?: string;
  topic?: string;
  failProcess?: boolean;
  failFetch?: boolean;
  failMark?: boolean;
}): Promise<Harness> {
  const calls = { fetch: 0, process: 0, mark: 0 };

  const result = await processMercadoPagoWebhook({
    secret: options?.secret ?? SECRET,
    signatureHeader:
      options?.signatureHeader === undefined ? VALID_HEADER : options.signatureHeader,
    requestId: REQUEST_ID,
    topic: options?.topic ?? "payment",
    dataId: DATA_ID,
    action: "payment.updated",
    body: { data: { id: DATA_ID } },

    fetchResource: async () => {
      calls.fetch += 1;
      if (options?.failFetch) throw new Error("MP fora do ar");
      return { id: DATA_ID, status: "approved", transaction_amount: 100 };
    },

    processEvent: async () => {
      calls.process += 1;
      if (options?.failProcess) throw new Error("RPC falhou");
    },

    markProcessed: async () => {
      calls.mark += 1;
      if (options?.failMark) throw new Error("falha ao marcar log");
    },

    logError: () => {},
  });

  return { calls, result };
}

test.describe("assinatura", () => {
  test("assinatura inválida: 401 e NADA é consultado/processado", async () => {
    const { calls, result } = await run({ signatureHeader: "ts=1,v1=abc" });

    expect(result.status).toBe(401);
    expect(calls.fetch).toBe(0);
    expect(calls.process).toBe(0);
    expect(calls.mark).toBe(0);
  });

  test("header ausente: 401", async () => {
    const { result } = await run({ signatureHeader: null });
    expect(result.status).toBe(401);
  });

  test("segredo não configurado falha fechado", async () => {
    const { result } = await run({ secret: "" });
    expect(result.status).toBe(401);
  });

  test("assinatura válida passa", async () => {
    const { result } = await run();
    expect(result.status).toBe(200);
  });
});

test.describe("retry do Mercado Pago", () => {
  test("erro de processamento: 500 e NÃO marca como processado", async () => {
    // Regressão do bug principal: a RPC falhava, o evento era marcado
    // como processado e o crédito se perdia para sempre.
    const { calls, result } = await run({ failProcess: true });

    expect(result.status).toBe(500);
    expect(calls.process).toBe(1);
    expect(calls.mark).toBe(0);
  });

  test("sucesso: 200 e marca como processado uma vez", async () => {
    const { calls, result } = await run();

    expect(result.status).toBe(200);
    expect(calls.process).toBe(1);
    expect(calls.mark).toBe(1);
  });

  test("falha ao consultar o MP: 500 sem processar", async () => {
    const { calls, result } = await run({ failFetch: true });

    expect(result.status).toBe(500);
    expect(calls.process).toBe(0);
    expect(calls.mark).toBe(0);
  });

  test("reenvio após erro processa de novo (idempotência fica na RPC)", async () => {
    const first = await run({ failProcess: true });
    const second = await run();

    expect(first.result.status).toBe(500);
    expect(first.calls.mark).toBe(0);

    expect(second.result.status).toBe(200);
    expect(second.calls.process).toBe(1);
    expect(second.calls.mark).toBe(1);
  });

  test("crédito aplicado mas log falhou: devolve 200 (não reprocessa)", async () => {
    const { calls, result } = await run({ failMark: true });

    expect(result.status).toBe(200);
    expect(calls.process).toBe(1);
  });
});

test.describe("tópicos", () => {
  test("tópico desconhecido: 200 com ignored, sem consultar o MP", async () => {
    const { calls, result } = await run({ topic: "merchant_order" });

    expect(result.status).toBe(200);
    expect(result.body.ignored).toBe(true);
    expect(calls.fetch).toBe(0);
    expect(calls.process).toBe(0);
  });

  test("subscription_preapproval consulta /v1/preapprovals", async () => {
    const paths: string[] = [];
    const result = await processMercadoPagoWebhook({
      secret: SECRET,
      signatureHeader: VALID_HEADER,
      requestId: REQUEST_ID,
      topic: "subscription_preapproval",
      dataId: DATA_ID,
      body: { data: { id: DATA_ID } },
      fetchResource: async (path) => {
        paths.push(path);
        return { status: "authorized" };
      },
      processEvent: async () => {},
      markProcessed: async () => {},
      logError: () => {},
    });

    expect(result.status).toBe(200);
    expect(paths).toEqual([`/v1/preapprovals/${DATA_ID}`]);
  });

  test("subscription_authorized_payment consulta /authorized_payments", async () => {
    const paths: string[] = [];
    await processMercadoPagoWebhook({
      secret: SECRET,
      signatureHeader: VALID_HEADER,
      requestId: REQUEST_ID,
      topic: "subscription_authorized_payment",
      dataId: DATA_ID,
      body: { data: { id: DATA_ID } },
      fetchResource: async (path) => {
        paths.push(path);
        return { status: "approved", transaction_amount: 10 };
      },
      processEvent: async () => {},
      markProcessed: async () => {},
      logError: () => {},
    });

    expect(paths).toEqual([`/authorized_payments/${DATA_ID}`]);
  });
});
