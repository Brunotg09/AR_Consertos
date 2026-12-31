import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/chat/contacts?kind=cliente|parceiro&q=<texto>
 *
 * Lista os cadastrados que o administrador pode contatar pelo chat.
 * - `cliente`  -> public.profiles (usuários com cadastro)
 * - `parceiro` -> public.partners (empresas parceiras)
 *
 * Autorização: public.is_admin() (G2) — avaliada no servidor.
 * Leitura: service_role (o RLS do cliente não expõe a lista completa).
 */

export interface AdminContact {
  id: string;
  kind: "cliente" | "parceiro";
  name: string;
  phone: string | null;
  email: string | null;
}

/** Remove caracteres que quebram a sintaxe do filtro .or() do PostgREST. */
function sanitizeSearch(value: string): string {
  return value.replace(/[,()%*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export async function GET(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const { data: isAdmin, error: adminError } = await supabase.rpc("is_admin");
    if (adminError) {
      console.error("Erro ao validar is_admin:", adminError);
      return NextResponse.json(
        { error: "Não foi possível validar as permissões" },
        { status: 500 }
      );
    }
    if (isAdmin !== true) {
      return NextResponse.json(
        { error: "Acesso restrito a administradores" },
        { status: 403 }
      );
    }

    const admin = createAdminSupabase();
    if (!admin) {
      return NextResponse.json(
        { error: "Serviço indisponível no momento" },
        { status: 500 }
      );
    }

    const params = req.nextUrl.searchParams;
    const kind: "cliente" | "parceiro" =
      params.get("kind") === "parceiro" ? "parceiro" : "cliente";
    const q = sanitizeSearch(params.get("q") ?? "");

    const contacts: AdminContact[] = [];

    if (kind === "cliente") {
      let query = admin
        .from("profiles")
        .select("id, full_name, phone")
        .order("full_name", { ascending: true })
        .limit(50);

      if (q) {
        query = query.or(`full_name.ilike.%${q}%,phone.ilike.%${q}%`);
      }

      const { data, error } = await query;
      if (error) throw error;

      for (const p of data ?? []) {
        contacts.push({
          id: p.id,
          kind: "cliente",
          name: p.full_name || "Cliente",
          phone: p.phone ?? null,
          email: null,
        });
      }
    } else {
      let query = admin
        .from("partners")
        .select("id, full_name, phone, email")
        .order("full_name", { ascending: true })
        .limit(50);

      if (q) {
        query = query.or(
          `full_name.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%`
        );
      }

      const { data, error } = await query;
      if (error) throw error;

      for (const p of data ?? []) {
        contacts.push({
          id: p.id,
          kind: "parceiro",
          name: p.full_name || "Parceiro",
          phone: p.phone ?? null,
          email: p.email ?? null,
        });
      }
    }

    return NextResponse.json({ contacts });
  } catch (error) {
    console.error("Erro ao listar contatos:", error);
    return NextResponse.json(
      { error: "Não foi possível carregar os contatos" },
      { status: 500 }
    );
  }
}
