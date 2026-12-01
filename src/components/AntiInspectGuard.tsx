"use client";

import { useEffect } from "react";

/**
 * AntiInspectGuard
 *
 * Protege a aplicação em produção contra cópia não autorizada,
 * extração de imagens, atalhos de desenvolvedor e engenharia reversa básica.
 *
 * Em ambiente de desenvolvimento (localhost), fica inativo para permitir
 * testes e depuração normal pelo desenvolvedor.
 */
export function AntiInspectGuard() {
  useEffect(() => {
    // Só ativa em produção para não atrapalhar o desenvolvimento local
    if (process.env.NODE_ENV !== "production") return;

    // 1. Mensagem de aviso de direitos autorais no console
    try {
      console.clear();
      console.log(
        "%c🛡️ AR CONSERTOS — SISTEMA PROTEGIDO",
        "color: #E30613; font-size: 20px; font-weight: bold; font-family: sans-serif;"
      );
      console.log(
        "%cEste software, layout, código e regras de negócio são de propriedade exclusiva da AR Consertos e protegidos pelas Leis Federais nº 9.609/1998 (Proteção de Software) e nº 9.610/1998 (Direitos Autorais).\n\nÉ expressamente proibida qualquer tentativa de cópia, scraping, engenharia reversa ou descompilação.",
        "font-size: 13px; color: #888; font-family: sans-serif;"
      );
    } catch {}

    // 2. Bloqueio de clique com botão direito (contextmenu)
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      // Permite botão direito apenas em inputs e textareas para copiar/colar texto
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      return false;
    };

    // 3. Bloqueio de atalhos de teclado (DevTools, ver código-fonte, salvar)
    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      const ctrlOrCmd = e.ctrlKey || e.metaKey;

      // F12
      if (e.key === "F12" || e.keyCode === 123) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      // Ctrl+Shift+I / Cmd+Option+I (Inspecionar)
      // Ctrl+Shift+J / Cmd+Option+J (Console)
      // Ctrl+Shift+C / Cmd+Option+C (Inspecionar Elemento)
      if (ctrlOrCmd && e.shiftKey && (key === "I" || key === "J" || key === "C")) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      // Ctrl+U / Cmd+U (Ver Código-Fonte)
      if (ctrlOrCmd && key === "U") {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      // Ctrl+S / Cmd+S (Salvar Página Completa)
      if (ctrlOrCmd && key === "S") {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    };

    // 4. Bloqueio de arrastar imagens (impede salvar arrastando para o desktop)
    const handleDragStart = (e: DragEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "IMG" || target.tagName === "PICTURE" || target.tagName === "SVG")) {
        e.preventDefault();
        return false;
      }
    };

    // 5. Debugger Trap (congela a execução caso o DevTools seja aberto forçadamente)
    const trap = () => {
      const start = performance.now();
      // O comando debugger só pausa a execução se o DevTools estiver aberto
      // eslint-disable-next-line no-debugger
      debugger;
      const duration = performance.now() - start;
      if (duration > 100) {
        // DevTools aberto — limpa logs para não vazar nada
        console.clear();
      }
    };

    const intervalId = setInterval(trap, 2500);

    window.addEventListener("contextmenu", handleContextMenu, { capture: true });
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("dragstart", handleDragStart, { capture: true });

    return () => {
      clearInterval(intervalId);
      window.removeEventListener("contextmenu", handleContextMenu, { capture: true });
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("dragstart", handleDragStart, { capture: true });
    };
  }, []);

  return null;
}
