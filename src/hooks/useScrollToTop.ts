"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const HASH_RETRY_FRAMES = 120;

function getHashId(): string | null {
  const hash = window.location.hash;

  if (!hash || hash.length <= 1) {
    return null;
  }

  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
}

function findHashTarget(): HTMLElement | null {
  const targetId = getHashId();

  if (!targetId) {
    return null;
  }

  return (
    document.getElementById(targetId) ??
    document.getElementsByName(targetId).item(0) ??
    null
  );
}

/**
 * Reinicia a página no topo a cada mudança de rota.
 *
 * Não guarda nem restaura posições anteriores. O modo manual impede que o
 * navegador reaplique uma posição salva durante reloads ou no histórico.
 */
export function useScrollToTop() {
  const pathname = usePathname();

  useEffect(() => {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let frameCount = 0;
    let frameId: number | null = null;

    const scrollToTarget = () => {
      frameId = null;

      if (disposed) {
        return;
      }

      frameCount += 1;

      const target = findHashTarget();

      if (target) {
        target.scrollIntoView({ block: "start" });
        return;
      }

      window.scrollTo(0, 0);

      const hasHash = Boolean(getHashId());
      const shouldRetry =
        (hasHash && frameCount < HASH_RETRY_FRAMES) || frameCount < 2;

      if (shouldRetry) {
        frameId = window.requestAnimationFrame(scrollToTarget);
      }
    };

    const restartScroll = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }

      frameCount = 0;
      scrollToTarget();
    };

    scrollToTarget();

    window.addEventListener("hashchange", restartScroll);
    window.addEventListener("popstate", restartScroll);

    return () => {
      disposed = true;

      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }

      window.removeEventListener("hashchange", restartScroll);
      window.removeEventListener("popstate", restartScroll);
    };
  }, [pathname]);
}
