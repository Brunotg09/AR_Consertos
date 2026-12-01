"use client";

import { useState } from "react";
import { Bell, CheckCircle, AlertTriangle, Loader2 } from "lucide-react";
import { registerPushNotification } from "@/utils/pushNotifications";

export function NotificationTestButton() {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const handleTest = async () => {
    setLoading(true);
    setStatus(null);

    if (typeof window === "undefined" || !("Notification" in window)) {
      alert("Seu navegador não suporta notificações.");
      setLoading(false);
      return;
    }

    try {
      // 1. Pedir permissão no navegador
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus("Permissão negada no navegador.");
        alert("Permissão para notificações foi negada. Permita nas configurações do navegador (ícone de cadeado na barra de endereço).");
        setLoading(false);
        return;
      }

      // 2. Registrar no Service Worker se disponível
      if ("serviceWorker" in navigator) {
        // Usa o SW dedicado (/push-sw.js). O /sw.js do workbox é gerado no build
        // e pode estar ausente/desatualizado -> nunca registrar o caminho antigo.
        const registration = await navigator.serviceWorker
          .register("/push-sw.js", { scope: "/push-notifications" })
          .catch(() => null);

        // Tentar registrar subscription no Supabase (se autenticado / VAPID ok)
        registerPushNotification().catch(() => null);

        if (registration && "showNotification" in registration) {
          await registration.showNotification("AR Consertos 🔧 (Teste PC)", {
            body: "Funciona perfeitamente no seu PC! Notificação recebida com sucesso.",
            icon: "/logo_ArConsertos.webp",
            badge: "/icons/icon-96x96.png",
            vibrate: [200, 100, 200],
            data: { url: "/" },
          });

          setStatus("Notificação enviada! Verifique o canto inferior direito do Windows.");
          setLoading(false);
          return;
        }
      }

      // Fallback nativo
      new Notification("AR Consertos 🔧 (Teste PC)", {
        body: "Funciona perfeitamente no seu PC! Notificação recebida com sucesso.",
        icon: "/logo_ArConsertos.webp",
      });

      setStatus("Notificação enviada! Verifique a tela.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus("Erro ao enviar: " + msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-6 left-6 z-[9999] flex flex-col items-start gap-2">
      <button
        onClick={handleTest}
        disabled={loading}
        className="flex items-center gap-2 rounded-full border border-amber-500/40 bg-black/80 px-4 py-2.5 text-xs font-bold text-amber-400 shadow-xl backdrop-blur-md transition-all hover:scale-105 hover:bg-black hover:text-amber-300"
        title="Botão de teste temporário de notificação no PC"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
        ) : (
          <Bell className="h-4 w-4 text-amber-400 animate-bounce" />
        )}
        <span>🧪 Testar Notificação no PC</span>
      </button>

      {status && (
        <div className="max-w-xs rounded-xl border border-white/10 bg-zinc-900/90 px-3 py-2 text-[11px] text-zinc-200 shadow-lg backdrop-blur">
          {status}
        </div>
      )}
    </div>
  );
}
