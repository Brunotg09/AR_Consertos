import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";

/**
 * PUT /api/admin/service-orders/[id]/cancel
 * Admin cancela/arquiva uma OS permanentemente.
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
      status: "cancelled",
      cancellation_reason: "Cancelado/Arquivado pelo admin",
      updated_at: new Date().toISOString(),
    }).eq("id", params.id);

    if (error) throw error;

    return NextResponse.json({ success: true, message: "OS cancelada/arquivada" });
  } catch (err) {
    console.error("Erro ao cancelar OS:", err);
    return NextResponse.json({ error: "Não foi possível cancelar a OS" }, { status: 500 });
  }
}