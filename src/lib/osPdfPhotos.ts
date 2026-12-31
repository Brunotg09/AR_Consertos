import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import type { PdfPhotoAsset } from "@/lib/osPdfLayout";

/**
 * Carregamento das fotos da OS (bucket privado `service-order-photos`) para
 * embutir no PDF. O pdf-lib só entende JPEG/PNG, então todo arquivo (inclusive
 * WebP, usado pelo upload comprimido) é normalizado para JPEG via sharp.
 *
 * Módulo SOMENTE servidor (usa service_role + sharp).
 */

export const SERVICE_ORDER_PHOTOS_BUCKET = "service-order-photos";

const MAX_PHOTOS_PER_GROUP = 12;
const PHOTO_MAX_DIMENSION = 1400;
const FETCH_TIMEOUT_MS = 8000;

/** Extrai o path do arquivo dentro do bucket a partir de URL pública/assinada. */
function extractServicePhotoPath(raw: string): string | null {
  if (!raw) return null;
  const match = raw.match(
    /\/storage\/v1\/object\/(?:public|sign|authenticated)\/service-order-photos\/([^?#]+)/
  );
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  // Path relativo já no formato do bucket (ex.: so/{orderId}/arquivo.webp)
  if (raw.startsWith("so/")) return raw;
  return null;
}

async function fetchPhotoBuffer(
  admin: SupabaseClient | null,
  rawUrl: string
): Promise<Buffer | null> {
  const raw = rawUrl.trim();
  if (!raw) return null;

  // Data URL (fotos antigas/legado)
  const dataUrlMatch = raw.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
  if (dataUrlMatch) {
    try {
      return Buffer.from(dataUrlMatch[1], "base64");
    } catch {
      return null;
    }
  }

  // Bucket privado via service_role (caminho preferencial)
  const path = extractServicePhotoPath(raw);
  if (path && admin) {
    try {
      const { data, error } = await admin.storage
        .from(SERVICE_ORDER_PHOTOS_BUCKET)
        .download(path);
      if (!error && data) {
        return Buffer.from(await data.arrayBuffer());
      }
    } catch (err) {
      console.warn("[osPdfPhotos] Falha no download do storage:", path, (err as Error)?.message);
    }
  }

  // Fallback: URL pública/externa acessível diretamente
  if (/^https?:\/\//i.test(raw)) {
    try {
      const res = await fetch(raw, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      console.warn("[osPdfPhotos] Falha ao baixar foto por URL:", (err as Error)?.message);
    }
  }

  return null;
}

async function preparePhoto(buffer: Buffer): Promise<PdfPhotoAsset | null> {
  try {
    const out = await sharp(buffer, { failOn: "none" })
      .rotate()
      .resize({
        width: PHOTO_MAX_DIMENSION,
        height: PHOTO_MAX_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });

    if (!out.info.width || !out.info.height) return null;

    return {
      bytes: new Uint8Array(out.data),
      width: out.info.width,
      height: out.info.height,
    };
  } catch (err) {
    console.warn("[osPdfPhotos] Falha ao converter imagem para PDF:", (err as Error)?.message);
    return null;
  }
}

async function preparePhotoGroup(
  admin: SupabaseClient | null,
  urls: (string | null | undefined)[] | null | undefined
): Promise<PdfPhotoAsset[]> {
  const list = (urls || [])
    .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
    .slice(0, MAX_PHOTOS_PER_GROUP);
  if (!list.length) return [];

  const results = await Promise.all(
    list.map(async (url) => {
      const buffer = await fetchPhotoBuffer(admin, url);
      if (!buffer) return null;
      return preparePhoto(buffer);
    })
  );

  return results.filter((p): p is PdfPhotoAsset => p !== null);
}

/**
 * Baixa e normaliza as fotos "antes" e "depois" de uma OS para o PDF.
 * Nunca lança: fotos que falharem são ignoradas (o PDF sai sem elas).
 */
export async function loadServiceOrderPdfPhotos(
  admin: SupabaseClient | null,
  beforePhotos: (string | null | undefined)[] | null | undefined,
  afterPhotos: (string | null | undefined)[] | null | undefined
): Promise<{ before: PdfPhotoAsset[]; after: PdfPhotoAsset[] }> {
  const [before, after] = await Promise.all([
    preparePhotoGroup(admin, beforePhotos),
    preparePhotoGroup(admin, afterPhotos),
  ]);
  return { before, after };
}
