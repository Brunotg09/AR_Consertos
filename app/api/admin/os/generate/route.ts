import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import {
  fetchServiceOrderOSData,
  generateServiceOrderOS,
} from "@/lib/serviceOrderOS";

/**
 * POST /api/admin/os/generate
 * Body: { service_order_id: string, preview?: boolean }
 * Admin gera a OS (PDF) de um serviço de parceiro.
 * Requer is_admin().
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

    const { data: isAdmin, error: adminError } = await supabase.rpc("is_admin");
    if (adminError || isAdmin !== true) {
      return NextResponse.json(
        { error: "Acesso restrito a administradores" },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const serviceOrderId = body?.service_order_id;
    const preview = body?.preview === true;

    if (!serviceOrderId) {
      return NextResponse.json(
        { error: "service_order_id obrigatório" },
        { status: 400 }
      );
    }

    const so = await fetchServiceOrderOSData(serviceOrderId);
    if (!so) {
      return NextResponse.json({ error: "OS não encontrada" }, { status: 404 });
    }

    const { bytes } = await generateServiceOrderOS(so);

    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": preview
          ? `inline; filename="os-${serviceOrderId}.pdf"`
          : `attachment; filename="os-${serviceOrderId}.pdf"`,
      },
    });
  } catch (err) {
    console.error("[admin/os/generate] Erro ao gerar OS:", err);
    return NextResponse.json({ error: "Erro ao gerar OS" }, { status: 500 });
  }
}
