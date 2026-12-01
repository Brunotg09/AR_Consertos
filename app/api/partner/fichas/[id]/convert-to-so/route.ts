import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  created,
  badRequest,
  notFound,
  serverError,
} from "@/lib/partner-api-helpers";

/**
 * POST /api/partner/fichas/[id]/convert-to-so
 * Converte uma ficha em service_order (OS) direta.
 * - Cria service_order com status 'accepted' (já tem parceiro)
 * - Vincula ficha.service_order_id = new_so_id
 * - Atualiza ficha status = 'agendada'
 * - Notifica admin (nova OS para gerenciar)
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    // Busca a ficha
    const { data: ficha, error: fichaError } = await admin
      .from("partner_fichas")
      .select("*")
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .maybeSingle();

    if (fichaError) throw fichaError;
    if (!ficha) return notFound("Ficha não encontrada");

    if (ficha.service_order_id) {
      return badRequest("Esta ficha já foi convertida em OS", {
        service_order_id: ficha.service_order_id,
      });
    }

    // Busca o parceiro (nome, etc.) para a OS
    const { data: partner, error: partnerError } = await admin
      .from("partners")
      .select("id, full_name, phone, email, address")
      .eq("id", partnerId)
      .maybeSingle();

    if (partnerError) throw partnerError;
    if (!partner) return notFound("Parceiro não encontrado");

    const addressText =
      ficha.client_address && typeof ficha.client_address === "object"
        ? [
            (ficha.client_address as Record<string, unknown>).street,
            (ficha.client_address as Record<string, unknown>).neighborhood,
            (ficha.client_address as Record<string, unknown>).city_state,
          ]
            .filter(Boolean)
            .join(", ") || "Endereço não informado"
        : (ficha.address as string | null) || "Endereço não informado";

    // Cria a service_order (apenas colunas existentes na tabela)
    const { data: so, error: soError } = await admin
      .from("service_orders")
      .insert({
        client_name: ficha.client_name,
        client_phone: ficha.client_phone,
        client_cpf: ficha.client_cpf ?? null,
        address: addressText,
        category: ficha.equipment_type ?? ficha.equipment ?? null,
        status: "accepted",
        partner_id: partnerId,
        accepted_by: partnerId,
        accepted_at: new Date().toISOString(),
        scheduled_date: ficha.scheduled_date ?? new Date().toISOString(),
        total: 0,
        commission_percentage: 0,
        tech_notes: ficha.notes ?? ficha.description ?? null,
        offered_to: [partnerId],
        offer_expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select("*")
      .single();

    if (soError) throw soError;

    // Atualiza a ficha
    const { error: updateError } = await admin
      .from("partner_fichas")
      .update({
        service_order_id: so.id,
        status: "agendada",
        updated_at: new Date().toISOString(),
      })
      .eq("id", ficha.id);

    if (updateError) throw updateError;

    // Notifica admin (nova OS aceita)
    await admin.from("partner_notifications").insert({
      partner_id: partnerId,
      type: "service_update",
      title: "Nova OS gerada a partir de ficha",
      message: `Ficha ${ficha.id} foi convertida na OS ${so.id}.`,
      service_order_id: so.id,
      data: { ficha_id: ficha.id, so_id: so.id },
    });

    // Notifica parceiro
    await admin.from("partner_notifications").insert({
      partner_id: partnerId,
      type: "ficha_scheduled",
      title: "Ficha convertida em OS",
      message: `Sua ficha virou a OS #${so.id} e está agendada.`,
      service_order_id: so.id,
      data: { ficha_id: ficha.id },
    });

    return created({ service_order: so, ficha: { ...ficha, service_order_id: so.id, status: "agendada" } });
  } catch (err) {
    return serverError("Não foi possível converter a ficha em OS", err);
  }
}