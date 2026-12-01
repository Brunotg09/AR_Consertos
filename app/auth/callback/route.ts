import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import {
  PendingCookieStore,
  redirectWithSupabaseCookies,
} from "@/lib/auth-response";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const code = searchParams.get("code");
  const next = searchParams.get("next") || "/minha-conta";

  // Prevent open redirect: only allow relative paths
  const safeNext =
    next.startsWith("/") &&
    !next.startsWith("//") &&
    !next.includes("\\") &&
    !next.includes("://")
      ? next
      : "/minha-conta";

  let supabaseResponse = NextResponse.next({ request });

  // A sessão do Supabase pode vir em vários chunks e em mais de uma
  // chamada de `setAll`. Guardamos tudo aqui e reaplicamos — recriar a
  // resposta descartava os cookies anteriores e o login não completava.
  const pending = new PendingCookieStore();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            pending.add(cookiesToSet);
            supabaseResponse = NextResponse.next({ request });
            pending.getAll().forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, {
                httpOnly: true,
                secure: true,
                sameSite: "lax",
                path: "/",
                ...(options as object | undefined),
              })
            );
          } catch {
            // This can be called from a Server Component.
          }
        },
      },
    }
  );

  // OAuth callback: exchange code for session
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return redirectWithSupabaseCookies(
        `${origin}${safeNext}`,
        supabaseResponse
      );
    }
    return redirectWithSupabaseCookies(
      `${origin}/login?error=oauth_erro`,
      supabaseResponse
    );
  }

  // Token hash verification (magic link, email OTP, recovery)
  if (tokenHash && type) {
    if (type === "magiclink" || type === "email") {
      const { error } = await supabase.auth.verifyOtp({
        type: type as "magiclink" | "email",
        token_hash: tokenHash,
      });
      if (!error) {
        return redirectWithSupabaseCookies(
          `${origin}${safeNext}`,
          supabaseResponse
        );
      }
    }

    if (type === "recovery") {
      const { error } = await supabase.auth.verifyOtp({
        type: "recovery",
        token_hash: tokenHash,
      });
      if (!error) {
        return redirectWithSupabaseCookies(
          `${origin}${safeNext}`,
          supabaseResponse
        );
      }
    }

    return redirectWithSupabaseCookies(
      `${origin}/login?error=token_invalido`,
      supabaseResponse
    );
  }

  return redirectWithSupabaseCookies(`${origin}/login`, supabaseResponse);
}
