"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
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

/**
 * Quem é o pedido de trás da notificação — sem isso o lembrete diz só
 * "agendamento de VENTILADOR" e não dá pra saber de quem é.
 */
export interface ContextoPedido {
  nome: string | null;
  total: number | null;
  status: string | null;
}

export type ContextoPedidos = Record<string, ContextoPedido>;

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
 * Uma notificação removida fica "silenciada" para AQUELE tipo de lembrete.
 * Se a data mudar e o lembrete mudar de tipo, a chave não casa e ele volta.
 */
const chaveDescarte = (n: { order_item_id: number; kind: string }) =>
  `${n.order_item_id}|${n.kind}`;

async function carregarDescartes(userId: string): Promise<string[]> {
  try {
    const { data, error } = await withTimeout(
      () =>
        supabase
          .from("schedule_dismissals")
          .select("order_item_id, kind")
          .eq("user_id", userId)
          .limit(2000),
      8000,
      { data: [], error: null }
    );
    if (error) throw error;
    const linhas =
      ((data as unknown) as { order_item_id: number; kind: string }[]) || [];
    return linhas.map(chaveDescarte);
  } catch {
    // Migration ainda não aplicada (ou sem rede): nada é silenciado.
    return [];
  }
}

async function carregarContexto(
  linhas: LembreteNotificacao[]
): Promise<ContextoPedidos> {
  const ids = Array.from(new Set(linhas.map((n) => n.order_id)));
  if (ids.length === 0) return {};

  try {
    const { data, error } = await withTimeout(
      () =>
        supabase
          .from("orders")
          .select("id, total, status, cliente:clientes(nome)")
          .in("id", ids),
      8000,
      { data: [], error: null }
    );
    if (error) throw error;

    const mapa: ContextoPedidos = {};
    const pedidos =
      ((data as unknown) as {
        id: string;
        total: number | null;
        status: string | null;
        cliente: { nome: string | null } | null;
      }[]) || [];

    for (const pedido of pedidos) {
      mapa[pedido.id] = {
        nome: pedido.cliente?.nome ?? null,
        total: pedido.total ?? null,
        status: pedido.status ?? null,
      };
    }
    return mapa;
  } catch {
    // Contexto é enfeite: a notificação continua funcionando sem ele.
    return {};
  }
}

/**
 * Central de notificações in-app do admin (sino).
 *
 * Ao montar roda `sync_schedule_notifications()` — rede de segurança para
 * quando o cron diário não está ativo — e então carrega as linhas do usuário.
 * O RLS (`is_admin()`) já garante que cada admin vê só as suas.
 *
 * Remoção: a tabela de lembretes é materializada e a sync a recria, então
 * "apagar" aqui é gravar em `schedule_dismissals` (fora da tabela
 * materializada) e esconder a linha — não um DELETE.
 */
export function useScheduleNotifications() {
  const { user } = useAuth();
  const [todos, setTodos] = useState<LembreteNotificacao[]>([]);
  const [descartes, setDescartes] = useState<string[]>([]);
  const [contexto, setContexto] = useState<ContextoPedidos>({});
  const [carregando, setCarregando] = useState(true);
  const mountedRef = useRef(true);

  const carregar = useCallback(async () => {
    if (!user) {
      setTodos([]);
      setDescartes([]);
      setContexto({});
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

      const linhas = ((data as unknown) as LembreteNotificacao[]) || [];
      const [chaves, ctx] = await Promise.all([
        carregarDescartes(user.id),
        carregarContexto(linhas),
      ]);

      if (mountedRef.current) {
        setTodos(linhas);
        setDescartes(chaves);
        setContexto(ctx);
      }
    } catch {
      if (mountedRef.current) setTodos([]);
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
      setTodos([]);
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
      const anterior = todos;
      if (mountedRef.current) {
        setTodos((prev) =>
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
        setTodos(anterior);
      }
    },
    [todos]
  );

  const marcarTodasComoLidas = useCallback(async () => {
    if (!user) return;
    const anterior = todos;
    const agora = new Date().toISOString();

    if (mountedRef.current) {
      setTodos((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? agora })));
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

    if (error && mountedRef.current) setTodos(anterior);
  }, [user, todos]);

  /**
   * Silencia UM lembrete: grava o descarte e já marca a linha como lida +
   * push enviado, para o cron diário não mandar o mesmo aviso para o celular.
   * Retorna false se não der certo (aí ele volta a aparecer).
   */
  const remover = useCallback(
    async (n: LembreteNotificacao): Promise<boolean> => {
      if (!user) return false;

      const chave = chaveDescarte(n);
      const chavesAnteriores = descartes;
      const agora = new Date().toISOString();

      if (mountedRef.current) {
        setDescartes((prev) => (prev.includes(chave) ? prev : [...prev, chave]));
      }

      const [descarte, leitura] = await Promise.all([
        withTimeout(
          () =>
            supabase.from("schedule_dismissals").upsert(
              {
                user_id: user.id,
                order_item_id: n.order_item_id,
                kind: n.kind,
              },
              {
                onConflict: "user_id,order_item_id,kind",
                ignoreDuplicates: true,
              }
            ),
          8000,
          { error: null }
        ),
        withTimeout(
          () =>
            supabase
              .from("schedule_notifications")
              .update({ read_at: agora, push_sent_at: agora })
              .eq("id", n.id),
          8000,
          { error: null }
        ),
      ]);

      if ((descarte.error || leitura.error) && mountedRef.current) {
        setDescartes(chavesAnteriores);
        return false;
      }
      return true;
    },
    [user, descartes]
  );

  /** Silencia todas as notificações visíveis de uma vez. */
  const removerTodas = useCallback(async (): Promise<boolean> => {
    if (!user) return false;

    const visiveis = todos.filter((n) => !descartes.includes(chaveDescarte(n)));
    if (visiveis.length === 0) return true;

    const chavesAnteriores = descartes;
    const chaves = visiveis.map(chaveDescarte);
    const agora = new Date().toISOString();

    if (mountedRef.current) {
      setDescartes((prev) => Array.from(new Set(prev.concat(chaves))));
    }

    const [descartesRes, leitura] = await Promise.all([
      withTimeout(
        () =>
          supabase.from("schedule_dismissals").upsert(
            visiveis.map((n) => ({
              user_id: user.id,
              order_item_id: n.order_item_id,
              kind: n.kind,
            })),
            { onConflict: "user_id,order_item_id,kind", ignoreDuplicates: true }
          ),
        8000,
        { error: null }
      ),
      withTimeout(
        () =>
          supabase
            .from("schedule_notifications")
            .update({ read_at: agora, push_sent_at: agora })
            .eq("user_id", user.id),
        8000,
        { error: null }
      ),
    ]);

    if ((descartesRes.error || leitura.error) && mountedRef.current) {
      setDescartes(chavesAnteriores);
      return false;
    }
    return true;
  }, [user, todos, descartes]);

  // Só o que ninguém silenciou chega na tela (e no badge).
  const lista = useMemo(
    () =>
      todos
        .filter((n) => !descartes.includes(chaveDescarte(n)))
        .sort(porUrgencia),
    [todos, descartes]
  );

  const naoLidas = lista.filter((n) => !n.read_at).length;

  return {
    lista,
    contexto,
    naoLidas,
    carregando,
    marcarComoLido,
    marcarTodasComoLidas,
    remover,
    removerTodas,
    recarregar: carregar,
  };
}
