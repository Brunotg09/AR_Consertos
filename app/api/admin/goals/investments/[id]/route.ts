import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin, ok, badRequest, serverError } from "@/lib/partner-api-helpers";
import { z } from "zod";

/**
 * DELETE /api/admin/goals/investments/[id]  -> remove um item da lista
 */

export const dynamic = "force-dynamic";

const IdSchema = z.string().uuid("Item inválido");

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const parsed = IdSchema.safeParse(params.id);
    if (!parsed.success) return badRequest("Item inválido");

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const { error } = await admin
      .from("company_investments")
      .delete()
      .eq("id", parsed.data);

    if (error) throw error;
    return ok({ deleted: true });
  } catch (err) {
    return serverError("Não foi possível remover o item", err);
  }
}
