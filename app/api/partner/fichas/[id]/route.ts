import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  ok,
  badRequest,
  notFound,
  serverError,
  FichaUpdateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";

/**
 * GET /api/partner/fichas/[id]
 * Detalha uma ficha do parceiro.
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

    const { data, error: queryError } = await admin
      .from("partner_fichas")
      .select(
        `
        *,
        partner_clients!client_id ( id, full_name, phone, email, cpf, address, notes )
      `
      )
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .maybeSingle();
    if (queryError) throw queryError;
    if (!data) return notFound("Ficha não encontrada");

    return ok(data);
  } catch (err) {
    return serverError("Não foi possível buscar a ficha", err);
  }
}

/**
 * PATCH /api/partner/fichas/[id]
 * Atualiza uma ficha.
 * - status -> 'agendada' + scheduled_date: notifica ficha_scheduled
 * - status -> 'concluida': completed_at = now(), notifica ficha_completed
 * Triggers validam limites.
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
    const parsed = FichaUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    const input = parsed.data;

    // Busca estado atual para detectar mudança de status
    const { data: current, error: currentError } = await admin
      .from("partner_fichas")
      .select("status, scheduled_date")
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .maybeSingle();

    if (currentError) throw currentError;
    if (!current) return notFound("Ficha não encontrada");

    const updateData: Record<string, unknown> = { ...input };
    const now = new Date().toISOString();

    if (input.client_email !== undefined) updateData.client_email = input.client_email || null;
    if (input.client_cpf !== undefined) updateData.client_cpf = input.client_cpf || null;
    if (input.equipment_serial !== undefined) updateData.equipment_serial = input.equipment_serial || null;
    if (input.notes !== undefined) updateData.notes = input.notes || null;
    if (input.equipment_type !== undefined) updateData.equipment = input.equipment_type;
    if (input.client_address !== undefined) {
      const addr = input.client_address;
      updateData.address = addr && typeof addr === "object"
        ? [
            (addr as Record<string, unknown>).street,
            (addr as Record<string, unknown>).neighborhood,
            (addr as Record<string, unknown>).city_state,
          ]
            .filter(Boolean)
            .join(", ")
        : null;
    }

    // Se status mudando para 'concluida', seta completed_at
    if (input.status === "concluida" && current.status !== "concluida") {
      updateData.completed_at = now;
    }

    // Se status mudando para 'agendada' e tem scheduled_date
    if (input.status === "agendada" && input.scheduled_date) {
      updateData.scheduled_date = input.scheduled_date;
    }

    updateData.updated_at = now;

    const { data, error: updateError } = await admin
      .from("partner_fichas")
      .update(updateData)
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .select("*")
      .maybeSingle();

    if (updateError) {
      if (updateError.code === "23514" && updateError.message?.includes("fichas ativas")) {
        return badRequest(updateError.message);
      }
      throw updateError;
    }
    if (!data) return notFound("Ficha não encontrada");

    // Notificações por mudança de status
    if (input.status && input.status !== current.status) {
      let type: "ficha_scheduled" | "ficha_completed" | null = null;
      let title = "";
      let message = "";

      if (input.status === "agendada") {
        type = "ficha_scheduled";
        title = "Ficha agendada";
        message = `Ficha agendada para ${input.scheduled_date ? new Date(input.scheduled_date).toLocaleString("pt-BR") : "data não definida"}.`;
      } else if (input.status === "concluida") {
        type = "ficha_completed";
        title = "Ficha concluída";
        message = `Ficha para ${data.client_name} foi concluída.`;
      }

      if (type) {
        await admin.from("partner_notifications").insert({
          partner_id: partnerId,
          type,
          title,
          message,
          data: { ficha_id: data.id },
        });
      }
    }

    return ok(data);
  } catch (err) {
    return serverError("Não foi possível atualizar a ficha", err);
  }
}

/**
 * DELETE /api/partner/fichas/[id]
 * Só permite excluir se status IN ('aberta', 'cancelada') → hard delete.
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

    const { data: current, error: currentError } = await admin
      .from("partner_fichas")
      .select("status")
      .eq("id", params.id)
      .eq("partner_id", partnerId)
      .maybeSingle();

    if (currentError) throw currentError;
    if (!current) return notFound("Ficha não encontrada");

    if (!["aberta", "cancelada"].includes(current.status)) {
      return badRequest("Só é possível excluir fichas com status 'aberta' ou 'cancelada'");
    }

    const { error: deleteError } = await admin
      .from("partner_fichas")
      .delete()
      .eq("id", params.id)
      .eq("partner_id", partnerId);

    if (deleteError) throw deleteError;

    return ok({ success: true, message: "Ficha excluída" });
  } catch (err) {
    return serverError("Não foi possível excluir a ficha", err);
  }
}