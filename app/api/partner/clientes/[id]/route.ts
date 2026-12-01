import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  ok,
  badRequest,
  notFound,
  serverError,
  ClientUpdateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";

/**
 * GET /api/partner/clientes/[id]
 * Detalha um cliente com histórico de fichas.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const { data: cliente, error: clienteError } = await admin
      .from("partner_clients")
      .select("*")
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .maybeSingle();

    if (clienteError) throw clienteError;
    if (!cliente) return notFound("Cliente não encontrado");

    // Histórico de fichas
    const { data: fichas } = await admin
      .from("partner_fichas")
      .select("id, status, equipment_type, equipment_model, description, scheduled_date, created_at, completed_at, service_order_id")
      .eq("client_id", params.id)
      .eq("partner_id", partnerId)
      .order("created_at", { ascending: false })
      .limit(50);

    return ok({
      ...cliente,
      name: cliente.full_name,
      partner_fichas: fichas ?? [],
      fichas: fichas ?? [],
    });
  } catch (err) {
    return serverError("Não foi possível buscar o cliente", err);
  }
}

/**
 * PATCH /api/partner/clientes/[id]
 * Atualiza dados do cliente (isolado por partner_id).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = ClientUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    const input = parsed.data;

    // Verifica unicidade de CPF/telefone se alterados
    if (input.cpf || input.phone) {
      const { data: existing } = await admin
        .from("partner_clients")
        .select("id")
        .eq("partner_id", partnerId)
        .or(
          input.cpf
            ? `cpf.eq.${input.cpf}`
            : `phone.eq.${input.phone}`
        )
        .neq("id", params.id)
        .maybeSingle();

      if (existing) {
        return badRequest("Já existe outro cliente com este CPF ou telefone");
      }
    }

    const updateData: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (input.name !== undefined) updateData.full_name = input.name;
    if (input.phone !== undefined) updateData.phone = input.phone;
    if (input.email !== undefined) updateData.email = input.email || null;
    if (input.cpf !== undefined) updateData.cpf = input.cpf || null;
    if (input.address !== undefined) updateData.address = input.address ?? null;
    if (input.notes !== undefined) updateData.notes = input.notes ?? null;

    const { data, error: updateError } = await admin
      .from("partner_clients")
      .update(updateData)
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .select("*")
      .maybeSingle();

    if (updateError) throw updateError;
    if (!data) return notFound("Cliente não encontrado");

    return ok({ ...data, name: data.full_name });
  } catch (err) {
    return serverError("Não foi possível atualizar o cliente", err);
  }
}

/**
 * DELETE /api/partner/clientes/[id]
 * Remove o cliente do parceiro. As fichas permanecem (client_id vira NULL).
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const { error: deleteError } = await admin
      .from("partner_clients")
      .delete()
      .eq("id", params.id)
      .eq("partner_id", partnerId);

    if (deleteError) throw deleteError;

    return ok({ success: true });
  } catch (err) {
    return serverError("Não foi possível excluir o cliente", err);
  }
}
