import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/partner-api-helpers";

/**
 * POST /api/mercadopago/preapproval/update-amount
 * Admin (ou cron) atualiza o valor do preapproval no Mercado Pago
 * quando a promoção acaba (5º pagamento).
 *
 * Body: { preapproval_id: string, new_amount: number }
 *
 * Requer: is_admin() ou service_role (cron job).
 */
export async function POST(req: NextRequest) {
  try {
    // Permite admin OU service_role (cron)
    const authHeader = req.headers.get("authorization");
    const isServiceRole = authHeader === `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`;

    if (!isServiceRole) {
      const { isAdmin, error: adminError } = await requireAdmin();
      if (adminError) return adminError;
    }

    const admin = createAdminSupabase();
    if (!admin) return NextResponse.json({ error: "Serviço indisponível" }, { status: 500 });

    const body = await req.json().catch(() => null);
    const preapprovalId = body?.preapproval_id?.toString().trim() ?? "";
    const newAmount = Number(body?.new_amount);

    if (!preapprovalId || !newAmount || newAmount <= 0) {
      return NextResponse.json({ error: "preapproval_id e new_amount (>0) obrigatórios" }, { status: 400 });
    }

    const mpAccessToken = process.env.MP_ACCESS_TOKEN;
    if (!mpAccessToken) {
      return NextResponse.json({ error: "Mercado Pago não configurado" }, { status: 500 });
    }

    // PUT no MP para atualizar o valor
    const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${preapprovalId}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${mpAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        auto_recurring: {
          transaction_amount: newAmount,
        },
      }),
    });

    const mpData = await mpRes.json().catch(() => ({}));

    if (!mpRes.ok) {
      console.error("MP update preapproval error:", mpData);
      return NextResponse.json(
        { error: "Falha ao atualizar preapproval no MP", details: mpData },
        { status: 500 }
      );
    }

    // Atualiza local (promo_ends_at = now, promo_applied = false)
    await admin
      .from("partner_subscriptions")
      .update({
        promo_ends_at: new Date().toISOString(),
        promo_applied: false,
        updated_at: new Date().toISOString(),
      })
      .eq("mp_preapproval_id", preapprovalId);

    return NextResponse.json({ success: true, mp_response: mpData });
  } catch (err) {
    console.error("Erro ao atualizar preapproval:", err);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}