import { NextRequest } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { requireAdmin, ok, badRequest, serverError } from "@/lib/partner-api-helpers";

/**
 * PATCH /api/admin/partners/[id]/plan
 * Admin atribui plano ao parceiro (Cortesia, Premium, Básico).
 * Body: { plan_slug: "basico" | "premium" | "cortesia", expires_at?: string }
 * Chama RPC admin_set_partner_plan.
 *
 * A RPC roda com a sessão do admin (e não service_role): a função valida
 * public.is_admin() via auth.uid(), que não existe na chave de service_role.
 * requireAdmin() já garantiu que o chamador é admin antes da chamada.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const supabase = createServerSupabase();

    const body = await req.json().catch(() => null);
    const planSlug = body?.plan_slug?.toString().trim() ?? "";
    const expiresAt = body?.expires_at ? new Date(body.expires_at).toISOString() : null;

    if (!["basico", "premium", "cortesia"].includes(planSlug)) {
      return badRequest("Plano inválido. Use: basico, premium ou cortesia");
    }

    const { data, error } = await supabase.rpc("admin_set_partner_plan", {
      p_partner_id: params.id,
      p_plan_slug: planSlug,
      p_expires_at: expiresAt,
    });

    if (error) throw error;

    return ok({ subscription_id: data, message: `Plano ${planSlug} atribuído com sucesso` });
  } catch (err) {
    return serverError("Não foi possível atribuir o plano", err);
  }
}