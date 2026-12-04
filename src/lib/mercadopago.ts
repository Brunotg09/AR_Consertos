/**
 * Cliente HTTP do Mercado Pago usado pelos fluxos de cobrança (T6–T9).
 *
 * Todas as chamadas são remote-first: quem chama só grava local DEPOIS de
 * sucesso aqui. Falha (rede, 4xx/5xx, token ausente) vira exceção — nunca
 * é engolida.
 *
 * Sem rede em teste: as rotas/orquestrações injetam estas funções como
 * dependências e os testes unitário usam fakes.
 */

const MP_BASE = "https://api.mercadopago.com";
const TIMEOUT_MS = 15_000;

function accessToken(): string {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) throw new Error("Mercado Pago não configurado (MP_ACCESS_TOKEN)");
  return token;
}

async function putPreapproval(
  preapprovalId: string,
  body: Record<string, unknown>,
  idempotencyKey?: string
): Promise<void> {
  const res = await fetch(`${MP_BASE}/preapproval/${preapprovalId}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken()}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Mercado Pago recusou a atualização do preapproval (${res.status}): ${detail.slice(0, 300)}`
    );
  }
}

/** PUT /preapproval/{id} {status:"cancelled"} — cancela a recorrência. */
export async function cancelPreapproval(
  preapprovalId: string,
  idempotencyKey?: string
): Promise<void> {
  await putPreapproval(preapprovalId, { status: "cancelled" }, idempotencyKey);
}

/** PUT /preapproval/{id} {status:"paused"} — pausa a cobrança (carência/T9). */
export async function pausePreapproval(
  preapprovalId: string,
  idempotencyKey?: string
): Promise<void> {
  await putPreapproval(preapprovalId, { status: "paused" }, idempotencyKey);
}

/**
 * PUT /preapproval/{id} {auto_recurring:{transaction_amount}} — preço
 * promocional → cheio (T6). O valor local só muda após este PUT confirmado.
 */
export async function updatePreapprovalPrice(
  preapprovalId: string,
  amount: number,
  idempotencyKey?: string
): Promise<void> {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Valor de preço inválido");
  }
  await putPreapproval(
    preapprovalId,
    { auto_recurring: { transaction_amount: amount } },
    idempotencyKey ?? `price:${preapprovalId}:${amount}`
  );
}

/**
 * POST /v1/payments/{id}/refunds — reembolso (T8), total ou parcial.
 * `idempotencyKey` evita dois refunds para o mesmo duplo clique.
 */
export async function createRefund(
  paymentId: string,
  amount: number,
  idempotencyKey: string
): Promise<{ id: string | null }> {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Valor de reembolso inválido");
  }

  const res = await fetch(`${MP_BASE}/v1/payments/${paymentId}/refunds`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken()}`,
      "Content-Type": "application/json",
      "X-Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ amount }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Mercado Pago recusou o reembolso (${res.status}): ${detail.slice(0, 300)}`
    );
  }

  const data = (await res.json().catch(() => ({}))) as { id?: unknown };
  return { id: data?.id != null ? String(data.id) : null };
}
