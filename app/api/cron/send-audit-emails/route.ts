import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // Valida autenticação do cron em produção (Vercel Cron envia Authorization: Bearer <CRON_SECRET>)
  const header =
    req.headers.get("x-cron-secret") ??
    (req.headers.get("authorization") || "")
      .replace(/^Bearer\s+/i, "")
      .trim();
  const esperado = process.env.CRON_SECRET;

  if (process.env.NODE_ENV === "production" && (!header || !esperado || header !== esperado)) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" },
      { status: 500 }
    );
  }

  try {
    // Chama a Edge Function send-email com type=send_pending_audits
    // A função busca relatórios pendentes (emailed=false), gera HTML/CSV,
    // envia via SMTP e marca como enviado (emailed=true)
    const edgeRes = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "send_pending_audits" }),
    });

    const edgeData = await edgeRes.json();
    console.log("send-email send_pending_audits result:", JSON.stringify(edgeData));

    return NextResponse.json({
      success: edgeRes.ok,
      ...edgeData,
    });
  } catch (error: any) {
    console.error("Cron send-audit-emails error:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}
