import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildOwnerFinance,
  type OwnerFinance,
  type PaymentEventRow,
} from "@/lib/owner-finance";

/**
 * Carregadores de dados do Painel (serviço/owner-only).
 * Todas as rotas que usam estes loaders já passaram por requireOwner().
 */

export interface OwnerStats {
  totalUsers: number;
  totalOrders: number;
  totalPartners: number;
  totalProducts: number;
  totalChats: number;
  pendingChats: number;
}

async function countRows(
  admin: SupabaseClient,
  table: string,
  filter?: { column: string; value: string }
): Promise<number> {
  let query = admin.from(table).select("*", { count: "exact", head: true });
  if (filter) query = query.eq(filter.column, filter.value);
  const { count, error } = await query;
  if (error) return 0;
  return count ?? 0;
}

export async function loadOwnerStats(admin: SupabaseClient): Promise<OwnerStats> {
  const [users, orders, partners, products, chats, pendingChats] = await Promise.all([
    countRows(admin, "profiles"),
    countRows(admin, "orders"),
    countRows(admin, "partners"),
    countRows(admin, "products"),
    countRows(admin, "chat_sessions"),
    countRows(admin, "chat_sessions", { column: "status", value: "aguardando_admin" }),
  ]);
  return {
    totalUsers: users,
    totalOrders: orders,
    totalPartners: partners,
    totalProducts: products,
    totalChats: chats,
    pendingChats,
  };
}

function isValidPeriod(period: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
}

export function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}

export function periodBounds(period: string): { start: string; end: string } | null {
  if (!isValidPeriod(period)) return null;
  const [year, month] = period.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * Receita individual por parceiro no período (mês `YYYY-MM`).
 * Eventos de pagamento são filtrados por `occurred_at` no mês.
 */
export async function loadOwnerFinance(
  admin: SupabaseClient,
  period: string
): Promise<OwnerFinance | null> {
  const bounds = periodBounds(period);
  if (!bounds) return null;

  const [subsRes, plansRes, partnersRes, eventsRes] = await Promise.all([
    admin
      .from("partner_subscriptions")
      .select("id, partner_id, plan_id, status, current_period_end"),
    admin.from("partner_plans").select("id, name, price_monthly"),
    admin.from("partners").select("id, full_name"),
    admin
      .from("payment_events")
      .select("target_type, target_id, event_type, amount, occurred_at")
      .eq("target_type", "partner_subscription")
      .gte("occurred_at", bounds.start)
      .lt("occurred_at", bounds.end),
  ]);

  if (subsRes.error || plansRes.error || partnersRes.error || eventsRes.error) {
    return null;
  }

  return buildOwnerFinance({
    period,
    subscriptions: (subsRes.data ?? []) as OwnerFinanceInputSubset["subscriptions"],
    plans: (plansRes.data ?? []) as OwnerFinanceInputSubset["plans"],
    partners: (partnersRes.data ?? []) as OwnerFinanceInputSubset["partners"],
    events: (eventsRes.data ?? []) as PaymentEventRow[],
  });
}

type OwnerFinanceInputSubset = Parameters<typeof buildOwnerFinance>[0];
