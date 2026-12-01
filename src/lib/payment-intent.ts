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

/** Chave de armazenamento por alvo (pedido, item ou OS). */
export function intentStorageKey(targetType: string, targetId: string | number): string {
  return `mp_intent:${targetType}:${targetId}`;
}

/**
 * Recupera (ou cria) a intenção de um alvo no sessionStorage.
 *
 * sessionStorage e não localStorage: a intenção pertence à aba/sessão de
 * compra. Assim um pedido novo, depois de concluído, não herda a chave de
 * uma compra anterior.
 */
export function getOrCreateClientIntentId(
  targetType: string,
  targetId: string | number,
  storage?: Pick<Storage, "getItem" | "setItem">
): string {
  const key = intentStorageKey(targetType, targetId);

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
      if (existing) return existing;
    } catch {
      /* storage indisponível: segue sem persistir */
    }
  }

  const fresh = createClientIntentId();
  if (store) {
    try {
      store.setItem(key, fresh);
    } catch {
      /* ignore */
    }
  }
  return fresh;
}

/** Limpa a intenção depois de concluída/cancelada. */
export function clearClientIntentId(
  targetType: string,
  targetId: string | number,
  storage?: Pick<Storage, "removeItem">
): void {
  const key = intentStorageKey(targetType, targetId);
  let store: Pick<Storage, "removeItem"> | undefined = storage;
  if (!store) {
    try {
      store = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
    } catch {
      store = undefined;
    }
  }
  try {
    store?.removeItem(key);
  } catch {
    /* ignore */
  }
}
