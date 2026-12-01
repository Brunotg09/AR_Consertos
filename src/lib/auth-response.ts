import { NextResponse } from "next/server";

/**
 * Abstração mínima de um "pote de cookies" (`NextResponse.cookies`).
 *
 * Existe para que a lógica de cópia possa ser testada com objetos falsos,
 * sem depender do runtime do Next dentro dos testes unitários.
 */
export interface CookieJar {
  getAll(): Array<{ name: string; value: string; options?: unknown }>;
  set(cookie: { name: string; value: string; options?: unknown }): void;
}

/**
 * Copia todos os cookies de `source` para `target` e devolve quantos
 * foram copiados.
 *
 * Por que isto existe: no callback OAuth/magic-link, a sessão do Supabase
 * é gravada em `supabaseResponse` (via `setAll`), mas o handler devolvia
 * `NextResponse.redirect(...)` — uma resposta NOVA, sem os `Set-Cookie`.
 * Resultado: o login completava no Supabase, o redirect acontecia, e o
 * navegador chegava na página sem sessão.
 */
export function copyCookies(source: CookieJar, target: CookieJar): number {
  let copied = 0;
  for (const cookie of source.getAll()) {
    target.set(cookie);
    copied += 1;
  }
  return copied;
}

/**
 * Cria o redirect e copia para ele todos os cookies acumulados em
 * `supabaseResponse`.
 *
 * `location` precisa ser uma URL absoluta (mesma convenção já usada no
 * route handler). Se não for, devolve um redirect para a home para não
 * lançar erro em tempo de execução.
 */
export function redirectWithSupabaseCookies(
  location: string,
  supabaseResponse: NextResponse
): NextResponse {
  let target: NextResponse;
  try {
    target = NextResponse.redirect(location);
  } catch {
    target = NextResponse.redirect("/");
  }
  copyCookies(supabaseResponse.cookies, target.cookies);
  return target;
}

/**
 * Acumula cookies entre várias chamadas de `setAll`.
 *
 * O route handler recria a resposta dentro de `setAll`. Se o Supabase
 * chamar `setAll` mais de uma vez (tokens em chunks), recriar a resposta
 * descarta o que tinha sido setado antes. Guardar aqui e reaplicar
 * preserva tudo.
 */
export class PendingCookieStore {
  private readonly cookies: Array<{ name: string; value: string; options?: unknown }> = [];

  add(cookiesToSet: Array<{ name: string; value: string; options?: unknown }>): void {
    for (const cookie of cookiesToSet) {
      const existing = this.cookies.findIndex((c) => c.name === cookie.name);
      if (existing >= 0) this.cookies[existing] = cookie;
      else this.cookies.push(cookie);
    }
  }

  getAll(): Array<{ name: string; value: string; options?: unknown }> {
    return [...this.cookies];
  }

  get size(): number {
    return this.cookies.length;
  }
}
