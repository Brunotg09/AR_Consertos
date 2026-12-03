/**
 * Cálculos financeiros da central do proprietário.
 *
 * Somente leitura/agregação pura — a autorização owner-only é feita nas
 * rotas de API (requireOwner). Nenhum dado é persistido aqui.
 */

export interface PaymentEventRow {
  target_type: string;
  target_id: string;
  event_type: "approved" | "refunded" | "chargeback";
  amount: number;
  occurred_at: string;
}

export interface PartnerRevenueSummary {
  approved: number;
  refunded: number;
  chargeback: number;
  net: number;
}

export interface OwnerFinancePartnerRow {
  partner_id: string;
  partner_name: string;
  plan_name: string;
  monthly_value: number;
  status: string;
  next_period_end: string | null;
  approved: number;
  refunded: number;
  chargeback: number;
  net: number;
}

export interface OwnerFinance {
  period: string;
  totalRevenue: number;
  partnerRows: OwnerFinancePartnerRow[];
}

export interface OwnerFinanceInput {
  period: string;
  subscriptions: Array<{
    id: string;
    partner_id: string;
    plan_id: string;
    status: string;
    current_period_end: string | null;
  }>;
  plans: Array<{ id: string; name: string; price_monthly: number }>;
  partners: Array<{ id: string; full_name: string }>;
  events: PaymentEventRow[];
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function emptySummary(): PartnerRevenueSummary {
  return { approved: 0, refunded: 0, chargeback: 0, net: 0 };
}

/**
 * Agrega os eventos de pagamento de UMA assinatura de parceiro.
 * Aprovado − estornos − chargebacks = valor líquido recebido.
 */
export function sumPartnerSubscriptionRevenue(
  events: PaymentEventRow[]
): PartnerRevenueSummary {
  const summary = emptySummary();
  for (const event of events) {
    if (event.target_type !== "partner_subscription") continue;
    const amount = toNumber(event.amount);
    if (event.event_type === "approved") summary.approved += amount;
    else if (event.event_type === "refunded") summary.refunded += amount;
    else if (event.event_type === "chargeback") summary.chargeback += amount;
  }
  summary.approved = round2(summary.approved);
  summary.refunded = round2(summary.refunded);
  summary.chargeback = round2(summary.chargeback);
  summary.net = round2(summary.approved - summary.refunded - summary.chargeback);
  return summary;
}

/**
 * Monta o painel financeiro do dono: uma linha por assinatura de parceiro
 * com o valor individual e o recebido líquido no período.
 */
export function buildOwnerFinance(input: OwnerFinanceInput): OwnerFinance {
  const planById = new Map(input.plans.map((p) => [p.id, p]));
  const partnerById = new Map(input.partners.map((p) => [p.id, p]));

  const eventsBySubscription = new Map<string, PaymentEventRow[]>();
  for (const event of input.events) {
    if (event.target_type !== "partner_subscription") continue;
    const list = eventsBySubscription.get(event.target_id);
    if (list) list.push(event);
    else eventsBySubscription.set(event.target_id, [event]);
  }

  const partnerRows: OwnerFinancePartnerRow[] = input.subscriptions.map((sub) => {
    const plan = planById.get(sub.plan_id);
    const partner = partnerById.get(sub.partner_id);
    const summary = sumPartnerSubscriptionRevenue(
      eventsBySubscription.get(sub.id) ?? []
    );
    return {
      partner_id: sub.partner_id,
      partner_name: partner?.full_name ?? "Parceiro desconhecido",
      plan_name: plan?.name ?? "Sem plano",
      monthly_value: round2(toNumber(plan?.price_monthly)),
      status: sub.status,
      next_period_end: sub.current_period_end,
      ...summary,
    };
  });

  const totalRevenue = round2(
    partnerRows.reduce((sum, row) => sum + row.net, 0)
  );

  return { period: input.period, totalRevenue, partnerRows };
}
