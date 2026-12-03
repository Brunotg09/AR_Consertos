import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { requireVerified2FA } from "@/lib/partner-api-helpers";

/**
 * Guarda owner-only das APIs da central do proprietário.
 *
 * Falha fechado: qualquer erro de sessão, de 2FA ou de RPC nega o acesso.
 * A autorização real é a RPC `is_owner()` no banco; o e-mail nunca é usado
 * aqui como critério de acesso.
 */

export interface OwnerAccessDeps {
  getUser: () => Promise<{ data: { user: { id: string } | null }; error: unknown }>;
  verifyTwoFa: () => Promise<{ ok: boolean }>;
  isOwner: () => Promise<{ data: boolean | null; error: unknown }>;
}

export type OwnerAccessResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "unauthenticated" | "two_fa_pending" | "forbidden" };

export async function evaluateOwnerAccess(deps: OwnerAccessDeps): Promise<OwnerAccessResult> {
  const { data, error } = await deps.getUser();
  if (error || !data.user) {
    return { ok: false, reason: "unauthenticated" };
  }

  const twoFa = await deps.verifyTwoFa();
  if (!twoFa.ok) {
    return { ok: false, reason: "two_fa_pending" };
  }

  const owner = await deps.isOwner();
  if (owner.error || owner.data !== true) {
    return { ok: false, reason: "forbidden" };
  }

  return { ok: true, userId: data.user.id };
}

export async function requireOwner(): Promise<
  { ok: true; userId: string } | { ok: false; error: NextResponse }
> {
  const supabase = createServerSupabase();

  const result = await evaluateOwnerAccess({
    getUser: async () => {
      const { data, error } = await supabase.auth.getUser();
      return { data: { user: data.user ? { id: data.user.id } : null }, error };
    },
    verifyTwoFa: async () => {
      const res = await requireVerified2FA();
      return { ok: res.ok };
    },
    isOwner: async () => {
      const { data, error } = await supabase.rpc("is_owner");
      return { data: typeof data === "boolean" ? data : null, error };
    },
  });

  if (result.ok) return result;

  if (result.reason === "unauthenticated") {
    return {
      ok: false,
      error: NextResponse.json({ error: "Não autenticado" }, { status: 401 }),
    };
  }

  return {
    ok: false,
    error: NextResponse.json({ error: "Acesso restrito ao proprietário" }, { status: 403 }),
  };
}
