"use client";

import { useState } from "react";
import Link from "next/link";
import { Crown, X, ArrowRight, CheckCircle2 } from "lucide-react";
import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import { formatBRL } from "@/lib/partner-utils";

/**
 * Banner de plano exibido no topo do portal do parceiro.
 * - Básico: convida ao upgrade.
 * - Premium em promoção: informa o valor promocional e a data final.
 * - Cortesia/Premium cheio: não polui a tela.
 */
export function PartnerPlanBanner() {
  const { plan, subscription, isPromoActive, effectivePrice, isBasico, loading } =
    usePartnerPlan();
  const [dismissed, setDismissed] = useState(false);

  const dismiss = () => {
    setDismissed(true);
  };

  if (loading) return null;

  // Sem assinatura: convite ao Premium
  if (isBasico) {
    if (dismissed) return null;
    return (
      <div className="relative overflow-hidden rounded-2xl border border-[#C9A84C]/30 bg-gradient-to-r from-[#C9A84C]/15 via-[#C9A84C]/5 to-transparent p-4 sm:p-5">
        <button
          onClick={dismiss}
          className="absolute right-3 top-3 rounded-lg p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white"
          aria-label="Fechar aviso"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="flex flex-col gap-3 pr-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-xl bg-[#C9A84C]/15 p-2 text-[#C9A84C]">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">
                🎁 Um presente para você: ative o Premium e ganhe o 1º mês grátis!
              </p>
              <p className="mt-0.5 text-xs text-white/60">
                Hoje no Básico: 2 fichas, 1 afiliado por ficha.
                No Premium: fotos na OS, garantia em PDF, relatórios avançados, metas.
              </p>
            </div>
          </div>
          <Link
            href="/parceiro/planos"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90"
          >
            Ativar meu presente
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    );
  }

  // Premium em período promocional
  if (isPromoActive && plan.slug === "premium") {
    if (dismissed) return null;
    return (
      <div className="relative overflow-hidden rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 sm:p-5">
        <button
          onClick={dismiss}
          className="absolute right-3 top-3 rounded-lg p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white"
          aria-label="Fechar aviso"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="flex flex-col gap-3 pr-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-xl bg-emerald-500/15 p-2 text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">
                Premium ativo em promoção
              </p>
              <p className="mt-0.5 text-xs text-white/60">
                {formatBRL(effectivePrice)}/mês
                {subscription?.promo_ends_at
                  ? ` até ${new Date(subscription.promo_ends_at).toLocaleDateString("pt-BR")}`
                  : ""}
                . Todos os recursos liberados.
              </p>
            </div>
          </div>
          <Link
            href="/parceiro/planos"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/[0.06]"
          >
            Gerenciar plano
          </Link>
        </div>
      </div>
    );
  }

  return null;
}
