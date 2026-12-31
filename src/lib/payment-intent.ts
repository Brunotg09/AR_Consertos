/**
 * Identificação da intenção de pagamento no cliente.
 *
 * Isomórfico (navegador e Node): usa apenas `globalThis.crypto`, sem
 * `node:crypto`, para poder ser importado por componentes de cliente.
 *
 * A CHAVE de idempotência do Mercado Pago não é derivada aqui: ela vem do
 * banco (`acquire_payment_intent`), porque precisa ser a mesma em retries,
 * recarregamentos e instâncias serverless diferentes.
 */

export type PaymentIntentStatus =
  | "created"
  | "processing"
  | "approved"
  | "rejected"
  | "failed";

/** UUID novo para uma intenção de cobrança. */
export function createClientIntentId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();

  // Fallback para ambientes sem randomUUID (navegadores antigos).
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Uma intenção aprovada NUNCA deve cobrar de novo: a resposta anterior é
 * reutilizada. É o que impede o duplo clique de cobrar duas vezes.
 */
export function shouldReuseIntent(intent: {
  status?: string | null;
  mp_payment_id?: string | null;
} | null): boolean {
  if (!intent) return false;
  return intent.status === "approved" && !!intent.mp_payment_id;
}

/**
 * Métodos de pagamento que podem cada um ter a própria intenção.
 *
 * PIX e cartão do MESMO alvo+valor não podem dividir a mesma intenção: a
 * chave de idempotência é derivada dela, e o Mercado Pago faria replay da
 * cobrança antiga — um cartão "aprovado na hora" voltava como o PIX pendente
 * (bug real de 30/12: httpStatus 200 + mesmo paymentId do PIX).
 */
const INTENT_METHODS = ["pix", "credit_card", "debit_card"] as const;

/** Chave de armazenamento por alvo (pedido, item ou OS), opcionalmente por método. */
export function intentStorageKey(
  targetType: string,
  targetId: string | number,
  method?: string | null
): string {
  const base = `mp_intent:${targetType}:${targetId}`;
  return method ? `${base}:${method}` : base;
}

function intentAmountKey(storageKey: string): string {
  return `${storageKey}:amount`;
}

/** Normaliza o valor em centavos para comparar intenções sem erro de float. */
function amountScope(amount?: number | null): string | null {
  if (amount === undefined || amount === null) return null;
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(Math.round(n * 100));
}

/**
 * Recupera (ou cria) a intenção de um alvo no sessionStorage.
 *
 * sessionStorage e não localStorage: a intenção pertence à aba/sessão de
 * compra. Assim um pedido novo, depois de concluído, não herda a chave de
 * uma compra anterior.
 *
 * Quando `amount` é informado, a intenção só é reaproveitada se o valor for
 * o mesmo. O banco não permite reutilizar uma intenção com outro valor
 * ("Esta intenção já existe com outro valor"), então mudar o valor de uma
 * cobrança parcial precisa gerar uma nova intenção — mantendo a mesma em
 * retries/duplo clique do mesmo valor.
 *
 * Quando `method` é informado (pix/credit_card/debit_card), a intenção é
 * escopada por método: trocar de PIX para cartão no MESMO valor gera uma
 * nova intenção (e uma nova chave de idempotência no MP), evitando o replay
 * da cobrança PIX anterior.
 */
export function getOrCreateClientIntentId(
  targetType: string,
  targetId: string | number,
  storage?: Pick<Storage, "getItem" | "setItem">,
  amount?: number | null,
  method?: string | null
): string {
  const key = intentStorageKey(targetType, targetId, method);
  const amountKey = intentAmountKey(key);
  const scope = amountScope(amount);

  let store: Pick<Storage, "getItem" | "setItem"> | undefined = storage;
  if (!store) {
    try {
      store = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
    } catch {
      store = undefined;
    }
  }

  if (store) {
    try {
      const existing = store.getItem(key);
      if (existing) {
        const existingScope = store.getItem(amountKey);
        if (scope === null || existingScope === scope) return existing;
      }
    } catch {
      /* storage indisponível: segue sem persistir */
    }
  }

  const fresh = createClientIntentId();
  if (store) {
    try {
      store.setItem(key, fresh);
      if (scope !== null) store.setItem(amountKey, scope);
    } catch {
      /* ignore */
    }
  }
  return fresh;
}

/**
 * Limpa a intenção depois de concluída/cancelada: remove as variações de
 * valor E de método (legado sem sufixo + pix/credit_card/debit_card).
 */
export function clearClientIntentId(
  targetType: string,
  targetId: string | number,
  storage?: Pick<Storage, "removeItem">
): void {
  const base = intentStorageKey(targetType, targetId);
  const keys = [base, intentAmountKey(base)];
  for (const method of INTENT_METHODS) {
    const scoped = intentStorageKey(targetType, targetId, method);
    keys.push(scoped, intentAmountKey(scoped));
  }

  let store: Pick<Storage, "removeItem"> | undefined = storage;
  if (!store) {
    try {
      store = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
    } catch {
      store = undefined;
    }
  }
  try {
    for (const key of keys) store?.removeItem(key);
  } catch {
    /* ignore */
  }
}
