import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  fetchServiceOrderOSData,
  generateServiceOrderOS,
  getServiceOrderOwnerId,
} from "@/lib/serviceOrderOS";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function notFound(message: string) {
  return NextResponse.json({ error: message }, { status: 404 });
}

function serverError(message: string, err?: unknown) {
  console.error("[partner/os/generate]", message, err);
  return NextResponse.json({ error: message }, { status: 500 });
}

async function getPartnerId(): Promise<string | null> {
  const supabase = createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return null;
  const admin = createAdminSupabase();
  if (!admin) return null;
  const { data: partner } = await admin
    .from("partners")
    .select("id")
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  return partner?.id ?? null;
}

async function requireAdmin(): Promise<boolean> {
  const supabase = createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase.rpc("is_admin");
  return data === true;
}

/**
 * POST /api/partner/os/generate
 * Body: { service_order_id, preview?: boolean }
 * Gera PDF da OS do parceiro conforme os_type.
 */
export async function POST(req: NextRequest) {
  try {
    const partnerId = await getPartnerId();
    const admin = createAdminSupabase();
    if (!admin) return serverError("Serviço indisponível");
    if (!partnerId) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const serviceOrderId = body?.service_order_id;
    const preview = body?.preview === true;

    if (!serviceOrderId) return badRequest("service_order_id obrigatório");

    // Busca OS (sem embed de partners — 2 FKs para partners causam PGRST201)
    const so = await fetchServiceOrderOSData(serviceOrderId);
    if (!so) return notFound("OS não encontrada");

    // Autorização: dono, membro da equipe, ou admin
    const isAdmin = await requireAdmin();
    const ownerId = getServiceOrderOwnerId(so);
    const isOwner = ownerId === partnerId;

    // Verifica se é membro da equipe
    let isMember = false;
    if (!isOwner) {
      const { data: teamMember } = await admin
        .from("service_team_members")
        .select("id")
        .eq("service_order_id", serviceOrderId)
        .eq("partner_id", partnerId)
        .maybeSingle();
      isMember = !!teamMember;
    }

    if (!isAdmin && !isOwner && !isMember) {
      return NextResponse.json({ error: "Sem permissão para gerar esta OS" }, { status: 403 });
    }

    const { bytes } = await generateServiceOrderOS(so);

    if (preview) {
      return new NextResponse(bytes, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="os-${serviceOrderId}.pdf"`,
        },
      });
    }

    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="os-${serviceOrderId}.pdf"`,
      },
    });
  } catch (err) {
    return serverError("Erro ao gerar OS", err);
  }
}
