"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { supabase, withTimeout } from "@/lib/supabase";

export interface PartnerOffer {
  id: string;
  client_name: string;
  client_phone: string | null;
  address: string;
  scheduled_date: string | null;
  category: string;
  service_type: string | null;
  commission_percentage: number;
  total: number | null;
  offer_expires_at: string;
  created_at: string;
  order_id: string | null;
  order_item_id: number | null;
  item_name: string | null;
  item_description: string | null;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** Resultado da tentativa de aceitar uma oferta. */
export interface AcceptOfferResult {
  ok: boolean;
  /** Mensagem real retornada pelo banco quando ok === false. */
  error?: string;
}

/**
 * Ofertas disponíveis para o parceiro logado (modo corrida).
 */
export function usePartnerOffers() {
  const [offers, setOffers] = useState<PartnerOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);

  const fetchOffers = useCallback(async () => {
    try {
      const { data, error } = await withTimeout(
        () => supabase.rpc("get_partner_offers"),
        5000,
        { data: null, error: null }
      );
      if (error) throw error;
      if (mountedRef.current) setOffers((data as PartnerOffer[]) || []);
    } catch {
      if (mountedRef.current) setOffers([]);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    fetchOffers();
    return () => {
      mountedRef.current = false;
    };
  }, [fetchOffers]);

  /**
   * Aceita a oferta.
   * Retorna { ok: true } quando aceita, ou { ok: false, error } com a
   * mensagem REAL vinda do banco (em vez de um erro genérico).
   */
  const acceptOffer = useCallback(
    async (serviceOrderId: string): Promise<AcceptOfferResult> => {
      const { data, error } = await withTimeout(
        () => supabase.rpc("accept_service_offer", { p_service_order_id: serviceOrderId }),
        8000,
        { data: null, error: new Error("Tempo esgotado ao aceitar a oferta") }
      );
      if (error) {
        return {
          ok: false,
          error: error.message || "Não foi possível aceitar esta oferta",
        };
      }
      if (data !== true) {
        // A RPC retorna false: oferta expirada, já aceita ou não é mais sua.
        return {
          ok: false,
          error: "Esta oferta já foi aceita por outro parceiro ou expirou",
        };
      }
      setOffers((prev) => prev.filter((o) => o.id !== serviceOrderId));
      // Avisa o resto da app (layout/badges) para recarregar as ofertas
      window.dispatchEvent(new CustomEvent("partner-offers-changed"));
      // Push best-effort para admins
      fetch("/api/notifications/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "offer_accepted", serviceOrderId }),
      }).catch(() => null);
      return { ok: true };
    },
    []
  );

  return { offers, loading, acceptOffer, refresh: fetchOffers };
}
