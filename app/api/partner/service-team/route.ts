import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { resolveServiceTeamAccess } from "@/lib/service-team-authz";
import { z } from "zod";

const ServiceTeamPostSchema = z.object({
  ficha_id: z.string().uuid().optional(),
  service_order_id: z.string().uuid().optional(),
  members: z.array(
    z.object({
      partner_id: z.string().uuid(),
      role: z.enum(["owner", "member"]),
      value: z.number().nonnegative(),
    })
  ).min(1),
}).refine((data) => (data.ficha_id != null) !== (data.service_order_id != null), {
  message: "Informe exatamente um: ficha_id ou service_order_id",
  path: ["ficha_id"],
});

/** Membro devolvido ao cliente. `mp_account_id` NUNCA sai do servidor. */
interface TeamMemberResponse {
  id: string;
  partner_id: string;
  role: string;
  value: number;
  partner: { full_name: string; mp_connected: boolean };
}

interface FichaAnchorRow {
  id: string;
  partner_id: string;
  service_order_id: string | null;
  partner_value: number | null;
  commission_percentage: number | null;
}

interface ServiceOrderAnchorRow {
  id: string;
  partner_id: string | null;
  accepted_by: string | null;
  total: number | null;
  commission_percentage: number | null;
}

function badRequest(message: string, details?: unknown) {
  return NextResponse.json({ error: message, details }, { status: 400 });
}

function forbidden(message: string) {
  return NextResponse.json({ error: message }, { status: 403 });
}

function notFound(message: string) {
  return NextResponse.json({ error: message }, { status: 404 });
}

function serverError(message: string, err?: unknown) {
  console.error("[service-team]", message, err);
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
  const { data, error } = await supabase.rpc("is_admin");
  if (error) return false;
  return data === true;
}

/** Identidade comum às duas rotas: falha fechada. */
async function requireCaller(): Promise<
  { ok: true; isAdmin: boolean; partnerId: string | null } |
  { ok: false; response: NextResponse }
> {
  const supabase = createServerSupabase();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return { ok: false, response: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) };
  }
  const isAdmin = await requireAdmin();
  const partnerId = await getPartnerId();
  if (!isAdmin && !partnerId) {
    return { ok: false, response: forbidden("Apenas parceiros ou administradores podem acessar a equipe") };
  }
  return { ok: true, isAdmin, partnerId };
}

/**
 * GET /api/partner/service-team?service_order_id=...&ficha_id=...
 * Retorna a equipe (dono + membros) com valores e limites do plano.
 *
 * Autorização (dono, membro ou admin) é verificada ANTES de qualquer
 * leitura de valores. Antes, qualquer parceiro ativo que conhecesse o
 * UUID de uma OS/ficha de outro tenant lia equipe, valores, líquido e
 * `mp_account_id` — IDOR cross-tenant.
 */
