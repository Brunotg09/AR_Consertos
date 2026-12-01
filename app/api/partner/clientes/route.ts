import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  created,
  badRequest,
  serverError,
  ClientCreateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";
import { sanitizeClientForm } from "@/lib/security";

/**
 * GET /api/partner/clientes
 * Lista clientes do parceiro (isolados por partner_id).
 * query: search?, page?, limit?
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const params = req.nextUrl.searchParams;
    const search = params.get("search")?.trim() ?? undefined;
    const page = Math.max(1, parseInt(params.get("page") ?? "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(params.get("limit") ?? "20", 10)));
    const offset = (page - 1) * limit;

    let query = admin
      .from("partner_clients")
      .select(
        `
        id,
        partner_id,
        full_name,
        phone,
        email,
        cpf,
        address,
        notes,
        tags,
        created_at,
        updated_at,
        partner_fichas!client_id ( id, status, created_at )
      `,
        { count: "exact" }
      )
      .eq("partner_id", partnerId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (search) {
      query = query.or(
        `full_name.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%,cpf.ilike.%${search}%`
      );
    }

    const { data, error: queryError, count } = await query;
    if (queryError) throw queryError;

    // Adiciona contagem de fichas por cliente + alias `name` para a UI
    const clientes = (data ?? []).map((c) => ({
      ...c,
      name: c.full_name,
      fichas_count: c.partner_fichas?.length ?? 0,
      last_ficha_at: c.partner_fichas?.[0]?.created_at ?? null,
    }));

    return Response.json({
      clientes,
      pagination: {
        page,
        limit,
        total: count ?? 0,
        totalPages: Math.ceil((count ?? 0) / limit),
      },
    });
  } catch (err) {
    return serverError("Não foi possível listar os clientes", err);
  }
}

/**
 * POST /api/partner/clientes
 * Cria um novo cliente do parceiro.
 * Isolamento total por partner_id via RLS + validação server-side.
 */
export async function POST(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = ClientCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    // Sanitiza todos os inputs (XSS, injection, etc.)
    const input = sanitizeClientForm(parsed.data);

    // Verifica se já existe cliente com mesmo CPF ou telefone
    if (input.cpf || input.phone) {
      const { data: existing } = await admin
        .from("partner_clients")
        .select("id")
        .eq("partner_id", partnerId)
        .or(
          input.cpf
            ? `cpf.eq.${input.cpf}`
            : `phone.eq.${input.phone}`
        )
        .maybeSingle();

      if (existing) {
        return badRequest("Já existe um cliente com este CPF ou telefone", {
          existing_client_id: existing.id,
        });
      }
    }

    const { data, error: insertError } = await admin
      .from("partner_clients")
      .insert({
        partner_id: partnerId,
        full_name: input.name,
        phone: input.phone,
        email: input.email || null,
        cpf: input.cpf || null,
        address: input.address ?? null,
        notes: input.notes || null,
      })
      .select("*")
      .single();

    if (insertError) throw insertError;

    return created({ ...data, name: data.full_name });
  } catch (err) {
    return serverError("Não foi possível criar o cliente", err);
  }
}