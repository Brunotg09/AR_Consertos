import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_NO_AUTH = [
  "/login",
  "/cadastro",
  "/recuperar-senha",
];

const PROTECTED_ROUTES = [
  "/minha-conta",
  "/carrinho",
  "/checkout",
  "/historico",
  "/pedido",
  "/private",
  "/parceiro",
];

// Painéis administrativo/parceiro: redirecionam visitantes anônimos para a home
// (em vez de /login) para não revelar que a rota existe.
const PANEL_ROUTES = ["/private", "/parceiro"];

function matches(pathname: string, routes: string[]): boolean {
  return routes.some(
    (route) => pathname === route || pathname.startsWith(route + "/")
  );
}

function needsAuth(pathname: string): boolean {
  return matches(pathname, PROTECTED_ROUTES);
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Static + API — skip
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons") ||
    pathname.startsWith("/api/") ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.json" ||
    pathname === "/robots.ts" ||
    pathname === "/sitemap.ts"
  ) {
    return NextResponse.next();
  }

  // Auth pages — always allow
  if (
    pathname === "/login" ||
    pathname === "/cadastro" ||
    pathname === "/recuperar-senha" ||
    pathname.startsWith("/auth/callback") ||
    pathname === "/private/login"
  ) {
    return NextResponse.next();
  }

  // Verification page — always allow (user needs to reach it)
  if (pathname === "/auth/verificar-email") {
    return NextResponse.next();
  }

  // Rotas públicas (home, serviços, produtos, contato, inverter):
  // Libera direto sem esperar handshake de rede com o Supabase Auth no middleware!
  if (!needsAuth(pathname)) {
    return NextResponse.next();
  }

  let supabaseResponse = NextResponse.next({ request });

  try {
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            supabaseResponse = NextResponse.next({ request });
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, {
                httpOnly: true,
                secure: true,
                sameSite: "lax" as const,
                path: "/",
                ...options,
              })
            );
          },
        },
      }
    );

    const { data: { user } } = await supabase.auth.getUser();

    // Not logged in — only redirect if route needs auth
    if (!user) {
      if (needsAuth(pathname)) {
        // Painéis (admin/parceiro): volta para a home sem expor /login
        if (matches(pathname, PANEL_ROUTES)) {
          return NextResponse.redirect(new URL("/", request.url));
        }
        const url = request.nextUrl.clone();
        url.pathname = "/login";
        url.searchParams.set("redirect", pathname);
        return NextResponse.redirect(url);
      }
      return supabaseResponse;
    }

    // Logged in — check 2FA status
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("email_2fa_enabled, two_fa_verified_at")
      .eq("id", user.id)
      .single();

    if (error || !profile) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("redirect", pathname);
      return NextResponse.redirect(url);
    }

    // 2FA enabled but NOT verified → BLOCK EVERYTHING (except verify page)
    if (profile.email_2fa_enabled === true && !profile.two_fa_verified_at) {
      const url = request.nextUrl.clone();
      url.pathname = "/auth/verificar-email";
      url.searchParams.set("email", user.email || "");
      url.searchParams.set("redirect", pathname);
      return NextResponse.redirect(url);
    }

    // ---- Role gates (painéis) — bloqueio no servidor, antes de baixar a página ----

    // /private → apenas administradores
    if (matches(pathname, ["/private"])) {
      // Checa admin de verdade via is_admin() (SECURITY DEFINER, lê user_roles).
      // Antes checava se existia QUALQUER linha em user_private — e todo cadastro
      // cria uma linha, então todo usuário logado passava. Agora é is_admin() real.
      const { data: isAdmin, error: adminError } = await supabase.rpc("is_admin");

      // Fail-CLOSED: erro na checa ou resultado diferente de true → bloqueia.
      if (adminError || isAdmin !== true) {
        return NextResponse.redirect(new URL("/", request.url));
      }
    }

    // /parceiro → apenas parceiros ativos (ou admin)
    // Usa RPC is_partner() (SECURITY DEFINER) — consolida a lógica em 1 round-trip
    // em vez das 3 queries sequenciais anteriores (partners → profiles → user_roles).
    if (matches(pathname, ["/parceiro"])) {
      const { data: isPartner, error: partnerError } = await supabase.rpc("is_partner");

      // Fail-CLOSED: erro ou resultado diferente de true → bloqueia.
      if (partnerError || isPartner !== true) {
        return NextResponse.redirect(new URL("/", request.url));
      }
    }
  } catch {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  // O middleware SÓ roda nas rotas em que ele realmente faz algo: páginas
  // autenticadas (refresh de sessão Supabase + guarda de 2FA + role gates).
  //
  // As páginas públicas (home, /servicos, /produtos, /inverter, /contato,
  // /busca, /produto, /servico, /avaliar, legais, /login, /cadastro,
  // /recuperar-senha, /auth/*) antes também passavam pelo matcher, mas o
  // código só devolvia NextResponse.next() sem efeito nenhum — ou seja,
  // cada visita pagava uma invocação de Edge à toa (pior TTFB). Fora do
  // matcher, elas são servidas direto do CDN (ISR/estático).
  //
  // Assets estáticos nunca batem aqui (nem estão sob esses prefixos).
  // O early-return de /private/login no código continua valendo.
  matcher: [
    "/minha-conta/:path*",
    "/carrinho/:path*",
    "/checkout/:path*",
    "/historico/:path*",
    "/pedido/:path*",
    "/private/:path*",
    "/parceiro/:path*",
  ],
};
