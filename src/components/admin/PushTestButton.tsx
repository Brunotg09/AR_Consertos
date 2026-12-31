"use client";

import { useState } from "react";
import { Bell, Loader2, CheckCircle, AlertTriangle, Smartphone, Terminal, X, ChevronDown } from "lucide-react";
import { toast } from "sonner";

/**
 * Templates disponíveis para teste
 */
const TEMPLATES = [
  { id: "test", label: "🧪 Teste simples", desc: "Notificação básica de teste" },
  { id: "new_order", label: "🛎️ Novo pedido", desc: "Cliente fez um pedido/agendamento" },
  { id: "service_offer_available", label: "🔔 Oferta disponível", desc: "Novo serviço para o parceiro" },
  { id: "offer_accepted", label: "✅ Oferta aceita", desc: "Parceiro aceitou uma oferta" },
  { id: "service_started", label: "🚗 Serviço iniciado", desc: "Técnico a caminho" },
  { id: "service_completed", label: "🎉 Serviço concluído", desc: "Serviço finalizado" },
  { id: "payment_received", label: "💰 Pagamento recebido", desc: "Pagamento confirmado" },
  { id: "chat_message", label: "💬 Mensagem no chat", desc: "Nova mensagem de cliente" },
  { id: "order_status", label: "📦 Status do pedido", desc: "Mudança de status" },
  { id: "schedule_reminder", label: "📅 Lembrete agendamento", desc: "Serviço agendado" },
  { id: "admin_alert", label: "🚨 Alerta interno", desc: "Alerta do painel admin" },
] as const;

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Registra o SW dedicado de push (/push-sw.js) e espera ativar.
 * NÃO usa navigator.serviceWorker.ready puro (fica pending para sempre em dev)
 */
