/**
 * Regras de agendamento de pedidos.
 *
 * Funções puras: sem React, sem Supabase, sem estado. É o único lugar que
 * conhece as regras de data — a página de Pedidos e o hook de notificações
 * importam daqui para não divergirem.
 *
 * Fuso: os dois lados (este arquivo e a RPC `sync_schedule_notifications`)
 * calculam o dia em America/Sao_Paulo, nunca no fuso local do navegador.
 * Ver "Decisão de fuso" em docs/superpowers/plans/2026-10-25-agendamento-notificacoes.md
 */

export type LembreteKind = "atrasado" | "hoje" | "proxima_semana";
export type SituacaoSelo = "atrasado" | "hoje" | "atencao" | "normal";

const FUSO_AGENDAMENTO = "America/Sao_Paulo";

/** Date-only (o formato que os inputs <input type="date"> produzem). */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const formatadorDia = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO_AGENDAMENTO,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Data de um Date já convertido para America/Sao_Paulo, em YYYY-MM-DD. */
function diaDe(data: Date): string {
  const partes = formatadorDia.formatToParts(data);
  const ano = partes.find((p) => p.type === "year")?.value ?? "";
  const mes = partes.find((p) => p.type === "month")?.value ?? "";
  const dia = partes.find((p) => p.type === "day")?.value ?? "";
  return `${ano}-${mes}-${dia}`;
}

/**
 * Dia (YYYY-MM-DD) de um valor de data, em America/Sao_Paulo.
 *
 * String date-only é devolvida como está: ela já é a data pretendida.
 * NUNCA faça `new Date("2026-11-01").getDate()` — o ES parseia date-only
 * como meia-noite UTC e, em UTC-3, isso devolve o dia anterior.
 */
export function dataSP(valor: string | null | undefined): string | null {
  if (!valor) return null;
  if (DATE_ONLY.test(valor)) return valor;
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) return null;
  return diaDe(data);
}

/**
 * Converte um date-only vindo do formulário em um timestamp sem ambiguidade:
 * meio-dia fixo em São Paulo (`-03:00` — o Brasil não tem horário de verão
 * desde 2019). Meio-dia em SP é o mesmo dia em UTC e em SP, então JS e
 * Postgres enxergam a mesma data independentemente do fuso de quem gravou.
 */
export function dataParaISO(dataApenas: string): string {
  if (!DATE_ONLY.test(dataApenas)) throw new Error("Data inválida");
  return `${dataApenas}T12:00:00-03:00`;
}

/** Menor `scheduled_date` entre os itens do pedido, devolvida como foi gravada. */
export function dataAgendamento(items: { scheduled_date: string | null }[]): string | null {
  let menor: string | null = null;
  let menorTs = Infinity;

  for (const item of items) {
    const valor = item.scheduled_date;
    if (!valor) continue;
    const ts = new Date(valor).getTime();
    if (Number.isNaN(ts)) continue;
    // Comparação por timestamp bruto: diasAte arredondaria e empataria
    // dois itens do mesmo dia.
    if (ts < menorTs) {
      menorTs = ts;
      menor = valor;
    }
  }

  return menor;
}

/**
 * Dias de calendário até a data (negativo se já passou).
 * `null` quando não há data.
 */
export function diasAte(dataISO: string | null, hoje: Date = new Date()): number | null {
  const alvo = dataSP(dataISO);
  const referencia = diaDe(hoje);
  if (!alvo) return null;

  return Math.round(
    (Date.parse(`${alvo}T00:00:00Z`) - Date.parse(`${referencia}T00:00:00Z`)) / 86_400_000
  );
}

/**
 * Regra dos 30 dias: agendamento a mais de 30 dias fica de fora do filtro
 * "Geral" (e dos demais), aparecendo só no filtro "Agendamento".
 * Pedido sem data nunca é escondido.
 */
export function estaOcultoDoGeral(dataISO: string | null, hoje: Date = new Date()): boolean {
  const dias = diasAte(dataISO, hoje);
  if (dias === null) return false;
  return dias > 30;
}

/** Janela de lembrete do item: mutuamente exclusivas, `null` fora da janela. */
export function kindDoLembrete(dataISO: string | null, hoje: Date = new Date()): LembreteKind | null {
  const dias = diasAte(dataISO, hoje);
  if (dias === null) return null;
  if (dias < 0) return "atrasado";
  if (dias === 0) return "hoje";
  if (dias <= 7) return "proxima_semana";
  return null;
}

/** Cor do selo de data no cartão do pedido. */
export function situacaoDoSelo(dataISO: string | null, hoje: Date = new Date()): SituacaoSelo | null {
  const dias = diasAte(dataISO, hoje);
  if (dias === null) return null;
  if (dias < 0) return "atrasado";
  if (dias === 0) return "hoje";
  if (dias <= 7) return "atencao";
  return "normal";
}
