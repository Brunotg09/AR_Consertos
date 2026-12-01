import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin, ok, created, badRequest, serverError } from "@/lib/partner-api-helpers";
import { z } from "zod";

/**
 * Lista de compras / melhorias da empresa.
 *
 * POST  /api/admin/goals/investments  -> cria item
 * PATCH /api/admin/goals/investments  -> atualiza item (body com id)
 */

export const dynamic = "force-dynamic";

const InvestmentCreateSchema = z.object({
  goal_id: z.string().uuid().nullish().or(z.literal("")),
  title: z.string().min(1, "Informe o que precisa comprar").max(200),
  estimated_value: z.number().min(0).default(0),
  paid_value: z.number().min(0).default(0),
  status: z.enum(["planned", "purchased", "cancelled"]).default("planned"),
  notes: z.string().max(1000).nullish(),
  purchased_at: z.string().nullish(),
});

const InvestmentUpdateSchema = InvestmentCreateSchema.partial().extend({
  id: z.string().uuid("Item inválido"),
});

export async function POST(req: NextRequest) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = InvestmentCreateSchema.safeParse(body ?? {});
    if (!parsed.success) return badRequest("Dados inválidos", parsed.error.flatten());

    const input = parsed.data;
    const payload: Record<string, unknown> = {
      title: input.title.trim(),
      estimated_value: input.estimated_value ?? 0,
      paid_value: input.paid_value ?? 0,
      status: input.status ?? "planned",
      notes: input.notes?.trim() || null,
      goal_id: input.goal_id && input.goal_id !== "" ? input.goal_id : null,
    };
    if (input.status === "purchased") {
      payload.purchased_at = input.purchased_at || new Date().toISOString();
    }

    const { data, error } = await admin
      .from("company_investments")
      .insert(payload)
      .select("*")
      .single();

    if (error) throw error;
    return created(data);
  } catch (err) {
    return serverError("Não foi possível criar o item", err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = InvestmentUpdateSchema.safeParse(body ?? {});
    if (!parsed.success) return badRequest("Dados inválidos", parsed.error.flatten());

    const { id, ...rest } = parsed.data;
    const payload: Record<string, unknown> = {};

    if (rest.title !== undefined) payload.title = rest.title.trim();
    if (rest.estimated_value !== undefined) payload.estimated_value = rest.estimated_value;
    if (rest.paid_value !== undefined) payload.paid_value = rest.paid_value;
    if (rest.notes !== undefined) payload.notes = rest.notes?.trim() || null;
    if (rest.goal_id !== undefined) payload.goal_id = rest.goal_id && rest.goal_id !== "" ? rest.goal_id : null;
    if (rest.status !== undefined) {
      payload.status = rest.status;
      if (rest.status === "purchased") {
        payload.purchased_at = rest.purchased_at || new Date().toISOString();
      } else {
        payload.purchased_at = null;
      }
    }

    if (Object.keys(payload).length === 0) return badRequest("Nada para atualizar");

    const { data, error } = await admin
      .from("company_investments")
      .update(payload)
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw error;
    return ok(data);
  } catch (err) {
    return serverError("Não foi possível atualizar o item", err);
  }
}
