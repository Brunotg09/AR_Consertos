"use client";

import PartnerChat from "@/components/partner/PartnerChat";

/**
 * Página do chat do parceiro.
 *
 * O shell (sidebar, topbar, breadcrumb) é fornecido por
 * app/parceiro/layout.tsx — aqui renderizamos apenas o conteúdo.
 * Guardrail G6: nunca duplicar o layout dentro de páginas.
 */
export default function ParceiroChatPage() {
  return <PartnerChat />;
}