export async function GET(req: NextRequest) {
  try {
    const caller = await requireCaller();
    if (!caller.ok) return caller.response;
    const { isAdmin, partnerId } = caller;

    const admin = createAdminSupabase();
    if (!admin) return serverError("Serviço indisponível");

    const { searchParams } = new URL(req.url);
    const service_order_id = searchParams.get("service_order_id");
    const ficha_id = searchParams.get("ficha_id");

    if (!service_order_id && !ficha_id) {
      return badRequest("Informe service_order_id ou ficha_id");
    }

    // ---------------------------------------------------------
    // Resolve a âncora e o dono em UMA leitura por caminho.
    // ---------------------------------------------------------
    let anchorFichaId: string | null = ficha_id ?? null;
    let anchorSOId: string | null = service_order_id ?? null;
    let ownerPartnerId: string | null = null;
    let fichaRow: FichaAnchorRow | null = null;
    let soRow: ServiceOrderAnchorRow | null = null;

    if (ficha_id) {
      const { data: ficha, error: fichaError } = await admin
        .from("partner_fichas")
        .select("id, partner_id, service_order_id, partner_value, commission_percentage")
        .eq("id", ficha_id)
        .maybeSingle();
      if (fichaError) throw fichaError;
      if (!ficha) return notFound("Ficha não encontrada");
      fichaRow = ficha as FichaAnchorRow;
      anchorSOId = ficha.service_order_id;
      ownerPartnerId = ficha.partner_id;
    } else if (service_order_id) {
      const { data: so, error: soError } = await admin
        .from("service_orders")
        .select("id, partner_id, accepted_by, total, commission_percentage")
        .eq("id", service_order_id)
        .maybeSingle();
      if (soError) throw soError;
      soRow = so as ServiceOrderAnchorRow | null;
      ownerPartnerId = so?.accepted_by ?? so?.partner_id ?? null;
    }

    // ---------------------------------------------------------
    // Autorização: admin, dono da âncora ou membro da equipe.
    // ---------------------------------------------------------
    let teamPartnerIds: string[] = [];
    {
      let q = admin
        .from("service_team_members")
        .select("partner_id");
      if (ficha_id) q = q.eq("ficha_id", ficha_id);
      else if (service_order_id) q = q.eq("service_order_id", service_order_id);
      const { data: rows, error: teamIdsError } = await q;
      if (teamIdsError) throw teamIdsError;
      teamPartnerIds = (rows ?? []).map((r) => r.partner_id as string);
    }

    const access = resolveServiceTeamAccess(
      { isAdmin, partnerId },
      { ownerPartnerId, teamPartnerIds }
    );
    if (!access.canRead) {
      return forbidden("Você não tem acesso à equipe deste serviço");
    }

    // ---------------------------------------------------------
    // Equipe salva (com nome; sem expor mp_account_id)
    // ---------------------------------------------------------
    let query = admin
      .from("service_team_members")
      .select("id, partner_id, role, value, created_at, partners(full_name, mp_account_id)");
    if (ficha_id) query = query.eq("ficha_id", ficha_id);
    else if (service_order_id) query = query.eq("service_order_id", service_order_id);

    const { data: team, error: teamError } = await query;
    if (teamError) throw teamError;

    type TeamRow = {
      id: string;
      partner_id: string;
      role: string;
      value: number;
      created_at: string;
      partners?: Array<{ full_name: string; mp_account_id: string | null }> | null;
    };

    const members: TeamRow[] = (team ?? []) as TeamRow[];

    // Sem equipe salva: monta a partir da âncora (já lida acima)
    const defaultMembers: TeamRow[] = [];
    if (members.length === 0) {
      if (soRow) {
        const ownerId = soRow.accepted_by ?? soRow.partner_id;
        if (ownerId) {
          const { data: owner } = await admin
            .from("partners")
            .select("id, full_name, mp_account_id")
            .eq("id", ownerId)
            .maybeSingle();
          if (owner) {
            defaultMembers.push({
              id: crypto.randomUUID(),
              partner_id: owner.id,
              role: "owner",
              value: 0,
              created_at: new Date().toISOString(),
              partners: [{ full_name: owner.full_name, mp_account_id: owner.mp_account_id }],
            });
          }
        }
      } else if (fichaRow) {
        const { data: owner } = await admin
          .from("partners")
          .select("id, full_name, mp_account_id")
          .eq("id", fichaRow.partner_id)
          .maybeSingle();
        if (owner) {
          defaultMembers.push({
            id: crypto.randomUUID(),
            partner_id: owner.id,
            role: "owner",
            value: 0,
            created_at: new Date().toISOString(),
            partners: [{ full_name: owner.full_name, mp_account_id: owner.mp_account_id }],
          });
        }
      }
    }

    const allMembers: TeamRow[] = members.length > 0 ? members : defaultMembers;

    // ---------------------------------------------------------
    // Limite do plano do dono
    // ---------------------------------------------------------
    let maxAfiliadosPerFicha = 1;
    if (ownerPartnerId) {
      const { data: planData } = await admin
        .from("partner_subscriptions")
        .select("plan:partner_plans!inner(max_afiliados_per_ficha)")
        .eq("partner_id", ownerPartnerId)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (planData) {
        const planArr = Array.isArray(planData.plan) ? planData.plan : [];
        maxAfiliadosPerFicha = planArr[0]?.max_afiliados_per_ficha ?? 1;
      }
    }

    // ---------------------------------------------------------
    // Líquido da âncora (RPC com guarda; chamada via service_role do
    // servidor, que já passou pela autorização acima)
    // ---------------------------------------------------------
    let netTotal = 0;
    if (anchorSOId) {
      const { data: rpc, error: rpcError } = await admin.rpc("get_service_net_total", { p_so_id: anchorSOId });
      if (rpcError) throw rpcError;
      netTotal = Number(rpc) || 0;
    } else if (fichaRow) {
      const total = Number(fichaRow.partner_value) || 0;
      const comm = Number(fichaRow.commission_percentage) || 0;
      netTotal = Math.round(total * (1 - comm / 100) * 100) / 100;
    }

    // Soma dos valores dos membros (exclui dono)
    const membersTotal = allMembers
      .filter((m) => m.role === "member")
      .reduce((sum, m) => sum + Number(m.value || 0), 0);

    const ownerMember = allMembers.find((m) => m.role === "owner");
    const ownerValue = ownerMember
      ? Number(ownerMember.value || 0)
      : Math.max(0, netTotal - membersTotal);

    const responseMembers: TeamMemberResponse[] = allMembers.map((m) => {
      const p = Array.isArray(m.partners) ? m.partners[0] : null;
      return {
        id: m.id,
        partner_id: m.partner_id,
        role: m.role,
        value: Number(m.value || 0),
        // Derivado aqui: o identificador da conta MP fica no servidor.
        partner: {
          full_name: p?.full_name ?? "Parceiro",
          mp_connected: Boolean(p?.mp_account_id),
        },
      };
    });

    return NextResponse.json({
      members: responseMembers,
      net_total: netTotal,
      owner_value: ownerValue,
      members_total: Math.round(membersTotal * 100) / 100,
      max_members: maxAfiliadosPerFicha,
      can_edit: access.canEdit,
      anchor: {
        ficha_id: anchorFichaId,
        service_order_id: anchorSOId,
      },
    });
  } catch (err) {
    return serverError("Erro ao buscar equipe", err);
  }
}

