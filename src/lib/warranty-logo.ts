/**
 * Validação da URL do logo usado na garantia em PDF.
 *
 * O valor vem do template do parceiro (editável por ele) e era passado
 * direto a `fetch()` no servidor — SSRF clássico: apontar para
 * `http://169.254.169.254/...` ou um serviço interno fazia o servidor
 * buscar recursos da rede interna e embutir o conteúdo no PDF.
 *
 * Regra: só `https` no PRÓPRIO projeto Supabase, caminho de Storage, ou
 * data URL de imagem (que não gera tráfego de rede).
 */

const DATA_IMAGE_RE = /^data:image\/(png|jpe?g);base64,[a-z0-9+/=\s]+$/i;
const STORAGE_PREFIX = "/storage/v1/object/";

export interface WarrantyLogoOptions {
  /** `NEXT_PUBLIC_SUPABASE_URL` — origem permitida. */
  supabaseUrl: string | undefined;
}

/**
 * Devolve a URL segura para buscar, ou null se deve ser ignorada
 * (o PDF segue sem logo).
 */
export function resolveWarrantyLogoUrl(
  candidate: string | null | undefined,
  options: WarrantyLogoOptions
): string | null {
  if (!candidate) return null;
  const value = candidate.trim();
  if (!value) return null;

  // Data URL: não há requisição de rede, então não há SSRF.
  if (value.toLowerCase().startsWith("data:")) {
    return DATA_IMAGE_RE.test(value) ? value : null;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  // Somente HTTPS: bloqueia http://, file://, ftp://, gopher://...
  if (url.protocol !== "https:") return null;

  // Credenciais na URL são recusadas (ofuscação de destino).
  if (url.username || url.password) return null;

  if (!options.supabaseUrl) return null;

  let allowed: URL;
  try {
    allowed = new URL(options.supabaseUrl);
  } catch {
    return null;
  }

  // Host EXATO do projeto: impede supabase.evil.com e 127.0.0.1.
  if (url.host !== allowed.host) return null;

  // Apenas objetos do Storage.
  if (!url.pathname.startsWith(STORAGE_PREFIX)) return null;

  return url.toString();
}

/** Teto de download: evita PDF gigante/memória estourando. */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
