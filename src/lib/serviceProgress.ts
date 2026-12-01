import { supabase } from "@/lib/supabase";
import { extractStoragePath } from "@/lib/imageUtils";

/** Bucket de fotos da OS (privado — exige URL assinada para exibir). */
export const SERVICE_PHOTOS_BUCKET = "service-order-photos";

export interface ServiceProgressPayload {
  serviceOrderId: string;
  beforePhotos?: string[] | null;
  afterPhotos?: string[] | null;
  signatureUrl?: string | null;
  technicalReport?: string | null;
}

/**
 * Grava o progresso do serviço na OS (fotos, assinatura, relatório técnico)
 * SEM mudar o status — é o autosave usado pelo parceiro e pelo admin.
 *
 * Semântica: `null` mantém o campo; array (mesmo vazio) substitui;
 * string vazia limpa o campo.
 */
export async function saveServiceProgress(
  payload: ServiceProgressPayload
): Promise<{ ok: boolean; error: string | null }> {
  const {
    serviceOrderId,
    beforePhotos,
    afterPhotos,
    signatureUrl,
    technicalReport,
  } = payload;

  const { error } = await supabase.rpc("save_service_progress", {
    p_service_order_id: serviceOrderId,
    p_before_photos: beforePhotos ?? null,
    p_after_photos: afterPhotos ?? null,
    p_signature_url: signatureUrl ?? null,
    p_technical_report: technicalReport ?? null,
  });

  return { ok: !error, error: error?.message ?? null };
}

/**
 * Apaga o arquivo de uma foto no Storage.
 * Chamar DEPOIS de remover a URL do banco (o inverso deixaria referência quebrada).
 */
export async function deleteServicePhotoFile(
  url: string
): Promise<{ ok: boolean; error: string | null }> {
  const path = extractStoragePath(url, SERVICE_PHOTOS_BUCKET);
  if (!path) {
    return {
      ok: false,
      error: "Não foi possível localizar o arquivo no storage",
    };
  }

  const { error } = await supabase.storage
    .from(SERVICE_PHOTOS_BUCKET)
    .remove([path]);

  return { ok: !error, error: error?.message ?? null };
}
