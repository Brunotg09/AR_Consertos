import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// NOTA: Rate limit in-memory — funciona por instância serverless.
// Em produção com múltiplas instâncias (Vercel auto-scale), pode ser contornado.
// ⚠️ Crítico para 2FA (OTP 6 dígitos = 10⁶ combinações): migrar para Upstash Redis
// em produção: https://upstash.com/docs/redis/sdks/ratelimit-ts/overview
const RATE_LIMIT = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: NextRequest) {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = RATE_LIMIT.get(ip);

  if (!entry || now > entry.resetAt) {
    RATE_LIMIT.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }

  if (entry.count >= 5) return false;

  entry.count++;
  return true;
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);

  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { error: "Muitas tentativas. Aguarde 1 minuto." },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const token = typeof body?.token === "string" ? body.token.trim() : "";

  // Validação estrita: 6 dígitos numéricos
  if (!email || !token || !/^\d{6}$/.test(token)) {
    return NextResponse.json(
      { error: "Código inválido. Digite os 6 dígitos numéricos." },
      { status: 400 }
    );
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data: authData, error } = await supabase.auth.verifyOtp({
    email,
    token,
    type: "email",
  });

  if (error || !authData?.user) {
    // Delay de segurança anti-brute-force contra timing attacks
    await new Promise((resolve) => setTimeout(resolve, 500));
    return NextResponse.json(
      { error: "Código inválido ou expirado." },
      { status: 401 }
    );
  }

  // Atualiza two_fa_verified_at via service_role de forma autoritativa.
  //
  // Sem a service key NÃO há como persistir o estado: devolver success
  // nesse caso deixava o usuário travado (middleware continua exigindo o
  // desafio) ou com falsa sensação de 2FA concluído. Falha explícita.
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    console.error("[verify-2fa] SUPABASE_SERVICE_ROLE_KEY ou URL ausente");
    return NextResponse.json(
      { error: "Verificação indisponível no momento. Contate o suporte." },
      { status: 503 }
    );
  }

  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: updateError } = await admin
    .from("profiles")
    .update({ two_fa_verified_at: new Date().toISOString() })
    .eq("id", authData.user.id);

  if (updateError) {
    // Não marcar como verificado se a persistência falhou.
    console.error("[verify-2fa] falha ao persistir verificação", updateError);
    return NextResponse.json(
      { error: "Não foi possível concluir a verificação. Tente novamente." },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
