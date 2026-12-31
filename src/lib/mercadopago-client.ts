/**
 * Helpers de cliente do Mercado Pago (browser) compartilhados entre os
 * modais de pagamento: carga do SDK v2, detecção de bandeira, formatação e
 * consulta do payment_method_id autoritativo pelo BIN.
 */

export const MP_PUBLIC_KEY = process.env.NEXT_PUBLIC_MP_PUBLIC_KEY || "";

/** Carrega o SDK do Mercado Pago v2 sob demanda. */
export function loadMpSdk(): Promise<any> {
  return new Promise((resolve, reject) => {
    const w = window as any;
    if (w.MercadoPago) return resolve(w.MercadoPago);
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-mp-sdk="true"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(w.MercadoPago));
      existing.addEventListener("error", () =>
        reject(new Error("Falha ao carregar SDK do Mercado Pago"))
      );
      return;
    }
    const script = document.createElement("script");
    script.src = "https://sdk.mercadopago.com/js/v2";
    script.async = true;
    script.dataset.mpSdk = "true";
    const timeout = setTimeout(() => {
      reject(new Error("Timeout ao carregar SDK do Mercado Pago (SDK)"));
    }, 15000);
    script.onload = () => {
      clearTimeout(timeout);
      resolve(w.MercadoPago);
    };
    script.onerror = () => {
      clearTimeout(timeout);
      console.error("[MP/card] falha ao baixar o script do SDK:", script.src);
      reject(new Error("Falha ao carregar SDK do Mercado Pago"));
    };
    document.body.appendChild(script);
  });
}

/** Fallback de detecção de bandeira (o MP devolve o payment_method_id autoritativo). */
export function detectBrand(value: string): string {
  const n = value.replace(/\D/g, "");
  if (/^4/.test(n)) return "visa";
  // Inclui o BIN de teste Mastercard 5031... (começa em 50), mas não 5041/5066/5067/5090
  // que são Elo (inclusive o cartão de débito de teste Elo 5067...).
  if (/^(5[1-5]|5031|2[2-7])/.test(n)) return "master";
  if (/^3[47]/.test(n)) return "amex";
  if (/^(606282|3841)/.test(n)) return "hipercard";
  if (/^(4011|4312|4389|5041|5066|5067|5090|6277|6362|6363|65)/.test(n)) return "elo";
  if (/^3(?:0[0-5]|[68])/.test(n)) return "diners";
  if (/^6(?:011|4[4-9]|5)/.test(n)) return "discover";
  return "visa";
}

export const BRAND_LABEL: Record<string, string> = {
  visa: "Visa",
  master: "Mastercard",
  amex: "Amex",
  hipercard: "Hipercard",
  elo: "Elo",
  diners: "Diners",
  discover: "Discover",
};

export function formatCardNumber(value: string): string {
  const n = value.replace(/\D/g, "").slice(0, 16);
  return n.replace(/(.{4})/g, "$1 ").trim();
}

export function formatExpiry(value: string): string {
  const n = value.replace(/\D/g, "").slice(0, 4);
  if (n.length <= 2) return n;
  return `${n.slice(0, 2)}/${n.slice(2)}`;
}

export type CardPaymentType = "credit_card" | "debit_card";

/**
 * Descobre o payment_method_id real da bandeira/tipo no MP. Se a consulta
 * falhar, usa a detecção local (o MP ainda valida o token no servidor).
 *
 * Importante: `getPaymentMethods` devolve crédito E débito do mesmo BIN;
 * filtrar por `payment_type_id` evita mandar um débito como crédito (ou
 * vice-versa), o que fazia o teste de cartão de débito falhar.
 */
export async function resolvePaymentMethodId(
  mp: any,
  cardNumberDigits: string,
  paymentType?: CardPaymentType
): Promise<string> {
  const brand = detectBrand(cardNumberDigits);
  const debitFallback =
    brand === "master"
      ? "debmaster"
      : brand === "hipercard"
        ? "debhipercard"
        : `deb${brand}`;
  const fallback = paymentType === "debit_card" ? debitFallback : brand;

  try {
    const pm = await mp.getPaymentMethods({ bin: cardNumberDigits.slice(0, 8) });
    const results: Array<{ id?: string; payment_type_id?: string }> =
      Array.isArray(pm?.results) ? pm.results : [];
    const matchesBrand = (r?: { id?: string }) => {
      const id = String(r?.id || "").toLowerCase();
      if (!id) return false;
      return brand === "master"
        ? id.includes("master") || id.includes("maestro")
        : id.includes(brand);
    };
    // Um mesmo BIN pode devolver mais de uma bandeira/tipo; prioriza o id
    // que combina com a bandeira detectada e depois cai no primeiro do tipo.
    const pick = (list: Array<{ id?: string; payment_type_id?: string }>) =>
      list.find(matchesBrand) || list[0];

    if (paymentType) {
      const exactList = results.filter(
        (r) => r?.payment_type_id === paymentType
      );
      const exact = pick(exactList);
      if (exact?.id) return exact.id;

      const looseList = results.filter(
        (r) =>
          r?.payment_type_id ===
          (paymentType === "debit_card" ? "debit" : "credit")
      );
      const loose = pick(looseList);
      if (loose?.id) return loose.id;

      if (paymentType === "debit_card") {
        const markedDebit = pick(
          results.filter((r) => /^deb/i.test(r?.id || ""))
        );
        if (markedDebit?.id) return markedDebit.id;
      }
    } else {
      const any = pick(results);
      if (any?.id) return any.id;
    }
  } catch (e) {
    console.warn("[MP/card] getPaymentMethods falhou:", e);
  }
  return fallback;
}
