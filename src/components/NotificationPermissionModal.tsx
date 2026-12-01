"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Bell, BellRing, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { registerPushNotification } from "@/utils/pushNotifications";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Modal que pede a permissão de Push Notifications.
 *
 * Sem isto, o navegador fica eternamente em `permission = "default"` e o
 * teste de push encontra `sent: 0` (nenhum dispositivo "permitiu").
 * Fluxo: só aparece para usuário logado, nas rotas /historico, /private
 * e /parceiro (nunca na home), com suporte real a push
 * (Notification + serviceWorker + PushManager), permissão pendente e sem
 * recusa/ativação recente gravada no localStorage. Ao ativar, reutiliza
 * registerPushNotification() (SW /push-sw.js + VAPID + upsert em
 * push_subscriptions).
 *
 * Com permissão já concedida, NÃO abre modal: faz só a reinscrição
 * silenciosa (1x/dia), que é o que devolve a subscription ao aparelho
 * que tinha sido sobrescrito pelo outro dispositivo.
 */

const STORAGE_KEY = "ar_consertos_push_prompt";
/** Quem recusou volta a ser perguntado apenas depois disso (evita encher o saco). */
const REASK_AFTER_DAYS = 14;
/** Espera antes de abrir, para não competir com o primeiro paint nem com o CookieBanner. */
const SHOW_DELAY_MS = 6000;
/** Chave da reinscrição silenciosa (1 vez por dia por aparelho). */
const SYNC_KEY = "ar_consertos_push_sync_at";
const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Onde o pedido pode aparecer: histórico do cliente, painel admin e área
 * do parceiro. NÃO aparece na home nem nas páginas públicas.
 */
function routeAllowsPrompt(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname === "/historico" ||
    pathname.startsWith("/historico/") ||
    pathname.startsWith("/private") ||
    pathname.startsWith("/parceiro")
  );
}

type PromptState = { state: "granted" | "dismissed"; at: string };

function readState(): PromptState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PromptState;
    return parsed && typeof parsed.state === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function writeState(state: PromptState["state"]) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ state, at: new Date().toISOString() })
    );
  } catch {
    // localStorage indisponível (modo privado): segue sem insistir
  }
}

/** Pode perguntar? Só com suporte real a push, permissão pendente e sem resposta recente. */
function canPrompt(): boolean {
  if (typeof window === "undefined") return false;
  if (
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return false;
  }
  // granted → já está ativo; denied → o navegador nunca mais volta a perguntar
  if (Notification.permission !== "default") return false;

  const stored = readState();
  if (!stored) return true;
  if (stored.state === "granted") return false;

  const at = Date.parse(stored.at);
  if (Number.isNaN(at)) return true;
  return Date.now() - at > REASK_AFTER_DAYS * 24 * 60 * 60 * 1000;
}

export function NotificationPermissionModal() {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const allowed = routeAllowsPrompt(pathname);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const scheduledRef = useRef(false);

  const { settings } = useSeasonalTheme();
  const primary = settings?.primary_color || "#C9A84C";
  const accent = settings?.accent_color || "#E30613";
  const textColor = "var(--brand-text-color)";
  const mutedColor = "rgba(var(--brand-text-color-rgb), 0.5)";

  // Aguarda a sessão resolver: visitante não vê o prompt (não há onde salvar)
  useEffect(() => {
    if (!allowed || loading || !user || scheduledRef.current) return;
    if (!canPrompt()) return;

    scheduledRef.current = true;
    const timer = setTimeout(() => setOpen(true), SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [allowed, loading, user]);

  // Permissão já concedida (celular/PC que ativou antes): garante a
  // subscription no banco SEM abrir modal. É o que recupera o aparelho
  // cuja linha foi sobrescrita pelo outro dispositivo. No máximo 1x/dia.
  useEffect(() => {
    if (!allowed || loading || !user) return;
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;

    try {
      const last = Number(localStorage.getItem(SYNC_KEY) || 0);
      if (Date.now() - last < SYNC_INTERVAL_MS) return;
      localStorage.setItem(SYNC_KEY, String(Date.now()));
    } catch {
      // sem localStorage: sincroniza mesmo assim (1 upsert, barato)
    }

    registerPushNotification().then((ok) => {
      if (!ok) {
        // falhou → libera para tentar de novo na próxima visita
        try {
          localStorage.removeItem(SYNC_KEY);
        } catch {
          /* ignora */
        }
      }
    });
  }, [allowed, loading, user]);

  async function handleEnable() {
    setSubmitting(true);
    try {
      const ok = await registerPushNotification();

      if (ok) {
        writeState("granted");
        setOpen(false);
        toast.success("Notificações ativadas!", {
          description:
            "Você receberá alertas de OS, chat e visitas neste dispositivo.",
        });
        return;
      }

      if (Notification.permission === "denied") {
        writeState("dismissed");
        setOpen(false);
        toast.error("Notificações bloqueadas", {
          description:
            "Libere o acesso nas configurações do navegador para ativar.",
        });
        return;
      }

      // Usuário fechou o prompt do navegador sem decidir: não grava nada,
      // para que o modal possa voltar a aparecer numa próxima visita.
      setOpen(false);
    } finally {
      setSubmitting(false);
    }
  }

  function handleDismiss() {
    writeState("dismissed");
    setOpen(false);
  }

  if (!allowed || loading || !user) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleDismiss();
      }}
    >
      <DialogContent className="max-w-sm border-2 sm:rounded-2xl"
        style={{ borderColor: `${primary}66` }}
      >
        <DialogHeader className="space-y-3 border-none pb-0">
          <div
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
            style={{
              background: `linear-gradient(135deg, ${primary} 0%, ${accent} 100%)`,
            }}
          >
            <BellRing className="h-7 w-7 text-white" aria-hidden />
          </div>
          <DialogTitle
            className="text-center text-lg font-black tracking-tight"
            style={{ color: textColor }}
          >
            Ativar notificações?
          </DialogTitle>
          <DialogDescription
            className="text-center text-sm leading-relaxed"
            style={{ color: mutedColor }}
          >
            Receba um aviso na hora quando um cliente aceitar sua ordem de
            serviço, chegar uma mensagem no chat ou for a hora da visita. Você
            pode desativar quando quiser nas configurações do navegador.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={handleDismiss}
            className="w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition-opacity hover:opacity-80 sm:w-auto"
            style={{ borderColor: mutedColor, color: textColor }}
          >
            Agora não
          </button>
          <button
            type="button"
            onClick={handleEnable}
            disabled={submitting}
            className="w-full rounded-xl px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-60 sm:w-auto"
            style={{
              background: `linear-gradient(135deg, ${primary} 0%, #e6c560 50%, ${primary} 100%)`,
            }}
          >
            <span className="inline-flex items-center justify-center gap-2">
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Ativando…
                </>
              ) : (
                <>
                  <Bell className="h-4 w-4" aria-hidden />
                  Ativar agora
                </>
              )}
            </span>
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
