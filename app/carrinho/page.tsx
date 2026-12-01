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
      <div className="mx-auto max-w-3xl px-4 py-12 text-center sm:px-6 lg:px-8">
        <div className="h-8 w-8 mx-auto animate-spin rounded-full border-2 border-[#E30613] border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 ">
      <div className="flex items-center gap-3">
        <ShoppingCart className="h-6 w-6" style={{ color: "var(--brand-primary, #C9A84C)" }} />
        <h1 className="font-bebas text-3xl tracking-wide text-white sm:text-4xl">
          CARRINHO
        </h1>
      </div>

      {items.length === 0 ? (
        <div className="mt-12 text-center">
          <ShoppingCart className="mx-auto h-12 w-12" style={{ color: "#444" }} />
          <p className="mt-4 text-sm" style={{ color: "#888888" }}>
            Seu carrinho está vazio.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link href="/produtos" className="btn-premium-red flex items-center gap-2">
              Ver Produtos
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link href="/servicos" className="flex items-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.04]">
              <Wrench className="h-4 w-4" />
              Serviços
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-8 space-y-4">
            {items.map((item) => {
              if (item.type === "service") {
                const isPartner = !!item.service.partnerId;
                const accent = isPartner ? "#10B981" : "#E30613";
                const hasPricing = !!item.service.pricingConfig?.intervals?.length;
                const hasAvulso = item.service.pricingConfig?.model === "avulso" || item.service.pricingConfig?.model === "ambos";
                const hasAssinatura = item.service.pricingConfig?.model === "assinatura" || item.service.pricingConfig?.model === "ambos";
                const currentPrice = getServicePrice(item as CartServiceItem);

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4"
                  >
                    <div className="flex items-start gap-4">
                      <div
                        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
                        style={{ backgroundColor: `${accent}12`, border: `1px solid ${accent}25` }}
                      >
                        <ServiceIcon
                          iconName={item.service.iconName}
                          className="h-5 w-5"
                          style={{ color: accent }}
                        />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-montserrat text-sm font-bold text-white">
                            {item.service.name}
                          </span>
                          <span
                            className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                            style={{ backgroundColor: `${accent}20`, color: accent }}
                          >
                            {isPartner ? "Parceiro" : "Serviço"}
                          </span>
                        </div>
                        <p className="mt-1 text-xs" style={{ color: "#888888" }}>
                          {item.service.description}
                        </p>
                        <div className="mt-2">
                          <span className="font-oswald text-sm font-bold" style={{ color: accent }}>
                            R$ {currentPrice.toFixed(2).replace(".", ",")}
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={() => removeItem(item.id)}
                        className="shrink-0 rounded-lg p-2 transition-colors hover:bg-white/[0.04]"
                        style={{ color: "#ff6b6b" }}
                        aria-label="Remover"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Interval selector in cart */}
                    {hasPricing && hasAssinatura && item.service.pricingConfig?.intervals && (
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-3">
                        {hasAvulso && (
                          <button
                            onClick={() => updateServiceInterval(item.id, "")}
                            className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10px] font-medium border transition-all"
                            style={{
                              borderColor: !item.service.selectedInterval ? accent : "rgba(255,255,255,0.1)",
                              backgroundColor: !item.service.selectedInterval ? `${accent}15` : "rgba(255,255,255,0.02)",
                              color: !item.service.selectedInterval ? accent : "#aaa",
                            }}
                          >
                            <Zap className="h-3 w-3" />
                            Avulso
                          </button>
                        )}
                        {item.service.pricingConfig.intervals.map((interval) => (
                          <button
                            key={interval.value}
                            onClick={() => updateServiceInterval(item.id, interval.value)}
                            className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10px] font-medium border transition-all"
                            style={{
                              borderColor: item.service.selectedInterval === interval.value ? "#3B82F6" : "rgba(255,255,255,0.1)",
                              backgroundColor: item.service.selectedInterval === interval.value ? "rgba(59,130,246,0.15)" : "rgba(255,255,255,0.02)",
                              color: item.service.selectedInterval === interval.value ? "#60A5FA" : "#aaa",
                            }}
                          >
                            <RefreshCw className="h-3 w-3" />
                            {interval.label}
                            {interval.price ? ` — R$ ${Number(interval.price).toFixed(2).replace(".", ",")}` : ""}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={item.id}
                  className="flex items-start gap-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4"
                >
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl" style={{ backgroundColor: "rgba(255,255,255,0.03)" }}>
                    {item.image ? (
                      <img src={item.image} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Package className="h-5 w-5" style={{ color: "#444" }} />
                      </div>
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-montserrat text-sm font-bold text-white">
                        {item.name}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                        style={{ backgroundColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 12%, transparent)", color: "var(--brand-primary, #C9A84C)" }}
                      >
                        Produto
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-4">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => updateProductQuantity(item.id, item.quantity - 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-white/70 transition-all hover:bg-white/[0.04]"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[1.5rem] text-center text-sm text-white">{item.quantity}</span>
                        <button
                          onClick={() => updateProductQuantity(item.id, item.quantity + 1)}
                          disabled={item.quantity >= item.maxStock}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-white/70 transition-all hover:bg-white/[0.04] disabled:opacity-30"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <span className="font-oswald text-sm font-bold" style={{ color: "var(--brand-accent, #E30613)" }}>
                        R$ {(item.price * item.quantity).toFixed(2).replace(".", ",")}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => removeItem(item.id)}
                    className="shrink-0 rounded-lg p-2 transition-colors hover:bg-white/[0.04]"
                    style={{ color: "#ff6b6b" }}
                    aria-label="Remover"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Resumo */}
          <div className="mt-8 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-6">
            <div className="flex items-center justify-between">
              <span className="text-sm" style={{ color: "#888888" }}>Subtotal</span>
              <span className="font-oswald text-xl font-bold text-white">
                R$ {subtotal.toFixed(2).replace(".", ",")}
              </span>
            </div>
            {!user && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs" style={{ borderColor: "color-mix(in srgb, var(--brand-accent, #E30613) 25%, transparent)", backgroundColor: "color-mix(in srgb, var(--brand-accent, #E30613) 6%, transparent)", color: "#ff6b6b" }}>
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Você precisa estar logado para finalizar. Seu carrinho será mantido.</span>
              </div>
            )}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                onClick={clearCart}
                className="flex items-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.04]"
              >
                <Trash2 className="h-4 w-4" />
                Limpar
              </button>
              <button
                onClick={handleCheckout}
                className="btn-premium-red flex flex-1 items-center justify-center gap-2"
              >
                Finalizar Pedido
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}


























