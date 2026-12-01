import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";

/**
 * GET /api/mercadopago/callback?code=...&state=...
 * Troca o code do OAuth por access_token e salva no partners do usuário logado.
 * O access_token/refresh_token (necessários para o SPLIT de comissão) são
 * gravados em `partner_mp_tokens` via service_role (tabela fechada p/ clientes).
 * Valida o parâmetro CSRF `state` contra o cookie assinado.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const cookieStore = cookies();
  const savedState = cookieStore.get("mp_oauth_state")?.value;
  cookieStore.delete("mp_oauth_state");

  if (!state || !savedState || state !== savedState) {
    console.warn("[MP/callback] state OAuth inválido ou divergente — rejeitando por CSRF");
    return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=csrf_error", req.url));
  }

  if (!code) {
    return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
  }

  const clientId = process.env.MP_CLIENT_ID;
  const clientSecret = process.env.MP_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=config_error", req.url));
  }

  try {
    const res = await fetch("https://api.mercadopago.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri:
          process.env.MP_REDIRECT_URI ||
          new URL("/api/mercadopago/callback", req.url).toString(),
      }),
    });

    if (!res.ok) {
      return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
    }

    const data = await res.json();

    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.redirect(new URL("/login", req.url));
    }

    // Descobre o partner id do usuário logado
    const { data: partnerRow } = await supabase
      .from("partners")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

    const partnerId = partnerRow?.id;

    const admin = createAdminSupabase();
    if (!admin) {
      console.error("[MP/callback] SUPABASE_SERVICE_ROLE_KEY ausente");
      return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
    }

    if (!partnerId || !data.access_token) {
      return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
    }

    // mp_account_id vira collector_id no split: precisa ser numérico.
    // Antes caía para o literal "connected", que invalidava o split.
    const mpAccountId = Number(data.user_id);
    if (!Number.isInteger(mpAccountId) || mpAccountId <= 0) {
      console.error("[MP/callback] user_id do MP inválido:", data.user_id);
      return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
    }

    // 1) Salva os tokens OAuth (service_role — tabela fechada p/ clientes).
    const expiresAt =
      typeof data.expires_in === "number" && data.expires_in > 0
        ? new Date(Date.now() + data.expires_in * 1000).toISOString()
        : null;

    const { error: tokenErr } = await admin
      .from("partner_mp_tokens")
      .upsert(
        {
          partner_id: partnerId,
          access_token: data.access_token,
          refresh_token: data.refresh_token || null,
          expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "partner_id" }
      );

    if (tokenErr) {
      // NUNCA dizer "conectado" se o token não foi gravado: sem ele o
      // split não funciona e o parceiro deixaria de receber.
      console.error("[MP/callback] falha ao salvar token do parceiro:", tokenErr.message);
      return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
    }

    // 2) Marca a conta como conectada via service_role: a guarda de
    //    campos financeiros de `partners` bloqueia UPDATE do cliente,
    //    então a escrita pela sessão falhava em silêncio.
    const { error: partnerErr } = await admin
      .from("partners")
      .update({
        mp_account_id: String(mpAccountId),
        mp_connected_at: new Date().toISOString(),
      })
      .eq("id", partnerId);

    if (partnerErr) {
      console.error("[MP/callback] falha ao marcar conta conectada:", partnerErr.message);
      return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
    }

    return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=connected", req.url));
  } catch {
    return NextResponse.redirect(new URL("/parceiro/configuracoes?mp=error", req.url));
  }
}