async function setupServiceWorker(addLog: (msg: string) => void): Promise<ServiceWorkerRegistration | null> {
  try {
    // getRegistration() compara SCOPE, não URL do script — por isso buscamos
    // em getRegistrations() pelo scriptURL '/push-sw.js'.
    const regs = await navigator.serviceWorker.getRegistrations();
    const existing = regs.find((r) => {
      const url = r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || "";
      return url.includes("/push-sw.js");
    });
    if (existing) {
      addLog(`✅ SW push já registrado (active=${!!existing.active}, scope=${existing.scope})`);
      return existing;
    }

    addLog("📦 Registrando SW push (timeout 5s)...");
    const regPromise = navigator.serviceWorker.register("/push-sw.js", {
      scope: "/push-notifications",
    });
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("register timeout")), 5000)
    );
    const reg = await Promise.race([regPromise, timeout]);

    if (!reg.active) {
      addLog("⏳ Aguardando SW ativar...");
      const worker = reg.installing || reg.waiting;
      if (worker) {
        await new Promise<void>((resolve) => {
          const done = () => {
            if (worker.state === "activated" || worker.state === "redundant") {
              worker.removeEventListener("statechange", done);
              resolve();
            }
          };
          worker.addEventListener("statechange", done);
          done();
          setTimeout(() => {
            worker.removeEventListener("statechange", done);
            resolve();
          }, 5000);
        });
      }
    }

    addLog(`✅ SW push pronto (active=${!!reg.active})`);
    return reg;
  } catch (e: unknown) {
    addLog(`⚠️ SW falhou: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/**
 * Subscreve push com timeout — nunca trava
 */
async function subscribeToPush(reg: ServiceWorkerRegistration, addLog: (msg: string) => void) {
  try {
    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";
    const applicationServerKey = vapidKey
      ? (urlBase64ToUint8Array(vapidKey) as unknown as BufferSource)
      : undefined;

    const subPromise = reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
    const subTimeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("subscribe timeout")), 5000)
    );
    const sub = await Promise.race([subPromise, subTimeout]);
    const json = sub.toJSON();

    if (json.endpoint) {
      addLog("🔑 Subscription criada, salvando no Supabase...");
      const { supabase } = await import("@/lib/supabase");
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { error } = await supabase.from("push_subscriptions").upsert(
          {
            user_id: user.id,
            token: JSON.stringify(json),
            subscription: json,
            platform: "web",
            last_used_at: new Date().toISOString(),
          },
          { onConflict: "user_id,token" }
        );
        if (error) addLog(`⚠️ Erro ao salvar subscription: ${error.message}`);
        else addLog("✅ Subscription salva no banco");
      }
    } else {
      addLog("⚠️ Subscription sem endpoint");
    }
  } catch (e: unknown) {
    addLog(`⚠️ Falha no subscribe: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Botão de teste de push notification para TODOS os dispositivos de admin.
 * Todos os steps têm timeout — nada pode travar.
 */
export function PushTestButton() {
  const [loading, setLoading] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [selected, setSelected] = useState<string>("test");

  const addLog = (msg: string) => {
    const time = new Date().toLocaleTimeString("pt-BR", { hour12: false });
    setLogs((prev) => [...prev, `[${time}] ${msg}`]);
    console.log(`[PushTest] ${msg}`);
  };

  const currentTemplate = TEMPLATES.find((t) => t.id === selected) || TEMPLATES[0];

  const handleTest = async () => {
    setLoading(true);
    setLastResult(null);
    setLogs([]);
    addLog(`🚀 Iniciando teste: ${currentTemplate.label}`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    try {
      // 1. Registrar subscription neste dispositivo (com timeouts — nunca trava)
      if ("Notification" in window && Notification.permission === "granted" && "serviceWorker" in navigator) {
        const reg = await setupServiceWorker(addLog);
        if (reg) {
          await subscribeToPush(reg, addLog);
        }
      } else {
        addLog(
          `ℹ️ Push local não disponível: Notification=${!!("Notification" in window)}, permissão=${Notification.permission}, SW=${!!("serviceWorker" in navigator)}`
        );
      }

      // 2. Enviar push para TODOS os admins
      addLog("📤 Chamando API /api/notifications/push-test-admins...");
      const res = await fetch("/api/notifications/push-test-admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template: selected }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      addLog(`📥 Resposta HTTP: ${res.status} ${res.statusText}`);

      const text = await res.text();
      addLog(`📄 Body raw: ${text}`);

      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: "Resposta não é JSON válido", raw: text };
      }

      if (res.ok && data.ok) {
        const totalSubs = typeof data.totalSubscriptions === "number" ? data.totalSubscriptions : data.admins;
        const msg =
          data.sent > 0
            ? `✅ Enviado para ${data.sent}/${totalSubs} dispositivos (${data.adminsWithSubscription ?? "?"}/${data.admins} admins)`
            : "⚠️ Nenhum dispositivo com permissão de push encontrado";
        setLastResult(msg);
        addLog(`🎉 ${msg}`);

        if (Array.isArray(data.detail) && data.detail.length > 0) {
          for (const d of data.detail) {
            const stats =
              typeof d.subscriptions === "number"
                ? ` (${d.sent}/${d.subscriptions} enviados${d.deleted ? `, ${d.deleted} removidas` : ""})`
                : "";
            addLog(
              `   ${d.hasSubscription ? (d.sent > 0 ? "✅" : "⚠️") : "❌"} ${d.email} — ${
                d.hasSubscription ? `tem subscription${stats}` : "SEM subscription (precisa permitir notificações)"
              }`
            );
          }
        }

        if (Array.isArray(data.failures) && data.failures.length > 0) {
          addLog(`⚠️ Falhas (${data.failures.length}):`);
          for (const f of data.failures) {
            addLog(
              `   • ${f.email} [${f.subId}] ${f.host || "?"} HTTP ${f.statusCode ?? "?"}${f.deleted ? " (limpa do banco)" : ""}: ${f.error}`
            );
          }
        }

        toast.success(msg);
      } else {
        const errMsg = data.error || `Erro HTTP ${res.status}`;
        setLastResult(`❌ ${errMsg}`);
        addLog(`💥 ${errMsg}`);
        toast.error(errMsg);
      }
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const msg =
        err instanceof Error
          ? err.name === "AbortError"
            ? "⏱️ Timeout (20s)"
            : err.message
          : "Erro de conexão";
      setLastResult(`❌ ${msg}`);
      addLog(`💥 EXCEPTION: ${msg}`);
      toast.error(msg);
    } finally {
      setLoading(false);
      addLog("🏁 Fim do teste");
    }
  };

  return (
    <div className="mb-3">
      {/* Seletor de template */}
      <div className="mb-3">
        <button
          onClick={() => setShowTemplates(!showTemplates)}
          className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-2.5 text-left transition-all hover:bg-white/[0.04]"
        >
          <div className="flex-1">
            <div className="text-[9px] uppercase tracking-wider text-white/40">Tipo de notificação</div>
            <div className="text-xs font-bold text-white">{currentTemplate.label}</div>
          </div>
          <ChevronDown className={`h-4 w-4 text-white/40 transition-transform ${showTemplates ? "rotate-180" : ""}`} />
        </button>

        {showTemplates && (
          <div className="mt-1.5 overflow-hidden rounded-xl border border-white/10 bg-[#0a0a0a]">
            {TEMPLATES.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setSelected(t.id);
                  setShowTemplates(false);
                }}
                className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-white/[0.04] ${
                  selected === t.id ? "bg-[#E30613]/10" : ""
                } ${t.id !== TEMPLATES[0].id ? "border-t border-white/[0.05]" : ""}`}
              >
                <div>
                  <div className={`text-xs font-semibold ${selected === t.id ? "text-[#E30613]" : "text-white/80"}`}>
                    {t.label}
                  </div>
                  <div className="text-[10px] text-white/35">{t.desc}</div>
                </div>
                {selected === t.id && <span className="text-[#E30613]">✓</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Botão de teste */}
      <button
        onClick={handleTest}
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-bold text-amber-400 transition-all hover:bg-amber-500/20 disabled:opacity-50"
        title="Enviar notificação push para todos os dispositivos de admin"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
        <span>{loading ? "Enviando..." : "🧪 Testar Push (todos admins)"}</span>
      </button>

      {/* Toggle Logs */}
      <button
        onClick={() => setShowLogs(!showLogs)}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-1.5 text-[10px] font-medium text-white/50 transition-all hover:bg-white/[0.04]"
      >
        {showLogs ? <X className="h-3 w-3" /> : <Terminal className="h-3 w-3" />}
        <span>{showLogs ? "Ocultar Log" : "Mostrar Log"}</span>
        <span className="text-[9px] text-white/30">{logs.length} linhas</span>
      </button>

      {/* Log Panel */}
      {showLogs && logs.length > 0 && (
        <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-white/10 bg-black/50 p-3 font-mono text-[10px] text-green-300">
          {logs.map((line, i) => (
            <div key={i} className="border-t border-white/5 pt-1 first:border-0 first:pt-0">
              {line}
            </div>
          ))}
        </div>
      )}

      {lastResult && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-white/[0.03] px-3 py-2 text-[11px] text-zinc-400">
          {lastResult.includes("✅") ? (
            <CheckCircle className="mt-0.5 h-3 w-3 shrink-0 text-green-400" />
          ) : lastResult.includes("⚠️") || lastResult.includes("❌") ? (
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
          ) : (
            <Smartphone className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
          )}
          <span>{lastResult}</span>
        </div>
      )}

      {typeof Notification !== "undefined" && Notification.permission === "denied" && (
        <div className="mt-1.5 rounded-lg bg-red-500/10 px-3 py-1.5 text-[10px] text-red-400">
          ⚠️ Permissão de push negada neste dispositivo. Libere nas configurações do navegador.
        </div>
      )}
    </div>
  );
}
