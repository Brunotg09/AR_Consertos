"use client";

import { useEffect } from "react";
import { cleanupLegacyServiceWorkerOnce } from "@/utils/pwaCleanup";

/**
 * Executa a limpeza do Service Worker legado (workbox /sw.js) e dos caches
 * antigos. Montado no layout raiz -> roda em TODAS as paginas.
 *
 * Sem isso, o navegador continuaria servindo chunks JS antigos/corrompidos
 * pelo cache do workbox (7 dias), mesmo com o fonte ja corrigido.
 */
export function PwaCleanup() {
  useEffect(() => {
    cleanupLegacyServiceWorkerOnce();
  }, []);

  return null;
}
