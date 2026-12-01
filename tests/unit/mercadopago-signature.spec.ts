import { expect, test } from "@playwright/test";
import {
  buildMercadoPagoManifest,
  parseSignatureHeader,
  verifyMercadoPagoSignature,
} from "../../src/lib/mercadopago-webhook-signature";

const SECRET = "test_webhook_secret_123";

// Vetores fixos: HMAC-SHA256 calculado independentemente (node crypto) para
// impedir que o teste apenas replique o erro da implementação.
const VECTOR_NUMERIC = {
  manifest: "id:123456789;request-id:req-abc-001;ts:1764500000;",
  digest: "667202b1a3a5bb634943c6c147e9ebf558941bb719a2015dea9e33fa1d1189f0",
};

const VECTOR_ALPHANUMERIC = {
  manifest: "id:abc123def;request-id:req-xyz;ts:1764500999;",
  digest: "6aaa23d6178e51dda8c36dddce7ead64bd7ba6ebbd98323281487e48694cf6e3",
};

test.describe("parseSignatureHeader", () => {
  test("extrai ts e v1 do formato documentado", () => {
    expect(
      parseSignatureHeader("ts=1764500000,v1=" + VECTOR_NUMERIC.digest)
    ).toEqual({ ts: "1764500000", v1: VECTOR_NUMERIC.digest });
  });

  test("aceita espaços e ordem invertida", () => {
    const parsed = parseSignatureHeader(
      "v1=" + VECTOR_NUMERIC.digest + ", ts=1764500000"
    );
    expect(parsed).toEqual({
      ts: "1764500000",
      v1: VECTOR_NUMERIC.digest,
    });
  });

  test("rejeita header ausente, vazio ou sem campos", () => {
    expect(parseSignatureHeader(null)).toBeNull();
    expect(parseSignatureHeader("")).toBeNull();
    expect(parseSignatureHeader("qualquer-coisa")).toBeNull();
    expect(parseSignatureHeader("ts=123")).toBeNull();
    expect(parseSignatureHeader("v1=abc")).toBeNull();
  });

  test("rejeita ts não numérico e v1 fora do formato hex", () => {
    expect(parseSignatureHeader("ts=abc,v1=" + VECTOR_NUMERIC.digest)).toBeNull();
    expect(parseSignatureHeader("ts=1764500000,v1=zzz")).toBeNull();
  });
});

test.describe("buildMercadoPagoManifest", () => {
  test("monta o manifest no formato id:...;request-id:...;ts:...;", () => {
    expect(
      buildMercadoPagoManifest({
        dataId: "123456789",
        requestId: "req-abc-001",
        ts: "1764500000",
      })
    ).toBe(VECTOR_NUMERIC.manifest);
  });

  test("converte id alfanumérico para minúsculo", () => {
    expect(
      buildMercadoPagoManifest({
        dataId: "ABC123DEF",
        requestId: "req-xyz",
        ts: "1764500999",
      })
    ).toBe(VECTOR_ALPHANUMERIC.manifest);
  });
});

test.describe("verifyMercadoPagoSignature", () => {
  const validHeader = (digest: string, ts: string) => `ts=${ts},v1=${digest}`;

  test("aceita assinatura válida para id numérico", () => {
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(VECTOR_NUMERIC.digest, "1764500000"),
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(true);
  });

  test("aceita assinatura válida para id alfanumérico", () => {
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(VECTOR_ALPHANUMERIC.digest, "1764500999"),
        requestId: "req-xyz",
        dataId: "ABC123DEF",
      })
    ).toBe(true);
  });

  test("rejeita assinatura adulterada", () => {
    const wrong = VECTOR_NUMERIC.digest.replace(/.$/, (c) =>
      c === "0" ? "1" : "0"
    );
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(wrong, "1764500000"),
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(false);
  });

  test("rejeita requestId ou dataId diferentes dos usados na assinatura", () => {
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(VECTOR_NUMERIC.digest, "1764500000"),
        requestId: "req-outro",
        dataId: "123456789",
      })
    ).toBe(false);
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(VECTOR_NUMERIC.digest, "1764500000"),
        requestId: "req-abc-001",
        dataId: "999999999",
      })
    ).toBe(false);
  });

  test("rejeita header ausente ou malformado", () => {
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: null,
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(false);
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: VECTOR_NUMERIC.digest,
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(false);
  });

  test("falha fechado sem segredo configurado", () => {
    expect(
      verifyMercadoPagoSignature({
        secret: undefined,
        signatureHeader: validHeader(VECTOR_NUMERIC.digest, "1764500000"),
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(false);
    expect(
      verifyMercadoPagoSignature({
        secret: "",
        signatureHeader: validHeader(VECTOR_NUMERIC.digest, "1764500000"),
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(false);
  });

  test("não lança erro com digests de tamanhos diferentes", () => {
    const short = "abc123";
    expect(() =>
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(short, "1764500000"),
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).not.toThrow();
    expect(
      verifyMercadoPagoSignature({
        secret: SECRET,
        signatureHeader: validHeader(short, "1764500000"),
        requestId: "req-abc-001",
        dataId: "123456789",
      })
    ).toBe(false);
  });
});
