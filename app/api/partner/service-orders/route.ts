import { NextRequest } from "next/server";
import { z } from "zod";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  created,
  badRequest,
  serverError,
  FichaCreateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";
import { sanitizeServiceForm } from "@/lib/security";

const CreateServiceSchema = FichaCreateSchema.extend({
  total: z.number().min(0).optional(),
  commission_percentage: z.number().min(0).max(100).optional(),
});

function addressToText(addr: unknown): string {
  if (!addr) return "Endereço não informado";
  if (typeof addr === "string") return addr;
  if (typeof addr === "object") {
    const a = addr as Record<string, unknown>;
    const parts = [a.street, a.neighborhood, a.city_state, a.city, a.state]
      .filter((v) => typeof v === "string" && v.trim())
      .map((v) => String(v).trim());
    return parts.length ? parts.join(", ") : "Endereço não informado";
  }
  return "Endereço não informado";
}

/**
 * GET /api/partner/service-orders
 * Lista as OSs do parceiro (partner_id OU accepted_by).
 * query: status?, search?, page?, limit?
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const params = req.nextUrl.searchParams;
    const status = params.get("status") ?? undefined;
    const search = params.get("search")?.trim() ?? undefined;
    const page = Math.max(1, parseInt(params.get("page") ?? "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(params.get("limit") ?? "50", 10)));
    const offset = (page - 1) * limit;

    // OS onde o parceiro é membro da equipe
    const { data: memberOs } = await admin
      .from("service_team_members")
      .select("service_order_id")
      .eq("partner_id", partnerId)
      .eq("role", "member");
    const memberOsIds = (memberOs || []).map((m) => m.service_order_id).filter(Boolean);

    let query = admin
      .from("service_orders")
      .select(
        `
        id,
        category,
        client_name,
        client_phone,
        client_cpf,
        address,
        scheduled_date,
        status,
        total,
        partner_value,
        commission_value,
        commission_percentage,
        completed_at,
        created_at,
        updated_at,
        technical_report,
        before_photos,
        after_photos,
        partner_fichas!service_order_id (
          id,
          status,
          equipment,
          equipment_brand,
          equipment_model,
          equipment_type,
          description,
          scheduled_date,
          service_order_id
        )
      `,
        { count: "exact" }
      )
      .or(
        `partner_id.eq.${partnerId},accepted_by.eq.${partnerId}${memberOsIds.length ? `,id.in.(${memberOsIds.join(",")})` : ""}`
      )
      .order("updated_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status === "active") {
      query = query.in("status", ["accepted", "in_progress", "em_andamento", "scheduled"]);
    } else if (status === "completed") {
      query = query.eq("status", "completed");
    } else if (status) {
      query = query.eq("status", status);
    }

    if (search) {
      query = query.or(
        `client_name.ilike.%${search}%,client_phone.ilike.%${search}%,category.ilike.%${search}%`
      );
    }

    const { data, error: queryError, count } = await query;
    if (queryError) throw queryError;

    // Fichas que ainda não viraram OS (ficam na mesma listagem unificada)
    const { data: fichasPendentes } = await admin
      .from("partner_fichas")
      .select(
        "id, status, client_name, client_phone, equipment, equipment_brand, equipment_model, description, scheduled_date, address, created_at, updated_at"
      )
      .eq("partner_id", partnerId)
      .is("service_order_id", null)
      .order("created_at", { ascending: false })
      .limit(50);

    const pendentes = (fichasPendentes ?? [])
      .filter((f) => {
        if (status === "active")
          return ["aberta", "agendada", "em_andamento"].includes(f.status);
        if (status === "completed") return f.status === "concluida";
        if (status) return f.status === status;
        return true;
      })
      .map((f) => ({
        id: f.id,
        is_ficha_only: true,
        client_name: f.client_name,
        client_phone: f.client_phone,
        address: f.address,
        category: f.equipment,
        equipment_type: f.equipment,
        equipment_brand: f.equipment_brand,
        equipment_model: f.equipment_model,
        description: f.description,
        scheduled_date: f.scheduled_date,
        status: f.status,
        total: null,
        partner_value: null,
        commission_value: null,
        completed_at: null,
        created_at: f.created_at,
        updated_at: f.updated_at,
        ficha: f,
      }));

    // Achata a ficha vinculada (1 ficha por OS) para a listagem unificada
    const services = [
      ...(data ?? []).map((so) => {
        const ficha = Array.isArray(so.partner_fichas)
          ? (so.partner_fichas[0] ?? null)
          : (so.partner_fichas ?? null);
        return {
          ...so,
          is_ficha_only: false,
          partner_fichas: undefined,
          ficha,
          equipment_type: ficha?.equipment_type ?? ficha?.equipment ?? so.category ?? null,
          equipment_brand: ficha?.equipment_brand ?? null,
          equipment_model: ficha?.equipment_model ?? null,
          description: ficha?.description ?? null,
          ficha_status: ficha?.status ?? null,
        };
      }),
      ...pendentes,
    ].sort(
      (a, b) =>
        new Date(b.updated_at ?? b.created_at).getTime() -
        new Date(a.updated_at ?? a.created_at).getTime()
    );

    return Response.json({
      services,
      pagination: {
        page,
        limit,
        total: (count ?? 0) + pendentes.length,
        totalPages: Math.ceil(((count ?? 0) + pendentes.length) / limit),
      },
    });
  } catch (err) {
    return serverError("Não foi possível listar os serviços", err);
  }
}

/**
 * POST /api/partner/service-orders
 * Cria um serviço (ficha + OS) de uma vez, respeitando o plano.
 */
