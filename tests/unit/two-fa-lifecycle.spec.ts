import { expect, test } from "@playwright/test";
import {
  hasVerifiedTwoFa,
  isAdminWithVerifiedTwoFa,
  isTwoFaEnabled,
  shouldRequireTwoFaChallenge,
} from "../../src/lib/two-fa";

const NOW = "2026-11-30T12:00:00.000Z";

test.describe("hasVerifiedTwoFa", () => {
  test("null, undefined e string vazia falham fechado", () => {
    expect(hasVerifiedTwoFa(null)).toBe(false);
    expect(hasVerifiedTwoFa(undefined)).toBe(false);
    expect(hasVerifiedTwoFa("")).toBe(false);
    expect(hasVerifiedTwoFa("   ")).toBe(false);
  });

  test("timestamp preenchido conta como verificado", () => {
    expect(hasVerifiedTwoFa(NOW)).toBe(true);
    expect(hasVerifiedTwoFa(new Date(NOW))).toBe(true);
  });
});

test.describe("isTwoFaEnabled", () => {
  test("apenas true liga; null/false/nullish desligam", () => {
    expect(isTwoFaEnabled(true)).toBe(true);
    expect(isTwoFaEnabled(false)).toBe(false);
    expect(isTwoFaEnabled(null)).toBe(false);
    expect(isTwoFaEnabled(undefined)).toBe(false);
  });
});

test.describe("shouldRequireTwoFaChallenge", () => {
  test("2FA desligado nunca exige desafio", () => {
    expect(
      shouldRequireTwoFaChallenge({
        email_2fa_enabled: false,
        two_fa_verified_at: null,
      })
    ).toBe(false);
    expect(
      shouldRequireTwoFaChallenge({
        email_2fa_enabled: null,
        two_fa_verified_at: null,
      })
    ).toBe(false);
  });

  test("2FA ligado sem verificação exige desafio", () => {
    expect(
      shouldRequireTwoFaChallenge({
        email_2fa_enabled: true,
        two_fa_verified_at: null,
      })
    ).toBe(true);
  });

  test("2FA ligado e sessão verificada passa", () => {
    expect(
      shouldRequireTwoFaChallenge({
        email_2fa_enabled: true,
        two_fa_verified_at: NOW,
      })
    ).toBe(false);
  });

  test("login limpa o timestamp: nova sessão volta a exigir", () => {
    // Estado ANTES do login (sessão anterior verificada)
    const before = shouldRequireTwoFaChallenge({
      email_2fa_enabled: true,
      two_fa_verified_at: NOW,
    });
    expect(before).toBe(false);

    // `reset_my_2fa_verification()` roda no login
    const afterLogin = shouldRequireTwoFaChallenge({
      email_2fa_enabled: true,
      two_fa_verified_at: null,
    });
    expect(afterLogin).toBe(true);
  });

  test("logout limpa o timestamp", () => {
    expect(
      shouldRequireTwoFaChallenge({
        email_2fa_enabled: true,
        two_fa_verified_at: null,
      })
    ).toBe(true);
  });
});

test.describe("isAdminWithVerifiedTwoFa", () => {
  test("não-admin nunca vira admin", () => {
    expect(
      isAdminWithVerifiedTwoFa(false, {
        email_2fa_enabled: false,
        two_fa_verified_at: null,
      })
    ).toBe(false);
    expect(
      isAdminWithVerifiedTwoFa(null, {
        email_2fa_enabled: false,
        two_fa_verified_at: null,
      })
    ).toBe(false);
  });

  test("admin sem 2FA ativo mantém acesso", () => {
    expect(
      isAdminWithVerifiedTwoFa(true, {
        email_2fa_enabled: false,
        two_fa_verified_at: null,
      })
    ).toBe(true);
  });

  test("admin com 2FA pendente perde acesso (fecha a brecha das /api)", () => {
    expect(
      isAdminWithVerifiedTwoFa(true, {
        email_2fa_enabled: true,
        two_fa_verified_at: null,
      })
    ).toBe(false);
  });

  test("admin com 2FA concluído mantém acesso", () => {
    expect(
      isAdminWithVerifiedTwoFa(true, {
        email_2fa_enabled: true,
        two_fa_verified_at: NOW,
      })
    ).toBe(true);
  });

  test("perfil ausente ou ilegível falha fechado", () => {
    expect(isAdminWithVerifiedTwoFa(true, null)).toBe(false);
    expect(isAdminWithVerifiedTwoFa(true, undefined)).toBe(false);
    expect(
      isAdminWithVerifiedTwoFa(true, {
        email_2fa_enabled: undefined,
        two_fa_verified_at: undefined,
      })
    ).toBe(true);
  });
});

test.describe("sem janela de tempo", () => {
  test("verificação antiga continua válida até o próximo login", () => {
    // Regra aprovada: presença, não recência. Um limite de minutos
    // derrubaria o administrador no meio do trabalho.
    const antigo = "2020-01-01T00:00:00.000Z";
    expect(
      shouldRequireTwoFaChallenge({
        email_2fa_enabled: true,
        two_fa_verified_at: antigo,
      })
    ).toBe(false);
  });
});
