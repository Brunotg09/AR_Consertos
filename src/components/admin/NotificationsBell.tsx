"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  CheckCheck,
  Clock,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { registerPushNotification } from "@/utils/pushNotifications";
import {
  useScheduleNotifications,
  type LembreteNotificacao,
} from "@/hooks/useScheduleNotifications";
import type { LembreteKind } from "@/lib/agendamento";

const CONFIG: Record<
  LembreteKind,
  {
    icone: React.ComponentType<{ className?: string }>;
    caixa: string;
    etiqueta: string;
  }
> = {
  atrasado: {
    icone: AlertTriangle,
    caixa: "bg-[#E30613]/15 text-[#E30613]",
    etiqueta: "Atrasado",
  },
  hoje: {
    icone: CalendarClock,
    caixa: "bg-[#E30613]/15 text-[#E30613]",
    etiqueta: "Hoje",
  },
  proxima_semana: {
    icone: Clock,
    caixa: "bg-yellow-500/15 text-yellow-400",
    etiqueta: "Em breve",
  },
};

const STATUS_LABEL: Record<string, string> = {
  pendente: "Pendente",
  orcamento_enviado: "Orçamento Enviado",
  em_andamento: "Em Andamento",
  pronto: "Pronto",
  entregue: "Entregue",
  concluido: "Concluído",
  cancelado: "Cancelado",
};

const STATUS_FINALIZADO = ["concluido", "cancelado", "pronto", "entregue"];

const brl = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Sino de notificações do admin (agendamentos de pedidos).
 * Montado em app/private/layout.tsx — aparece em todas as páginas do painel.
 */
export default function NotificationsBell() {
  const [aberto, setAberto] = useState(false);
  const router = useRouter();
  const {
    lista,
    contexto,
    naoLidas,
    carregando,
    marcarComoLido,
    marcarTodasComoLidas,
    remover,
    removerTodas,
  } = useScheduleNotifications();

  /**
   * Abre o cartão do pedido na página de Pedidos.
   * O router.push cobre o caso de estarmos em outra página; o evento cobre o
   * caso de já estarmos em /private/pedidos, onde o ?pedido= do link não
   * re-dispara o efeito de expansão.
   */
  const abrirItem = async (item: LembreteNotificacao) => {
    await marcarComoLido(item.id);
    setAberto(false);
    router.push(`/private/pedidos?pedido=${item.order_id}`);
    window.dispatchEvent(
      new CustomEvent("abrir-pedido", { detail: item.order_id })
    );
  };

  const descartar = async (item: LembreteNotificacao) => {
    const ok = await remover(item);
    if (!ok) toast.error("Não foi possível remover a notificação");
  };

  const limparTudo = async () => {
    const ok = await removerTodas();
    if (!ok) toast.error("Não foi possível limpar as notificações");
  };

  return (
    <>
      <button
        onClick={() => setAberto(true)}
        className="mb-3 flex w-full items-center gap-3 rounded-xl bg-white/[0.02] px-4 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.06] hover:text-white"
        aria-label={`Notificações${naoLidas > 0 ? `, ${naoLidas} não lidas` : ""}`}
      >
        <Bell className="h-4 w-4" />
        <span>Notificações</span>
        {naoLidas > 0 && (
          <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-[#E30613] px-1.5 text-[10px] font-bold text-white">
            {naoLidas > 9 ? "9+" : naoLidas}
          </span>
        )}
      </button>

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="border-white/10 bg-[#0f0f0f] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-white">Notificações</DialogTitle>
            <DialogDescription className="text-white/50">
              Lembretes de agendamento dos seus pedidos
            </DialogDescription>
          </DialogHeader>

          {/* Banner de ativação de Web Push para celular */}
          {typeof window !== "undefined" && "Notification" in window && Notification.permission !== "granted" && (
            <div className="flex items-center justify-between rounded-xl bg-primary/10 border border-primary/20 p-3 text-xs">
              <span className="text-white/80">Receba estes alertas direto na tela do seu celular:</span>
              <button
                onClick={async () => {
                  const sub = await registerPushNotification();
                  if (sub) {
                    toast.success("Notificações push ativadas com sucesso!");
                  } else {
                    toast.error("Não foi possível ativar as notificações push.");
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-primary text-black font-semibold hover:bg-primary/90 transition-colors shrink-0 ml-2"
              >
                Ativar Push
              </button>
            </div>
          )}

          <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
            {carregando && lista.length === 0 ? (
              <div className="flex items-center justify-center py-8">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#E30613] border-t-transparent" />
              </div>
            ) : lista.length === 0 ? (
              <div className="py-10 text-center">
                <BellOff className="mx-auto mb-3 h-10 w-10 text-white/20" />
                <p className="text-sm text-white/50">
                  Nenhum lembrete por enquanto
                </p>
              </div>
            ) : (
              lista.map((item) => {
                const cfg = CONFIG[item.kind] || CONFIG.proxima_semana;
                const Icone = cfg.icone;
                const naoLido = !item.read_at;
                const ctx = contexto[item.order_id];
                const finalizado = !!ctx?.status &&
                  STATUS_FINALIZADO.includes(ctx.status);

                // #386E · Josefa vó · R$ 600,00 — senão não dá pra saber de quem é
                const identificacao = [
                  `#${item.order_id.slice(0, 4).toUpperCase()}`,
                  ctx?.nome || "sem cliente",
                  typeof ctx?.total === "number" ? brl(ctx.total) : null,
                ]
                  .filter(Boolean)
                  .join(" · ");

                return (
                  <div
                    key={item.id}
                    className={`flex items-start rounded-xl border transition-all ${
                      naoLido
                        ? "border-white/[0.08] bg-white/[0.04]"
                        : "border-white/[0.04] bg-transparent opacity-60"
                    }`}
                  >
                    <button
                      onClick={() => abrirItem(item)}
                      className="flex min-w-0 flex-1 items-start gap-3 p-3 text-left transition-colors hover:opacity-100"
                    >
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${cfg.caixa}`}
                        title={cfg.etiqueta}
                      >
                        <Icone className="h-4 w-4" />
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-white">
                            {item.title}
                          </span>
                          {naoLido && (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-[#E30613]" />
                          )}
                        </span>
                        <span className="mt-0.5 block text-xs text-white/50">
                          {item.body}
                        </span>
                        <span className="mt-1 block truncate text-[11px] text-white/40">
                          {identificacao}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-white/30">
                          <span>
                            {format(parseISO(item.due_date), "dd/MM/yyyy", {
                              locale: ptBR,
                            })}
                          </span>
                          {ctx?.status && (
                            <span
                              className={
                                finalizado
                                  ? "rounded border border-yellow-500/40 px-1 text-yellow-400"
                                  : "text-white/30"
                              }
                            >
                              {STATUS_LABEL[ctx.status] || ctx.status}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>

                    <button
                      onClick={() => descartar(item)}
                      aria-label="Remover esta notificação"
                      title="Remover esta notificação"
                      className="mr-3 mt-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 text-white/40 transition-all hover:border-white/25 hover:bg-white/[0.06] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <DialogFooter className="flex-wrap justify-between gap-2 border-t border-white/[0.06] pt-3 sm:justify-between">
            <button
              onClick={marcarTodasComoLidas}
              disabled={naoLidas === 0}
              className="flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm text-white/70 transition-all hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CheckCheck className="h-4 w-4" />
              Marcar todas como lidas
            </button>

            <button
              onClick={limparTudo}
              disabled={lista.length === 0}
              className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm text-white/50 transition-all hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <BellOff className="h-4 w-4" />
              Limpar todas
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
