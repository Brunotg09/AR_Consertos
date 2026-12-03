"use client";

import { useCallback, useEffect, useState } from "react";
import type { OwnerFinance } from "@/lib/owner-finance";
import type { OwnerStats } from "@/lib/owner-dashboard";
import type { OwnerHealth } from "@/lib/owner-health";
import type { SystemEventRow } from "@/lib/system-event-store";

/**
 * Carrega os dados da central do dono (APIs owner-only).
 * Falha parcial é preservada: se uma chamada cair, as demais continuam
 * exibidas e `error` descreve o que falhou.
 */

export interface OwnerOverview {
  stats: OwnerStats;
  finance: OwnerFinance;
  generatedAt: string;
}

export interface OwnerPainelData {
  overview: OwnerOverview | null;
  health: OwnerHealth | null;
  events: SystemEventRow[];
}

export interface UseOwnerPainelResult {
  loading: boolean;
  error: string | null;
  data: OwnerPainelData;
  refresh: () => Promise<void>;
  loadFinance: (period?: string) => Promise<void>;
  setEvents: React.Dispatch<React.SetStateAction<SystemEventRow[]>>;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Falha ao carregar (${res.status})`);
  }
  return (await res.json()) as T;
}

export function useOwnerPainel(): UseOwnerPainelResult {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<OwnerPainelData>({
    overview: null,
    health: null,
    events: [],
  });

  const load = useCallback(async () => {
    const failures: string[] = [];

    const [overview, health, events] = await Promise.allSettled([
      getJson<OwnerOverview>("/api/admin/owner/overview"),
      getJson<OwnerHealth>("/api/admin/owner/health"),
      getJson<{ events: SystemEventRow[] }>("/api/admin/owner/events?limit=100"),
    ]);

    if (overview.status === "fulfilled") {
      setData((prev) => ({ ...prev, overview: overview.value }));
    } else {
      failures.push("visão geral");
    }

    if (health.status === "fulfilled") {
      setData((prev) => ({ ...prev, health: health.value }));
    } else {
      failures.push("integrações");
    }

    if (events.status === "fulfilled") {
      setData((prev) => ({ ...prev, events: events.value.events }));
    } else {
      failures.push("eventos");
    }

    setError(
      failures.length > 0 ? `Falha ao carregar: ${failures.join(", ")}` : null
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await load();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const setEvents = useCallback(
    (updater: React.SetStateAction<SystemEventRow[]>) => {
      setData((prev) => {
        const next =
          typeof updater === "function" ? updater(prev.events) : updater;
        return { ...prev, events: next };
      });
    },
    []
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    await load();
    setLoading(false);
  }, [load]);

  const loadFinance = useCallback(async (period?: string) => {
    try {
      const suffix = period ? `?period=${encodeURIComponent(period)}` : "";
      const finance = await getJson<OwnerFinance>(`/api/admin/owner/finance${suffix}`);
      setData((prev) => ({
        ...prev,
        overview: prev.overview ? { ...prev.overview, finance } : null,
      }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao carregar o financeiro");
    }
  }, []);

  return { loading, error, data, refresh, loadFinance, setEvents };
}
