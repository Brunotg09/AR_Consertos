import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "crypto";
import { createServerSupabase } from "@/lib/supabase-server";

/**
 * GET /api/mercadopago/connect
 * Redireciona o parceiro logado para o OAuth do Mercado Pago com proteção CSRF (state).
 * Requer: MP_CLIENT_ID, MP_REDIRECT_URI
 */
export async function GET(req: Request) {
  const supabase = createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL("/login?redirect=/parceiro/configuracoes", req.url));
  }

  const clientId = process.env.MP_CLIENT_ID;
  const redirectUri =
    process.env.MP_REDIRECT_URI ||
    new URL("/api/mercadopago/callback", req.url).toString();

  if (!clientId) {
    return NextResponse.json(
      { error: "MP_CLIENT_ID não configurado" },
      { status: 500 }
    );
  }

  const state = crypto.randomUUID();
  const cookieStore = cookies();
  cookieStore.set("mp_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600, // 10 minutos
  });

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    state,
    platform: "mp",
  });

  return NextResponse.redirect(
    `https://auth.mercadopago.com.br/authorize?${params.toString()}`
  );
}
