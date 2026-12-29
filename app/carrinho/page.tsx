"use client";

export const dynamic = "force-dynamic";

import { useFloatingWidget } from "@/components/FloatingWidget";
import { ServiceIcon } from "@/components/ServiceIcon";
import { CartServiceItem, getServicePrice, useCart } from "@/contexts/CartContext";
import { useAuth } from "@/hooks/useAuth";
import {
  AlertTriangle,
  ArrowRight,
  Minus,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Wrench,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function CarrinhoPage() {
  const router = useRouter();
  const { items, removeItem, updateProductQuantity, updateServiceInterval, subtotal, clearCart } = useCart();
  const { user, loading: authLoading } = useAuth();
  const { trigger } = useFloatingWidget();

  useEffect(() => {
    trigger("buy");
  }, [trigger]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login?redirect=/carrinho");
    }
  }, [user, authLoading, router]);

  const handleCheckout = () => {
    router.push("/checkout");
  };

  if (!authLoading && !user) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-3xl items-center justify-center px-4">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-t-transparent" style={{ borderColor: "var(--brand-accent, #E30613)", borderTopColor: "transparent" }} />
      </div>
    );
  }

  const itemCount = items.length;

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      {/* ===== Header ===== */}
      <div className="flex items-center gap-4">
        <div
          className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
          style={{
            background: "color-mix(in srgb, var(--brand-primary, #C9A84C) 14%, transparent)",
            border: "1px solid color-mix(in srgb, var(--brand-primary, #C9A84C) 32%, transparent)",
          }}
        >
          <ShoppingCart className="h-6 w-6" style={{ color: "var(--brand-primary, #C9A84C)" }} />
        </div>
        <div>
          <h1 className="font-bebas text-3xl tracking-wide sm:text-4xl" style={{ color: "var(--site-text-primary, #ffffff)" }}>
            CARRINHO
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm" style={{ color: "var(--site-text-muted, #999999)" }}>
            {itemCount} {itemCount === 1 ? "item no carrinho" : "itens no carrinho"}
          </p>
        </div>
      </div>

      {itemCount === 0 ? (
        /* ===== Carrinho vazio ===== */
        <div
          className="mt-10 flex flex-col items-center justify-center rounded-3xl border border-dashed px-6 py-16 text-center sm:py-20"
          style={{
            borderColor: "var(--site-card-border, rgba(255,255,255,0.1))",
            backgroundColor: "color-mix(in srgb, var(--site-card-bg, #161616) 40%, transparent)",
          }}
        >
          <div
            className="flex h-20 w-20 items-center justify-center rounded-full"
            style={{ backgroundColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 10%, transparent)" }}
          >
            <ShoppingCart className="h-9 w-9" style={{ color: "var(--brand-primary, #C9A84C)" }} />
          </div>
          <h2 className="mt-5 font-montserrat text-lg font-bold sm:text-xl" style={{ color: "var(--site-text-primary, #ffffff)" }}>
            Seu carrinho está vazio
          </h2>
          <p className="mt-2 max-w-sm text-sm leading-relaxed" style={{ color: "var(--site-text-muted, #999999)" }}>
            Que tal deixar seu Ar-Condicionado ou eletrodoméstico novo em folha? Confira nossos serviços e produtos.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link href="/servicos" className="btn-premium-red flex items-center gap-2 px-6 py-3 text-sm">
              <Wrench className="h-4 w-4" />
              Ver Serviços
            </Link>
            <Link href="/produtos" className="cc-btn-ghost px-6 py-3">
              <Package className="h-4 w-4" />
              Ver Produtos
            </Link>
          </div>
        </div>
      ) : (
        /* ===== Lista + Resumo ===== */
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px] lg:items-start lg:gap-8">
          {/* Itens */}
          <div className="space-y-4">
            {items.map((item) => {
              if (item.type === "service") {
                const isPartner = !!item.service.partnerId;
                const accent = isPartner ? "#10B981" : "var(--brand-accent, #E30613)";
                const hasPricing = !!item.service.pricingConfig?.intervals?.length;
                const hasAvulso = item.service.pricingConfig?.model === "avulso" || item.service.pricingConfig?.model === "ambos";
                const hasAssinatura = item.service.pricingConfig?.model === "assinatura" || item.service.pricingConfig?.model === "ambos";
                const currentPrice = getServicePrice(item as CartServiceItem);

                return (
                  <div key={item.id} className="cc-card cc-card--hover p-4 sm:p-5">
                    <div className="flex items-start gap-4">
                      <div
                        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: isPartner ? "rgba(16,185,129,0.12)" : "color-mix(in srgb, var(--brand-accent, #E30613) 12%, transparent)",
                          border: `1px solid ${isPartner ? "rgba(16,185,129,0.25)" : "color-mix(in srgb, var(--brand-accent, #E30613) 25%, transparent)"}`,
                        }}
                      >
                        <ServiceIcon iconName={item.service.iconName} className="h-5 w-5" style={{ color: accent }} />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-montserrat text-sm font-bold" style={{ color: "var(--site-card-text, #ffffff)" }}>
                            {item.service.name}
                          </span>
                          <span
                            className="rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                            style={{
                              backgroundColor: isPartner ? "rgba(16,185,129,0.16)" : "color-mix(in srgb, var(--brand-accent, #E30613) 16%, transparent)",
                              color: isPartner ? "#10B981" : "var(--brand-accent, #E30613)",
                            }}
                          >
                            {isPartner ? "Parceiro" : "Serviço"}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed" style={{ color: "var(--site-text-muted, #999999)" }}>
                          {item.service.description}
                        </p>
                        <div className="mt-2 font-oswald text-base font-bold" style={{ color: accent }}>
                          R$ {currentPrice.toFixed(2).replace(".", ",")}
                        </div>
                      </div>

                      <button onClick={() => removeItem(item.id)} className="cc-remove shrink-0" aria-label="Remover item">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Seletor de plano/intervalo */}
                    {hasPricing && hasAssinatura && item.service.pricingConfig?.intervals && (
                      <div className="mt-4 flex flex-wrap gap-2 border-t pt-4" style={{ borderColor: "var(--site-card-border, rgba(255,255,255,0.08))" }}>
                        {hasAvulso && (
                          <button
                            onClick={() => updateServiceInterval(item.id, "")}
                            className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-all"
                            style={{
                              borderColor: !item.service.selectedInterval ? accent : "var(--site-card-border, rgba(255,255,255,0.1))",
                              backgroundColor: !item.service.selectedInterval ? (isPartner ? "rgba(16,185,129,0.12)" : "color-mix(in srgb, var(--brand-accent, #E30613) 12%, transparent)") : "transparent",
                              color: !item.service.selectedInterval ? accent : "var(--site-text-muted, #999999)",
                            }}
                          >
                            <Zap className="h-3 w-3" />
                            Avulso
                          </button>
                        )}
                        {item.service.pricingConfig.intervals.map((interval) => {
                          const sel = item.service.selectedInterval === interval.value;
                          return (
                            <button
                              key={interval.value}
                              onClick={() => updateServiceInterval(item.id, interval.value)}
                              className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-all"
                              style={{
                                borderColor: sel ? "#3B82F6" : "var(--site-card-border, rgba(255,255,255,0.1))",
                                backgroundColor: sel ? "rgba(59,130,246,0.15)" : "transparent",
                                color: sel ? "#60A5FA" : "var(--site-text-muted, #999999)",
                              }}
                            >
                              <RefreshCw className="h-3 w-3" />
                              {interval.label}
                              {interval.price ? ` — R$ ${Number(interval.price).toFixed(2).replace(".", ",")}` : ""}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              /* ---- Produto ---- */
              return (
                <div key={item.id} className="cc-card cc-card--hover flex items-center gap-4 p-4 sm:p-5">
                  <div
                    className="h-16 w-16 shrink-0 overflow-hidden rounded-xl"
                    style={{ backgroundColor: "color-mix(in srgb, var(--site-card-bg, #161616) 60%, transparent)", border: "1px solid var(--site-card-border, rgba(255,255,255,0.08))" }}
                  >
                    {item.image ? (
                      <img src={item.image} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Package className="h-6 w-6" style={{ color: "var(--site-text-muted, #666666)" }} />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-montserrat text-sm font-bold" style={{ color: "var(--site-card-text, #ffffff)" }}>
                        {item.name}
                      </span>
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                        style={{
                          backgroundColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 14%, transparent)",
                          color: "var(--brand-primary, #C9A84C)",
                        }}
                      >
                        Produto
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-4">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => updateProductQuantity(item.id, item.quantity - 1)}
                          className="cc-qty-btn"
                          aria-label="Diminuir"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[1.75rem] text-center font-oswald text-sm font-bold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => updateProductQuantity(item.id, item.quantity + 1)}
                          disabled={item.quantity >= item.maxStock}
                          className="cc-qty-btn"
                          aria-label="Aumentar"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <span className="font-oswald text-base font-bold" style={{ color: "var(--brand-accent, #E30613)" }}>
                        R$ {(item.price * item.quantity).toFixed(2).replace(".", ",")}
                      </span>
                    </div>
                  </div>

                  <button onClick={() => removeItem(item.id)} className="cc-remove shrink-0 self-start" aria-label="Remover item">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Resumo sticky */}
          <div className="cc-summary">
            <div className="cc-card cc-card--accent p-6">
              <h3 className="font-montserrat text-sm font-bold uppercase tracking-wider" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                Resumo do pedido
              </h3>

              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span style={{ color: "var(--site-text-muted, #999999)" }}>
                    Subtotal ({itemCount} {itemCount === 1 ? "item" : "itens"})
                  </span>
                  <span className="font-oswald font-bold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                    R$ {subtotal.toFixed(2).replace(".", ",")}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span style={{ color: "var(--site-text-muted, #999999)" }}>Frete / entrega</span>
                  <span className="text-xs font-medium" style={{ color: "#44dd88" }}>A combinar</span>
                </div>

                <div className="h-px" style={{ backgroundColor: "var(--site-card-border, rgba(255,255,255,0.1))" }} />

                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                    Total
                  </span>
                  <span className="font-oswald text-2xl font-bold" style={{ color: "var(--brand-primary, #C9A84C)" }}>
                    R$ {subtotal.toFixed(2).replace(".", ",")}
                  </span>
                </div>
              </div>

              {!user && (
                <div
                  className="mt-5 flex items-start gap-2 rounded-xl border px-4 py-3 text-xs leading-relaxed"
                  style={{
                    borderColor: "color-mix(in srgb, var(--brand-accent, #E30613) 30%, transparent)",
                    backgroundColor: "color-mix(in srgb, var(--brand-accent, #E30613) 8%, transparent)",
                    color: "#ff8f8f",
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Você precisa estar logado para finalizar. Seu carrinho será mantido.</span>
                </div>
              )}

              <button
                onClick={handleCheckout}
                className="btn-premium-red mt-6 flex w-full items-center justify-center gap-2 px-6 py-3.5 text-sm"
              >
                Finalizar Pedido
                <ArrowRight className="h-4 w-4" />
              </button>

              <button onClick={clearCart} className="cc-btn-ghost mt-3 w-full">
                <Trash2 className="h-4 w-4" />
                Limpar carrinho
              </button>

              <div className="mt-5 flex items-center justify-center gap-2 text-[11px]" style={{ color: "var(--site-text-muted, #999999)" }}>
                <ShieldCheck className="h-3.5 w-3.5" style={{ color: "#44dd88" }} />
                Compra segura · Garantia de 90 dias
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}