/**
 * POST /api/partner/service-team
 * Salva a equipe e valores (dono + membros).
 * Body: { ficha_id?, service_order_id?, members: [{partner_id, role, value}] }
 */
export async function POST(req: NextRequest) {
  try {
    const caller = await requireCaller();
    if (!caller.ok) return caller.response;
    const { isAdmin, partnerId } = caller;

    const admin = createAdminSupabase();
    if (!admin) return serverError("Serviço indisponível");

    const body = await req.json().catch(() => null);
    const parsed = ServiceTeamPostSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", parsed.error.flatten());
    }

    const { ficha_id, service_order_id, members } = parsed.data;

    // Autorização: precisa ser dono ou admin
    if (!isAdmin) {
      let ownerId: string | null = null;
      if (service_order_id) {
        const { data: so } = await admin
          .from("service_orders")
          .select("partner_id, accepted_by")
          .eq("id", service_order_id)
          .maybeSingle();
        ownerId = so?.accepted_by ?? so?.partner_id ?? null;
      } else if (ficha_id) {
        const { data: ficha } = await admin
          .from("partner_fichas")
          .select("partner_id")
          .eq("id", ficha_id)
          .maybeSingle();
        ownerId = ficha?.partner_id ?? null;
      }
      if (!partnerId || ownerId !== partnerId) {
        return forbidden("Apenas o dono ou admin pode editar a equipe");
      }
    }

    // Chama a RPC com o CLIENTE DA SESSÃO, não o service_role:
    // a função é SECURITY DEFINER e valida o dono via auth.uid().
    // Sob service_role, auth.uid() é nulo e a validação falhava.
    const session = createServerSupabase();
    const { data: rpcResult, error: rpcError } = await session.rpc("save_service_team", {
      p_members: members,
      p_ficha_id: ficha_id,
      p_service_order_id: service_order_id,
    });

    if (rpcError) {
      return badRequest(rpcError.message || "Erro ao salvar equipe");
    }

    return NextResponse.json(rpcResult);
  } catch (err) {
    return serverError("Erro ao salvar equipe", err);
  }
}
