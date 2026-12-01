import { expect, test } from "@playwright/test";
import {
  MAX_LOGO_BYTES,
  resolveWarrantyLogoUrl,
} from "../../src/lib/warranty-logo";

const SUPABASE = "https://tyzwzjhwoldzxcybhwda.supabase.co";
const OPTIONS = { supabaseUrl: SUPABASE };

test.describe("resolveWarrantyLogoUrl — SSRF", () => {
  test("aceita objeto do Storage do próprio projeto", () => {
    const url = `${SUPABASE}/storage/v1/object/public/logos/parceiro.png`;
    expect(resolveWarrantyLogoUrl(url, OPTIONS)).toBe(url);
  });

  test("bloqueia metadata de nuvem (169.254.169.254)", () => {
    expect(
      resolveWarrantyLogoUrl("http://169.254.169.254/latest/meta-data/", OPTIONS)
    ).toBeNull();
    expect(
      resolveWarrantyLogoUrl("https://169.254.169.254/latest/meta-data/", OPTIONS)
    ).toBeNull();
  });

  test("bloqueia localhost e IPs internos", () => {
    for (const url of [
      "http://localhost:3000/admin",
      "https://localhost/admin",
      "https://127.0.0.1/admin",
      "https://192.168.0.10/admin",
      "https://10.0.0.5/secreto",
    ]) {
      expect(resolveWarrantyLogoUrl(url, OPTIONS)).toBeNull();
    }
  });

  test("bloqueia esquemas que não são https", () => {
    for (const url of [
      "http://tyzwzjhwoldzxcybhwda.supabase.co/storage/v1/object/public/a.png",
      "file:///etc/passwd",
      "ftp://tyzwzjhwoldzxcybhwda.supabase.co/a.png",
      "gopher://169.254.169.254/",
    ]) {
      expect(resolveWarrantyLogoUrl(url, OPTIONS)).toBeNull();
    }
  });

  test("bloqueia host parecido (supabase.evil.com)", () => {
    expect(
      resolveWarrantyLogoUrl(
        "https://tyzwzjhwoldzxcybhwda.supabase.co.evil.com/storage/v1/object/public/a.png",
        OPTIONS
      )
    ).toBeNull();
  });

  test("bloqueia credenciais embutidas na URL", () => {
    expect(
      resolveWarrantyLogoUrl(
        "https://admin:senha@tyzwzjhwoldzxcybhwda.supabase.co/storage/v1/object/public/a.png",
        OPTIONS
      )
    ).toBeNull();
  });

  test("bloqueia caminho fora do Storage no próprio host", () => {
    expect(
      resolveWarrantyLogoUrl(`${SUPABASE}/rest/v1/profiles`, OPTIONS)
    ).toBeNull();
    expect(resolveWarrantyLogoUrl(`${SUPABASE}/auth/v1/admin`, OPTIONS)).toBeNull();
  });

  test("sem NEXT_PUBLIC_SUPABASE_URL configurada falha fechado", () => {
    expect(
      resolveWarrantyLogoUrl(`${SUPABASE}/storage/v1/object/public/a.png`, {
        supabaseUrl: undefined,
      })
    ).toBeNull();
  });

  test("entrada vazia, nula ou inválida", () => {
    expect(resolveWarrantyLogoUrl(null, OPTIONS)).toBeNull();
    expect(resolveWarrantyLogoUrl(undefined, OPTIONS)).toBeNull();
    expect(resolveWarrantyLogoUrl("", OPTIONS)).toBeNull();
    expect(resolveWarrantyLogoUrl("   ", OPTIONS)).toBeNull();
    expect(resolveWarrantyLogoUrl("não é url", OPTIONS)).toBeNull();
  });
});

test.describe("data URL de imagem", () => {
  test("aceita PNG embutido (não gera tráfego de rede)", () => {
    const data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
    expect(resolveWarrantyLogoUrl(data, OPTIONS)).toBe(data);
  });

  test("aceita JPEG embutido", () => {
    const data = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
    expect(resolveWarrantyLogoUrl(data, OPTIONS)).toBe(data);
  });

  test("rejeita data URL de outros tipos (SVG/script)", () => {
    expect(
      resolveWarrantyLogoUrl("data:image/svg+xml;base64,PHN2Zz4=", OPTIONS)
    ).toBeNull();
    expect(
      resolveWarrantyLogoUrl("data:text/html;base64,PHNjcmlwdD4=", OPTIONS)
    ).toBeNull();
  });
});

test.describe("limite de tamanho", () => {
  test("teto de 2 MB", () => {
    expect(MAX_LOGO_BYTES).toBe(2 * 1024 * 1024);
  });
});