export async function POST(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = CreateServiceSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    // Sanitiza todos os inputs (XSS, injection, etc.)
    const input = sanitizeServiceForm(parsed.data);

    // Valida o plano antes de criar (mensagem amigável)
    const effective = await getEffectivePartnerPlan(admin, partnerId!);
    const { maxActiveFichas } = effective.limits;

    if (maxActiveFichas >= 0) {
      const { count: activeCount } = await admin
        .from("partner_fichas")
        .select("id", { count: "exact", head: true })
        .eq("partner_id", partnerId)
        .in("status", ["aberta", "agendada", "em_andamento"]);

      if ((activeCount ?? 0) >= maxActiveFichas) {
        return badRequest(
          `Limite de fichas ativas do plano ${effective.plan.name} atingido (${maxActiveFichas}). Conclua/cancele uma ficha ou faça upgrade.`
        );
      }
    }

    // Cliente
    let clientId: string | null = null;
    if (input.client_cpf || input.client_phone) {
      const { data: existingClient } = await admin
        .from("partner_clients")
        .select("id")
        .eq("partner_id", partnerId)
        .or(
          input.client_cpf
            ? `cpf.eq.${input.client_cpf}`
            : `phone.eq.${input.client_phone}`
        )
        .maybeSingle();

      if (existingClient) {
        clientId = existingClient.id;
        await admin
          .from("partner_clients")
          .update({
            full_name: input.client_name,
            phone: input.client_phone,
            email: input.client_email || null,
            cpf: input.client_cpf || null,
            address: input.client_address ?? null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", clientId);
      } else {
        const { data: newClient, error: clientError } = await admin
          .from("partner_clients")
          .insert({
            partner_id: partnerId,
            full_name: input.client_name,
            phone: input.client_phone,
            email: input.client_email || null,
            cpf: input.client_cpf || null,
            address: input.client_address ?? null,
            notes: input.notes || null,
          })
          .select("id")
          .single();
        if (clientError) throw clientError;
        clientId = newClient.id;
      }
    }

    const addressText = addressToText(input.client_address);
    const scheduledAt = input.scheduled_date || null;

    // Ficha (o trigger do banco revalida o limite)
    const { data: ficha, error: fichaError } = await admin
      .from("partner_fichas")
      .insert({
        partner_id: partnerId,
        client_id: clientId,
        status: scheduledAt ? "agendada" : "aberta",
        client_name: input.client_name,
        client_phone: input.client_phone,
        client_email: input.client_email || null,
        client_cpf: input.client_cpf || null,
        client_address: input.client_address ?? null,
        equipment_type: input.equipment_type,
        equipment_brand: input.equipment_brand,
        equipment_model: input.equipment_model,
        equipment_serial: input.equipment_serial || null,
        description: input.description,
        scheduled_date: scheduledAt,
        notes: input.notes || null,
        address: addressText,
        equipment: input.equipment_type,
      })
      .select("*")
      .single();

    if (fichaError) {
      if (fichaError.code === "23514") return badRequest(fichaError.message);
      throw fichaError;
    }

    // OS
    const total = input.total ?? 0;
    const commissionPct = input.commission_percentage ?? 0;
    const commissionValue = Math.round(total * (commissionPct / 100) * 100) / 100;
    const partnerValue = Math.round((total - commissionValue) * 100) / 100;

    const { data: so, error: soError } = await admin
      .from("service_orders")
      .insert({
        client_name: input.client_name,
        client_phone: input.client_phone,
        client_cpf: input.client_cpf || null,
        address: addressText,
        category: input.equipment_type,
        status: "accepted",
        partner_id: partnerId,
        accepted_by: partnerId,
        accepted_at: new Date().toISOString(),
        scheduled_date: scheduledAt ?? new Date().toISOString(),
        total,
        commission_percentage: commissionPct,
        commission_value: commissionValue,
        partner_value: partnerValue,
        tech_notes: input.notes || input.description,
        offered_to: [partnerId],
        offer_expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select("*")
      .single();

    if (soError) {
      // Rollback best-effort da ficha
      await admin.from("partner_fichas").delete().eq("id", ficha.id);
      throw soError;
    }

    await admin
      .from("partner_fichas")
      .update({
        service_order_id: so.id,
        status: scheduledAt ? "agendada" : "aberta",
        updated_at: new Date().toISOString(),
      })
      .eq("id", ficha.id);

    await admin.from("partner_notifications").insert({
      partner_id: partnerId,
      type: "service_update",
      title: "Novo serviço criado",
      message: `Serviço para ${input.client_name} foi criado (OS #${so.id.slice(0, 8)}).`,
      service_order_id: so.id,
      data: { ficha_id: ficha.id, so_id: so.id },
    });

    return created({
      service_order_id: so.id,
      service_order: so,
      ficha_id: ficha.id,
    });
  } catch (err) {
    return serverError("Não foi possível criar o serviço", err);
  }
}
