/**
 * Regras do desafio em duas etapas (2FA).
 *
 * Funções puras, sem I/O, para que a regra aplicada em `middleware.ts`,
 * nas rotas `/api` e na RPC `public.is_admin()` possa ser verificada em
 * teste unitário sem banco nem servidor.
 *
 * Espelha exatamente as duas fontes de verdade:
 *   - middleware:  `email_2fa_enabled === true && !two_fa_verified_at`
 *   - SQL:         `email_2fa_enabled IS TRUE AND two_fa_verified_at IS NULL`
 *
 * Sem janela de tempo de propósito: o login limpa `two_fa_verified_at`,
 * então "tem timestamp" equivale a "esta sessão passou pelo desafio".
 * Um limite de minutos derrubaria o administrador no meio do trabalho.
 */

export interface TwoFaProfile {
  email_2fa_enabled?: boolean | null;
  two_fa_verified_at?: string | Date | null;
}

/**
 * `two_fa_verified_at` preenchido?
 *
 * Falha fechada: null, undefined e string vazia contam como "não
 * verificado" (mesma semântica do `IS NULL` do SQL).
 */
export function hasVerifiedTwoFa(
  verifiedAt: string | Date | null | undefined
): boolean {
  if (verifiedAt === null || verifiedAt === undefined) return false;
  if (typeof verifiedAt === "string" && verifiedAt.trim() === "") return false;
  return true;
}

/** 2FA ligado? (`IS TRUE` — null conta como desligado.) */
export function isTwoFaEnabled(
  enabled: boolean | null | undefined
): boolean {
  return enabled === true;
}

/**
 * O usuário precisa resolver o desafio antes de seguir?
 *
 * true  -> redirecionar para /auth/verificar-email
 * false -> deixar passar
 */
export function shouldRequireTwoFaChallenge(profile: TwoFaProfile): boolean {
  if (!isTwoFaEnabled(profile.email_2fa_enabled)) return false;
  return !hasVerifiedTwoFa(profile.two_fa_verified_at);
}

/**
 * Um chamador pode executar ação de administrador?
 *
 * Falha fechada: perfil ausente, 2FA ligado sem verificação ou erro de
 * leitura -> false. É a regra que `public.is_admin()` aplica no banco.
 */
export function isAdminWithVerifiedTwoFa(
  isAdminRole: boolean | null | undefined,
  profile: TwoFaProfile | null | undefined
): boolean {
  if (isAdminRole !== true) return false;
  if (!profile) return false;
  return !shouldRequireTwoFaChallenge(profile);
}
