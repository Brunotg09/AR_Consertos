"use client";

export const dynamic = "force-dynamic";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Redireciona o antigo /private/parceiros/chat para o chat unificado em /private/chat.
 * O chat de clientes e parceiros agora está em uma única tela com filtro por tipo.
 */
export default function AdminPartnerChatRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/private/chat");
  }, [router]);

  return null;
}



