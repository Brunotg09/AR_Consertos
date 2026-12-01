// Limpeza automatica de Service Workers e caches obsoletos do PWA.
//
// PROBLEMA HISTORICO:
// O workbox (/sw.js) usava `StaleWhileRevalidate` para .js/.css com cache de
// 7 dias. Como o next-pwa e desabilitado em dev, mas o /sw.js antigo continuava
// registrado no navegador dos usuarios, ele servia chunks JS CORROMPIDOS
// (acentos corruptos) mesmo depois do fonte ser corrigido.
//
// Este util:
//  1. Desregistra o SW antigo do workbox (scriptURL === "/sw.js")
//  2. Apaga os caches com nomes antigos (sem o sufixo -v2)
//  3. Mantem o SW dedicado de push (/push-sw.js)

const LEGACY_SW_SCRIPT = "/sw.js";

// Caches antigos (v1) que devem ser removidos
const LEGACY_CACHES = [
  "static-cache",
  "images-cache",
  "supabase-images-cache",
  "workbox-precache",
  "workbox-precache-v2",
  "workbox-runtime",
  "next-pwa-cache",
];

let executed = false;

/**
 * Executa a limpeza. Seguro para chamar em qualquer pagina.
 * Retorna um resumo do que foi removido (util para debug).
 */
export async function cleanupLegacyServiceWorker(): Promise<{
  unregistered: boolean;
  cachesDeleted: string[];
}> {
  const result = { unregistered: false, cachesDeleted: [] as string[] };

  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return result;
  }

  // 1) Desregistra o SW antigo do workbox
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const reg of registrations) {
      const scriptUrl = new URL(reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || "", window.location.href).pathname;
      const isLegacy = scriptUrl === LEGACY_SW_SCRIPT;
      const coversRoot = reg.scope === `${window.location.origin}/`;

      if (isLegacy || (coversRoot && scriptUrl && scriptUrl !== "/push-sw.js")) {
        await reg.unregister();
        result.unregistered = true;
      }
    }
  } catch {
    /* best-effort */
  }

  // 2) Apaga caches antigos
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      for (const key of keys) {
        if (LEGACY_CACHES.includes(key)) {
          await caches.delete(key);
          result.cachesDeleted.push(key);
        }
      }
    }
  } catch {
    /* best-effort */
  }

  if (result.unregistered || result.cachesDeleted.length) {
    console.info(
      "[PWA] Limpeza concluida:",
      result.unregistered ? "SW legado desregistrado" : "sem SW legado",
      result.cachesDeleted.length ? `caches removidos: ${result.cachesDeleted.join(", ")}` : ""
    );
  }

  return result;
}

/**
 * Versao com guarda (executa uma vez por sessao).
 */
export function cleanupLegacyServiceWorkerOnce() {
  if (executed) return;
  executed = true;
  void cleanupLegacyServiceWorker();
}
