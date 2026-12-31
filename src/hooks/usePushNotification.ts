"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "./useAuth";

/**
 * Hook de push notifications (in-app via service worker).
 * Salva a subscription no browser e registra em push_subscriptions.
 */
export function usePushNotification() {
  const { user } = useAuth();
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setSupported("Notification" in window);
    if ("Notification" in window) {
      setPermission(Notification.permission);
    }
  }, []);

  const requestPermission = useCallback(async () => {
    if (!("Notification" in window)) return false;
    const result = await Notification.requestPermission();
    setPermission(result);
    return result === "granted";
  }, []);

  const register = useCallback(async () => {
    if (!user || !("Notification" in window) || Notification.permission !== "granted") {
      return;
    }
    try {
      if ("serviceWorker" in navigator) {
        // SW dedicado para push (sem precache → ativa rápido)
        const reg = await navigator.serviceWorker.register("/push-sw.js", {
          scope: "/push-notifications",
        });

        // Aguarda ativação com timeout (best-effort)
        await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);

        const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";
        let applicationServerKey: BufferSource | undefined;
        if (vapidKey) {
          const padding = "=".repeat((4 - (vapidKey.length % 4)) % 4);
          const base64 = (vapidKey + padding).replace(/-/g, "+").replace(/_/g, "/");
          const rawData = window.atob(base64);
          const outputArray = new Uint8Array(rawData.length);
          for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
          applicationServerKey = outputArray as unknown as BufferSource;
        }

        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
        const json = sub.toJSON();
        const token = JSON.stringify(json);
        if (json.endpoint) {
          await supabase.from("push_subscriptions").upsert(
            {
              user_id: user.id,
              token,
              subscription: json,
              platform: "web",
              updated_at: new Date().toISOString(),
              last_used_at: new Date().toISOString(),
            },
            { onConflict: "user_id,token" }
          );
        }
      }
    } catch {
      // push é best-effort; falha silenciosa
    }
  }, [user]);

  useEffect(() => {
    if (user && permission === "granted") {
      register();
    }
  }, [user, permission, register]);

  return { supported, permission, requestPermission, register };
}
