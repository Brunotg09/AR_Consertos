"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  CheckCheck,
  Clock,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

/**
 * Sino de notificações do admin (agendamentos de pedidos).
 * Montado em app/private/layout.tsx — aparece em todas as páginas do painel.
 */
export default function NotificationsBell() {
  const [aberto, setAberto] = useState(false);
  const router = useRouter();
  const { lista, naoLidas, carregando, marcarComoLido, marcarTodasComoLidas } =
    useScheduleNotifications();

  const abrirItem = async (item: LembreteNotificacao) => {
    await marcarComoLido(item.id);
    setAberto(false);
    router.push(`/private/pedidos?pedido=${item.order_id}`);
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

                return (
                  <button
                    key={item.id}
                    onClick={() => abrirItem(item)}
                    className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-all ${
                      naoLido
                        ? "border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.07]"
                        : "border-white/[0.04] bg-transparent opacity-60 hover:opacity-100"
                    }`}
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
                      <span className="mt-1 block text-[11px] text-white/30">
                        {format(parseISO(item.due_date), "dd/MM/yyyy", {
                          locale: ptBR,
                        })}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <DialogFooter className="border-t border-white/[0.06] pt-3">
            <button
              onClick={marcarTodasComoLidas}
              disabled={naoLidas === 0}
              className="flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm text-white/70 transition-all hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CheckCheck className="h-4 w-4" />
              Marcar todas como lidas
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
