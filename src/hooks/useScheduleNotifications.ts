"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { supabase, withTimeout } from "@/lib/supabase";
import { useAuth } from "./useAuth";
import type { LembreteKind } from "@/lib/agendamento";

export interface LembreteNotificacao {
  id: string;
  order_id: string;
  order_item_id: number;
  kind: LembreteKind;
  title: string;
  body: string;
  due_date: string;
  read_at: string | null;
  created_at: string;
}

/** Urgência exibida no modal: atrasado primeiro. */
const ORDEM: Record<LembreteKind, number> = {
  atrasado: 0,
  hoje: 1,
  proxima_semana: 2,
};

function porUrgencia(a: LembreteNotificacao, b: LembreteNotificacao) {
  return (
    (ORDEM[a.kind] ?? 9) - (ORDEM[b.kind] ?? 9) ||
    a.due_date.localeCompare(b.due_date)
  );
}

/**
 * Central de notificações in-app do admin (sino).
 *
 * Ao montar roda `sync_schedule_notifications()` — rede de segurança para
 * quando o cron diário não está ativo — e então carrega as linhas do usuário.
 * O RLS (`is_admin()`) já garante que cada admin vê só as suas.
 */
export function useScheduleNotifications() {
  const { user } = useAuth();
  const [lista, setLista] = useState<LembreteNotificacao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const mountedRef = useRef(true);

  const carregar = useCallback(async () => {
    if (!user) {
      setLista([]);
      setCarregando(false);
      return;
    }

    try {
      const { data, error } = await withTimeout(
        () =>
          supabase
            .from("schedule_notifications")
            .select(
              "id, order_id, order_item_id, kind, title, body, due_date, read_at, created_at"
            )
            .eq("user_id", user.id)
            .order("due_date", { ascending: true })
            .order("created_at", { ascending: true }),
        8000,
        { data: [], error: null }
      );

      if (error) throw error;
      if (mountedRef.current) {
        setLista(((data as unknown) as LembreteNotificacao[]) || []);
      }
    } catch {
      if (mountedRef.current) setLista([]);
    } finally {
      if (mountedRef.current) setCarregando(false);
    }
  }, [user]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setLista([]);
      setCarregando(false);
      return;
    }

    // Sincronização ao abrir o painel (não depende do cron).
    // Erro aqui nunca derruba a página: o carregamento roda de qualquer forma.
    (async () => {
      try {
        const { error } = await withTimeout(
          () => supabase.rpc("sync_schedule_notifications"),
          8000,
          { error: null }
        );
        if (error) console.warn("[lembretes] sync ao abrir:", error.message);
      } catch {
        // sem rede/RPC indisponível: seguir com os dados atuais
      } finally {
        carregar();
      }
    })();
  }, [user, carregar]);

  // Realtime: badge se atualiza sozinho quando o cron (ou outro admin) roda a sync
  const canalRef = useRef<string>(Math.random().toString(36).slice(2));

  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`schedule-notifs-${user.id}-${canalRef.current}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "schedule_notifications" },
        () => {
          if (mountedRef.current) carregar();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, carregar]);

  const marcarComoLido = useCallback(
    async (id: string) => {
      const anterior = lista;
      if (mountedRef.current) {
        setLista((prev) =>
          prev.map((n) =>
            n.id === id ? { ...n, read_at: new Date().toISOString() } : n
          )
        );
      }

      const { error } = await withTimeout(
        () =>
          supabase
            .from("schedule_notifications")
            .update({ read_at: new Date().toISOString() })
            .eq("id", id),
        8000,
        { error: null }
      );

      if (error && mountedRef.current) {
        // Reverte: não queremos sumir com um lembrete não lido de mentira
        setLista(anterior);
      }
    },
    [lista]
  );

  const marcarTodasComoLidas = useCallback(async () => {
    if (!user) return;
    const anterior = lista;
    const agora = new Date().toISOString();

    if (mountedRef.current) {
      setLista((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? agora })));
    }

    const { error } = await withTimeout(
      () =>
        supabase
          .from("schedule_notifications")
          .update({ read_at: agora })
          .eq("user_id", user.id)
          .is("read_at", null),
      8000,
      { error: null }
    );

    if (error && mountedRef.current) setLista(anterior);
  }, [user, lista]);

  const naoLidas = lista.filter((n) => !n.read_at).length;

  return {
    lista: [...lista].sort(porUrgencia),
    naoLidas,
    carregando,
    marcarComoLido,
    marcarTodasComoLidas,
    recarregar: carregar,
  };
}
