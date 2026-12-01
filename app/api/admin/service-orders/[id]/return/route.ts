import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";

/**
 * PUT /api/admin/service-orders/[id]/return
 * Admin devolve uma OS para o pool de ofertas (status=offered, limpa parceiro/aceite).
 * Requer is_admin().
 */
export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const supabase = createServerSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

    const { data: isAdmin, error: adminError } = await supabase.rpc("is_admin");
    if (adminError || isAdmin !== true) {
      return NextResponse.json({ error: "Acesso restrito a administradores" }, { status: 403 });
    }

    const admin = createAdminSupabase();
    if (!admin) return NextResponse.json({ error: "Serviço indisponível" }, { status: 500 });

    const { error } = await admin.from("service_orders").update({
      status: "offered",
      accepted_by: null,
      partner_id: null,
      offered_to: null,
      offered_at: null,
      offer_expires_at: null,
      updated_at: new Date().toISOString(),
    }).eq("id", params.id);

    if (error) throw error;

    return NextResponse.json({ success: true, message: "OS devolvida ao pool de ofertas" });
  } catch (err) {
    console.error("Erro ao devolver OS:", err);
    return NextResponse.json({ error: "Não foi possível devolver a OS" }, { status: 500 });
  }
}