// Utilitário para registro de Push Notifications PWA (AR Consertos)
import { supabase } from "@/lib/supabase";

const publicVapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";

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
 * Solicita permissão e registra o dispositivo para Push Notifications no Supabase.
 */
export async function registerPushNotification(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseClient?: any,
  userId?: string
): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return false;
  }

  const client = supabaseClient || supabase;

  let targetUserId = userId;
  if (!targetUserId) {
    const { data: { user } } = await client.auth.getUser();
    targetUserId = user?.id;
  }

  if (!targetUserId) {
    console.warn("[Push] Usuário não autenticado para vincular subscription.");
    return false;
  }

  if (!publicVapidKey) {
    console.warn("[Push] NEXT_PUBLIC_VAPID_PUBLIC_KEY não configurada.");
    return false;
  }

  try {
    // SW dedicado para push (sem precache → ativa rápido e com certeza)
    const registration = await navigator.serviceWorker.register("/push-sw.js", {
      scope: "/push-notifications",
    });

    // Timeout: se demorar, segue mesmo assim (best-effort)
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);

    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return false;
    }

    const applicationServerKey = urlBase64ToUint8Array(publicVapidKey) as unknown as BufferSource;

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });

    const subJson = subscription.toJSON();
    const tokenString = JSON.stringify(subJson);

    const row = {
      user_id: targetUserId,
      subscription: subJson,
      token: tokenString,
      platform: "web",
      updated_at: new Date().toISOString(),
      last_used_at: new Date().toISOString(),
    };

    // Chave composta: cada DISPOSITIVO tem sua linha (antes era 1 por
    // usuário — o celular inscrevia, o PC sobrescrevia e só um recebia).
    let { error } = await client
      .from("push_subscriptions")
      .upsert(row, { onConflict: "user_id,token" });

    if (error) {
      // Migration 20261201003000 ainda não aplicada: mantém funcionando
      // no modo antigo (1 por usuário) em vez de quebrar o registro.
      const fallback = await client
        .from("push_subscriptions")
        .upsert(row, { onConflict: "user_id" });
      error = fallback.error;
    }

    if (error) {
      console.error("[Push] Erro ao salvar inscrição no Supabase:", error);
      return false;
    }

    return true;
  } catch (err) {
    console.error("[Push] Erro ao registrar push notification:", err);
    return false;
  }
}
