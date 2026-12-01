import { supabase, withTimeout } from "@/lib/supabase";

/**
 * Diretório de parceiros ativos.
 *
 * Corresponde à view `public.active_partners_directory`, que expõe apenas
 * colunas explicitamente seguras. A tabela `partners` em si não é legível
 * por clientes: contém CPF, endereço, e-mail, telefone e `mp_account_id`.
 *
 * `mp_connected` é um booleano derivado no banco — o valor real do
 * `mp_account_id` nunca sai do servidor.
 */
export interface ActivePartnerDirectoryEntry {
  id: string;
  full_name: string;
  categories: string[] | null;
  mp_connected: boolean;
}

const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Lista os parceiros ativos para seleção (ex.: montagem de equipe).
 * Falha de rede/timeout devolve lista vazia: o chamador já trata
 * `fetchingPartners` e a mensagem de "nenhum parceiro".
 */
export async function fetchActivePartnersDirectory(
  limit = 200,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<ActivePartnerDirectoryEntry[]> {
  const res = await withTimeout(
    () =>
      supabase
        .from("active_partners_directory")
        .select("id, full_name, categories, mp_connected")
        .order("full_name", { ascending: true })
        .limit(limit),
    timeoutMs,
    { data: [], error: null }
  );

  const rows = (res as { data?: ActivePartnerDirectoryEntry[] | null })?.data;
  return Array.isArray(rows) ? rows : [];
}
