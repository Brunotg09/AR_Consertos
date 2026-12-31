"use client";

export const dynamic = "force-dynamic";

import ProductPaymentModal from "@/components/checkout/ProductPaymentModal";
import { useFloatingWidget } from "@/components/FloatingWidget";
import { ServiceIcon } from "@/components/ServiceIcon";
import { CartProductItem, CartServiceItem, getServicePrice, useCart } from "@/contexts/CartContext";
import { useAuth } from "@/hooks/useAuth";
import { sendOrderEmail } from "@/lib/email";
import {
  effectiveProductPrice,
  getAuthoritativeProductTotals,
} from "@/lib/mercadopago-payment";
import { supabase } from "@/lib/supabase";
import {
    AlertTriangle,
    ArrowLeft,
    ArrowRight,
    Banknote,
    Calendar,
    Check,
    CreditCard,
    Loader2,
    MapPin,
    Package,
    QrCode,
    ShieldCheck,
    Wrench,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

interface AddressForm {
  cep: string;
  rua: string;
  numero: string;
  bairro: string;
  localidade: string;
  uf: string;
}

const emptyAddress: AddressForm = {
  cep: "",
  rua: "",
  numero: "",
  bairro: "",
  localidade: "",
  uf: "",
};

/** Guarda o "pedido aguardando pagamento" (order já criado) p/ sobreviver a reload. */
const PENDING_PAYMENT_KEY = "arc_pending_payment";

type PendingPayment = {
  orderId: string;
  amount: number;
  subIds: string[];
  customerName: string;
};

function readPendingPayment(): PendingPayment | null {
  try {
    const raw = sessionStorage.getItem(PENDING_PAYMENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.orderId === "string") return parsed as PendingPayment;
  } catch {
    /* ignore */
  }
  return null;
}

function persistPendingPayment(pp: PendingPayment | null) {
  try {
    if (pp) sessionStorage.setItem(PENDING_PAYMENT_KEY, JSON.stringify(pp));
    else sessionStorage.removeItem(PENDING_PAYMENT_KEY);
  } catch {
    /* ignore */
  }
}

/** Guarda os dados do checkout ANTES do pagamento (order NÃO criado ainda). */
const PENDING_CHECKOUT_KEY = "arc_pending_checkout";

type PendingCheckout = {
  items: any[];
  paymentMethod: string;
  scheduledDate: string | null;
  serviceAddress: AddressForm;
  deliveryAddress: AddressForm;
  problemDescription: string;
  subtotal: number;
  clientName: string;
};

function readPendingCheckout(): PendingCheckout | null {
  try {
    const raw = sessionStorage.getItem(PENDING_CHECKOUT_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function persistPendingCheckout(pc: PendingCheckout | null) {
  try {
    if (pc) sessionStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify(pc));
    else sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
  } catch {
    /* ignore */
  }
}

export default function CheckoutPage() {
  const router = useRouter();
  const { items, subtotal, clearCart } = useCart();
  const { user, loading: authLoading } = useAuth();
  const { trigger } = useFloatingWidget();

  useEffect(() => {
    trigger("buy");
  }, [trigger]);

  const hasService = items.some((i) => i.type === "service");
  const hasProduct = items.some((i) => i.type === "product");
  const hasPartnerService = items.some((i) => i.type === "service" && i.service.partnerId && i.service.partnerId !== "");

  const getInitialScheduledDate = () => {
    const now = new Date();
    const d = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    const pad = (n: number) => n.toString().padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const [scheduledDate, setScheduledDate] = useState(getInitialScheduledDate);
  const [problemDescription, setProblemDescription] = useState("");
  const [serviceAddress, setServiceAddress] = useState<AddressForm>(emptyAddress);
  const [deliveryAddress, setDeliveryAddress] = useState<AddressForm>(emptyAddress);
  const [paymentMethod, setPaymentMethod] = useState<"dinheiro" | "pix" | "cartao" | "">("");
  const [pendingPayment, setPendingPayment] = useState<{
    orderId: string;
    amount: number;
    subIds: string[];
    customerName: string;
  } | null>(null);

  // Restaura um pagamento pendente caso a aba recarregue (ex.: PWA/troca de
  // aba). O `amount` persistido pode estar DESATUALIZADO (gravado antes de uma
  // correção de preço/desconto): recalcula o restante autoritativo a partir de
  // products + amount_paid — a mesma regra do /api/mercadopago/pay — para o
  // modal nunca cobrar fora do validado pelo servidor.
  useEffect(() => {
    const saved = readPendingPayment();
    if (!saved) return;
    setPendingPayment(saved);

    let cancelled = false;
    (async () => {
      try {
        const { data: rows } = await supabase
          .from("order_items")
          .select("item_id, quantity, amount_paid")
          .eq("order_id", saved.orderId)
          .eq("item_type", "produto");
        const productIds = Array.from(
          new Set(
            (rows || [])
              .map((it: any) => Number(it.item_id))
              .filter((n: number) => Number.isFinite(n))
          )
        );
        if (productIds.length === 0) return;
        const { data: prods } = await supabase
          .from("products")
          .select("id, price, discount_percentage")
          .in("id", productIds);
        const effById = new Map(
          (prods || []).map((p: any) => [
            Number(p.id),
            effectiveProductPrice(Number(p.price || 0), p.discount_percentage),
          ])
        );
        const { remaining } = getAuthoritativeProductTotals(
          (rows || []).map((it: any) => ({
            item_id: Number(it.item_id),
            quantity: Number(it.quantity || 0),
            amount_paid: Number(it.amount_paid || 0),
          })),
          effById
        );
        if (cancelled || remaining <= 0) return;
        const fresh: typeof saved = {
          ...saved,
          amount: Math.round(remaining * 100) / 100,
        };
        if (fresh.amount !== saved.amount) {
          setPendingPayment(fresh);
          persistPendingPayment(fresh);
        }
      } catch {
        /* falha no recálculo: mantém o amount persistido */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadingCep, setLoadingCep] = useState(false);
  const [existingAddress, setExistingAddress] = useState<AddressForm | null>(null);
  const [useExisting, setUseExisting] = useState(false);

  useEffect(() => {
    if (authLoading || !user) return;
    const fetchClientAddress = async () => {
      let addr: Record<string, string> | null = null;

      const { data: profileData } = await supabase
        .from("profiles")
        .select("address")
        .eq("id", user.id)
        .maybeSingle();

      if (profileData?.address && typeof profileData.address === "object") {
        addr = profileData.address as Record<string, string>;
      }

      if (!addr) {
        const { data: clienteData } = await supabase
          .from("clientes")
          .select("endereco")
          .eq("user_id", user.id)
          .maybeSingle();
        if (clienteData?.endereco && typeof clienteData.endereco === "object") {
          addr = clienteData.endereco as Record<string, string>;
        }
      }

      if (addr) {
        const mapped: AddressForm = {
          cep: addr.cep || "",
          rua: addr.rua || addr.logradouro || "",
          numero: addr.numero || "",
          bairro: addr.bairro || "",
          localidade: addr.localidade || "",
          uf: addr.uf || "",
        };
        if (mapped.rua || mapped.cep) {
          setExistingAddress(mapped);
        }
      }
    };
    fetchClientAddress();
  }, [user, authLoading]);

  useEffect(() => {
    if (useExisting && existingAddress) {
      if (hasPartnerService) {
        setServiceAddress(existingAddress);
      }
      if (hasProduct) {
        setDeliveryAddress(existingAddress);
      }
    }
  }, [useExisting, existingAddress, hasPartnerService, hasProduct]);

  const fetchCep = useCallback(async (cep: string, target: "service" | "delivery") => {
    const cleanCep = cep.replace(/\D/g, "");
    if (cleanCep.length !== 8) return;
    setLoadingCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
      const data = await res.json();
      if (!data.erro) {
        const addr: AddressForm = {
          cep: cleanCep,
          rua: data.logradouro || "",
          numero: "",
          bairro: data.bairro || "",
          localidade: data.localidade || "",
          uf: data.uf || "",
        };
        if (target === "service") setServiceAddress(addr);
        else setDeliveryAddress(addr);
      }
    } catch (e) {
    } finally {
      setLoadingCep(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push("/login?redirect=/checkout");
    }
  }, [user, authLoading, router]);

  if (authLoading || !user) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-3xl items-center justify-center px-4">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-t-transparent" style={{ borderColor: "var(--brand-accent, #E30613)", borderTopColor: "transparent" }} />
      </div>
    );
  }

  const formatCep = (v: string) => {
    const nums = v.replace(/\D/g, "").slice(0, 8);
    return nums.replace(/^(\d{5})(\d)/, "$1-$2");
  };

  const buildAddressString = (addr: AddressForm) =>
    `${addr.rua}, ${addr.numero} - ${addr.bairro}, ${addr.localidade} - ${addr.uf}, ${addr.cep}`;

  /** Finaliza o checkout: limpa carrinho, envia e-mails e redireciona. */
  const finalizeCheckout = async (
    finalOrderId: string | null,
    subIds: string[],
    customerName: string
  ) => {
    clearCart();

    if (finalOrderId) {
      sendOrderEmail({ type: "order_confirmation", orderId: finalOrderId, userId: user.id });
      sendOrderEmail({ type: "order_to_admin", orderId: finalOrderId, customerName });
      // Notifica o admin via PUSH (fire-and-forget; keepalive sobrevive à navegação)
      fetch("/api/notifications/new-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: finalOrderId }),
        keepalive: true,
      }).catch(() => {});
    }

    if (subIds.length > 0) {
      const firstSubId = subIds[0];
      const { data: subServiceOrder } = await supabase
        .from("service_orders")
        .select("id")
        .eq("subscription_id", firstSubId)
        .maybeSingle();
      if (subServiceOrder) {
        router.push(`/pedido/${subServiceOrder.id}`);
      } else {
        router.push("/minha-conta");
      }
    } else if (finalOrderId) {
      router.push(`/pedido/${finalOrderId}`);
    } else {
      router.push("/minha-conta");
    }
  };

  /** Chamado pelo modal quando o cliente paga ou decide pagar depois. */
  const finishPaymentFlow = () => {
    if (!pendingPayment) return; // idempotente
    const { orderId: poId, subIds: poSubIds, customerName: poName } = pendingPayment;
    setPendingPayment(null);
    persistPendingPayment(null);
    finalizeCheckout(poId, poSubIds, poName);
  };

  const handleSubmit = async () => {
    setError("");

    if (!paymentMethod) {
      setError("Selecione um método de pagamento.");
      return;
    }
    if (hasService && !scheduledDate) {
      setError("Informe a data/hora desejada para o serviço.");
      return;
    }
    if (hasPartnerService && !serviceAddress.rua) {
      setError("Informe o endereço onde o serviço será realizado.");
      return;
    }
    if (hasProduct && !hasPartnerService && !hasService && !deliveryAddress.rua) {
      setError("Informe o endereço de entrega.");
      return;
    }

    setLoading(true);

    const productItems = items.filter((i) => i.type === "product") as CartProductItem[];

    if (productItems.length > 0) {
      const itemsPayload = productItems.map((p) => ({
        product_id: p.productId,
        qty: p.quantity,
      }));

      const { data: reserveResult, error: reserveError } = await supabase.rpc(
        "reserve_stock",
        { items: itemsPayload }
      );

      if (reserveError || !reserveResult?.success) {
        const errMsg = reserveResult?.error || reserveError?.message || "Erro ao reservar estoque";
        setError(errMsg);
        setLoading(false);
        return;
      }
    }

    let clienteId: number | null = null;

    const { data: existingClient } = await supabase
      .from("clientes")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (existingClient) {
      clienteId = existingClient.id;
    } else {
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, phone")
        .eq("id", user.id)
        .maybeSingle();

      if (profile) {
        const { data: newClient } = await supabase
          .from("clientes")
          .insert({
            nome: profile.full_name || "Cliente",
            telefone: profile.phone || null,
            user_id: user.id,
          })
          .select("id")
          .single();

        if (newClient) clienteId = newClient.id;
      }
    }

    const serviceAddrStr = hasPartnerService ? buildAddressString(serviceAddress) : null;
    const deliveryAddrStr = hasProduct ? buildAddressString(deliveryAddress) : null;
    const addrStr = serviceAddrStr || deliveryAddrStr;

    const addressData: Record<string, any> = {};
    if (hasPartnerService) {
      addressData.service = serviceAddress;
      if (hasProduct) addressData.delivery = serviceAddress;
    } else if (hasProduct) {
      addressData.delivery = deliveryAddress;
    }

    const products = items.filter((i) => i.type === "product") as CartProductItem[];
    const allServices = items.filter((i) => i.type === "service") as CartServiceItem[];
    const partnerServicesAll = allServices.filter((i) => (i as CartServiceItem).service.partnerId);
    const normalServices = allServices.filter((i) => !(i as CartServiceItem).service.partnerId);

    const servicesWithInterval = allServices.filter(
      (i) => i.type === "service" && (i as CartServiceItem).service.selectedInterval
    );
    const partnerServicesWithInterval = partnerServicesAll.filter(
      (i) => (i as CartServiceItem).service.selectedInterval
    );
    const partnerServicesWithoutInterval = partnerServicesAll.filter(
      (i) => !(i as CartServiceItem).service.selectedInterval
    );

    const needsOrder = products.length > 0 || normalServices.length > 0 || partnerServicesWithoutInterval.length > 0;

    let orderId: string | null = null;
    // Preço real gravado em order_items (trigger aplica products.price). Usado
    // para cobrar no MP o mesmo valor que o servidor valida.
    let authoritativeProductTotal: number | null = null;

    if (needsOrder) {
      const { data: orderData, error: orderError } = await supabase
        .from("orders")
        .insert({
          user_id: user.id,
          cliente_id: clienteId,
          payment_method: paymentMethod,
          total: subtotal,
          status: "pendente",
          delivery_address: addrStr,
          address_data: Object.keys(addressData).length > 0 ? addressData : null,
        })
        .select("id")
        .single();

      if (orderError || !orderData) {
        setError("Erro ao criar pedido.");
        setLoading(false);
        if (productItems.length > 0) {
          const releaseItems = productItems.map((p) => ({ product_id: p.productId, qty: p.quantity }));
          await supabase.rpc("release_stock", { items: releaseItems });
        }
        return;
      }

      orderId = orderData.id;

      const productItemsData = products.map((item) => ({
        order_id: orderId,
        item_type: "produto",
        item_id: String(item.productId),
        item_name: item.name,
        price: item.price,
        quantity: item.quantity,
        product_category: item.category,
        product_condition: item.condition,
        product_images: item.image ? [item.image] : [],
      }));

      const normalServiceItemsData = normalServices.map((item) => {
        const svc = item as CartServiceItem;
        return {
          order_id: orderId,
          item_type: "servico",
          item_id: svc.service.id,
          item_name: svc.service.name,
          service_type: svc.service.type,
          price: getServicePrice(svc),
          scheduled_date: scheduledDate ? new Date(scheduledDate).toISOString() : null,
          problem_description: problemDescription || null,
          partner_id: null,
        };
      });

      const nonSubPartnerItemsData = partnerServicesWithoutInterval.map((item) => {
        const svc = item as CartServiceItem;
        return {
          order_id: orderId,
          item_type: "servico",
          item_id: svc.service.id,
          item_name: svc.service.name,
          service_type: svc.service.type,
          price: getServicePrice(svc),
          scheduled_date: scheduledDate ? new Date(scheduledDate).toISOString() : null,
          problem_description: problemDescription || null,
          partner_id: svc.service.partnerId,
        };
      });

      const allOrderItems = [...productItemsData, ...normalServiceItemsData, ...nonSubPartnerItemsData];
      if (allOrderItems.length > 0) {
        const { error: itemsError } = await supabase
          .from("order_items")
          .insert(allOrderItems as any);

        if (itemsError) {
          setError("Erro ao salvar itens do pedido.");
          // Nenhum item foi inserido (insert é atômico), então não há trigger de
          // estoque a disparar — o estorno tem que ser explícito aqui.
          if (productItemsData.length > 0) {
            const releaseItems = products.map((p) => ({ product_id: p.productId, qty: p.quantity }));
            await supabase.rpc("release_stock", { items: releaseItems });
          }
          // Apaga o pedido órfão (sem itens) para não poluir o histórico.
          await supabase.from("orders").delete().eq("id", orderId);
          return;
        }

        // Preço autoritativo = products.price COM desconto aplicado
        // (effectiveProductPrice) — a MESMA regra do /api/mercadopago/pay e do
        // /historico. Não depende do preço salvo em order_items: mesmo com o
        // trigger desatualizado, a cobrança bate com a validação do servidor
        // e com o total do pedido (bug real de 30/12: item salvo a 68,
        // pedido 125,12, cobrança 136).
        if (products.length > 0) {
          const productIds = Array.from(
            new Set(
              products
                .map((p) => Number(p.productId))
                .filter((n) => Number.isFinite(n))
            )
          );
          const { data: productRows } = await supabase
            .from("products")
            .select("id, price, discount_percentage")
            .in("id", productIds);
          const effById = new Map(
            (productRows || []).map((r: any) => [
              Number(r.id),
              effectiveProductPrice(Number(r.price || 0), r.discount_percentage),
            ])
          );
          // Produto inativo/removido some da RLS do cliente: cai no preço do
          // carrinho (que já nasceu com o desconto da vitrine).
          authoritativeProductTotal = products.reduce(
            (sum, it) =>
              sum +
              (effById.get(Number(it.productId)) ?? Number(it.price || 0)) *
                Number(it.quantity || 0),
            0
          );
        }
      }
    }

    let clientName = "Cliente";
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle();
    if (profile?.full_name) clientName = profile.full_name;

    const subscriptionMap: Record<string, string> = {};

    for (const item of partnerServicesWithInterval) {
      const svc = item as CartServiceItem;
      if (!svc.service.selectedInterval || !svc.service.pricingConfig?.intervals) continue;

      const interval = svc.service.pricingConfig.intervals.find(
        (i) => i.value === svc.service.selectedInterval
      );
      if (!interval) continue;

      const now = new Date();
      const billingDay = Math.min(now.getDate(), 28);
      const monthsToAdd = interval.value === "1m" ? 1
        : interval.value === "2m" ? 2
        : interval.value === "3m" ? 3
        : interval.value === "6m" ? 6
        : 1;
      const nextBilling = new Date(now);
      nextBilling.setMonth(nextBilling.getMonth() + monthsToAdd);

      const { data: subData, error: subError } = await supabase
        .from("subscriptions")
        .insert({
          client_user_id: user.id,
          // A coluna foi renomeada de partner_id p/ assigned_partner_id na
          // migration 20261010000005; com o nome antigo o insert falhava em
          // silencio (subError era ignorado) e a assinatura nao nascia.
          assigned_partner_id: svc.service.partnerId!,
          title: svc.service.name,
          description: svc.service.description || null,
          monthly_value: interval.price || getServicePrice(svc),
          billing_day: billingDay,
          status: "active",
          start_date: now.toISOString().split("T")[0],
          next_billing: nextBilling.toISOString().split("T")[0],
          service_id: svc.service.id,
          visit_interval: interval.value,
          client_id: clienteId,
        })
        .select("id")
        .single();

      if (subError) {
        // Nunca engolir em silencio: sem a assinatura, os visits mensais
        // da assinatura nao nascem.
        console.error("[checkout] falha ao criar assinatura:", subError.message);
      } else {
        subscriptionMap[svc.service.id] = subData.id;
      }
    }

    if (partnerServicesWithInterval.length > 0) {
      const subServiceOrders = partnerServicesWithInterval.map((item) => {
        const svc = item as CartServiceItem;
        const serviceTotal = getServicePrice(svc);
        return {
          partner_id: svc.service.partnerId!,
          client_name: clientName,
          address: buildAddressString(serviceAddress),
          scheduled_date: scheduledDate ? new Date(scheduledDate).toISOString() : new Date().toISOString(),
          status: "pending" as const,
          subscription_id: subscriptionMap[svc.service.id] || null,
          order_id: null,
          total: serviceTotal,
          // CHECK de service_orders.payment_status aceita apenas
          // pending/partial/paid/refunded ("pendente" estourava).
          payment_status: "pending",
          amount_paid: 0,
        };
      });

      const { error: soError } = await supabase
        .from("service_orders")
        .insert(subServiceOrders as any);

      if (soError) {
        setError("Erro ao criar ordem de serviço do parceiro.");
        // Checkout falhou: apaga o pedido para o trigger de estoque devolver a
        // reserva UMA única vez. Sem isso o estoque ficava reservado para sempre.
        if (orderId) {
          await supabase.from("orders").delete().eq("id", orderId);
        }
        return;
      }
    }

    if (partnerServicesWithoutInterval.length > 0 && orderId) {
      const oneTimeServiceOrders = partnerServicesWithoutInterval.map((item) => {
        const svc = item as CartServiceItem;
        const serviceTotal = getServicePrice(svc);
        return {
          order_id: orderId,
          partner_id: svc.service.partnerId!,
          client_name: clientName,
          address: buildAddressString(serviceAddress),
          scheduled_date: scheduledDate ? new Date(scheduledDate).toISOString() : new Date().toISOString(),
          status: "pending" as const,
          subscription_id: null,
          total: serviceTotal,
          // NUNCA marcar como pago aqui: a confirmação vem do gateway
          // (webhook/apply_so_payment). Além disso o CHECK de
          // service_orders.payment_status só aceita inglês — "pago"
          // estourava a constraint e o insert inteiro falhava.
          payment_status: "pending",
          amount_paid: 0,
          payment_method: paymentMethod,
        };
      });

      const { error: soError } = await supabase
        .from("service_orders")
        .insert(oneTimeServiceOrders as any);

      if (soError) {
        setError("Erro ao criar ordem de serviço do parceiro.");
        // Checkout falhou: apaga o pedido em vez de chamar `release_stock`.
        // O CASCADE dispara o trigger que devolve o estoque UMA única vez.
        // Chamar `release_stock` aqui + apagar/deletar o pedido depois estornaria
        // o estoque em DUAS vezes (estoque voltando maior que o original).
        await supabase.from("orders").delete().eq("id", orderId);
        return;
      }
    }

    setLoading(false);

    const subIds = Object.values(subscriptionMap);
    const productTotal =
      authoritativeProductTotal ??
      productItems.reduce(
        (sum, p) => sum + Number(p.price) * Number(p.quantity),
        0
      );
    const needsProductPayment =
      productItems.length > 0 &&
      productTotal > 0 &&
      (paymentMethod === "pix" || paymentMethod === "cartao");

    // Produtos com PIX/cartão: cobra agora via Mercado Pago antes de finalizar.
    if (needsProductPayment && orderId) {
      const pp = { orderId, amount: productTotal, subIds, customerName: clientName };
      setPendingPayment(pp);
      persistPendingPayment(pp);
      // O pedido JÁ foi criado: limpa o carrinho agora, sem esperar o
      // finishPaymentFlow. Antes os itens ficavam no localStorage e se
      // misturavam a uma compra nova — duplicando itens/estoque e criando
      // pedidos "antigos" (bug real de 30/12). O pedido pendente continua
      // pagável pelo /historico.
      clearCart();
      return;
    }

    // Dinheiro (paga na entrega) ou sem produtos: só registra e finaliza.
    await finalizeCheckout(orderId, subIds, clientName);
  };

  // Carrinho vazio SÓ mostra a tela de vazio quando não há pagamento
  // pendente em andamento: o pedido já criado (aguardando PIX/cartão ou
  // "pagar depois") precisa continuar renderizando o modal, mesmo com o
  // carrinho limpo no ato da criação do pedido.
  if (items.length === 0 && !pendingPayment) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6 lg:py-24">
        <div
          className="flex flex-col items-center justify-center rounded-3xl border border-dashed px-6 py-16 text-center"
          style={{
            borderColor: "var(--site-card-border, rgba(255,255,255,0.1))",
            backgroundColor: "color-mix(in srgb, var(--site-card-bg, #161616) 40%, transparent)",
          }}
        >
          <div className="flex h-20 w-20 items-center justify-center rounded-full" style={{ backgroundColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 10%, transparent)" }}>
            <Package className="h-9 w-9" style={{ color: "var(--brand-primary, #C9A84C)" }} />
          </div>
          <h2 className="mt-5 font-montserrat text-lg font-bold sm:text-xl" style={{ color: "var(--site-text-primary, #ffffff)" }}>
            Seu carrinho está vazio
          </h2>
          <p className="mt-2 max-w-sm text-sm" style={{ color: "var(--site-text-muted, #999999)" }}>
            Adicione um serviço ou produto antes de finalizar o pedido.
          </p>
          <Link href="/servicos" className="btn-premium-red mt-7 flex items-center gap-2 px-6 py-3 text-sm">
            <Wrench className="h-4 w-4" />
            Ver Serviços
          </Link>
        </div>
      </div>
    );
  }

  const AddressFields = ({
    addr,
    setAddr,
    target,
    label,
  }: {
    addr: AddressForm;
    setAddr: (a: AddressForm) => void;
    target: "service" | "delivery";
    label: string;
  }) => {
    const lbl = "mb-1.5 block text-[11px] font-semibold uppercase tracking-wider";
    const lblStyle = { color: "var(--site-text-muted, #999999)" };
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
            style={{
              backgroundColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 12%, transparent)",
              border: "1px solid color-mix(in srgb, var(--brand-primary, #C9A84C) 28%, transparent)",
            }}
          >
            <MapPin className="h-4 w-4" style={{ color: "var(--brand-primary, #C9A84C)" }} />
          </div>
          <h2 className="font-montserrat text-sm font-bold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
            {label}
          </h2>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={lbl} style={lblStyle}>CEP *</label>
            <div className="relative">
              <input
                type="text"
                value={addr.cep}
                onChange={(e) => setAddr({ ...addr, cep: formatCep(e.target.value) })}
                onBlur={() => fetchCep(addr.cep, target)}
                placeholder="00000-000"
                maxLength={9}
                className="cc-field"
              />
              {loadingCep && (
                <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin" style={{ color: "var(--brand-primary, #C9A84C)" }} />
              )}
            </div>
          </div>
          <div>
            <label className={lbl} style={lblStyle}>Nº *</label>
            <input
              type="text"
              value={addr.numero}
              onChange={(e) => setAddr({ ...addr, numero: e.target.value })}
              placeholder="123"
              className="cc-field"
            />
          </div>
          <div className="col-span-2">
            <label className={lbl} style={lblStyle}>Rua / Logradouro *</label>
            <input
              type="text"
              value={addr.rua}
              onChange={(e) => setAddr({ ...addr, rua: e.target.value })}
              placeholder="Rua, Avenida, Travessa..."
              className="cc-field"
            />
          </div>
          <div>
            <label className={lbl} style={lblStyle}>Bairro *</label>
            <input
              type="text"
              value={addr.bairro}
              onChange={(e) => setAddr({ ...addr, bairro: e.target.value })}
              placeholder="Centro"
              className="cc-field"
            />
          </div>
          <div>
            <label className={lbl} style={lblStyle}>Cidade *</label>
            <input
              type="text"
              value={addr.localidade}
              onChange={(e) => setAddr({ ...addr, localidade: e.target.value })}
              placeholder="Itabaiana"
              className="cc-field"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className={lbl} style={lblStyle}>Estado *</label>
            <input
              type="text"
              value={addr.uf}
              onChange={(e) => setAddr({ ...addr, uf: e.target.value.toUpperCase() })}
              placeholder="SE"
              maxLength={2}
              className="cc-field"
            />
          </div>
        </div>
      </div>
    );
  };

  const sectionHead = (icon: React.ReactNode, title: string, accentVar: string) => (
    <div className="flex items-center gap-2.5">
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
        style={{
          backgroundColor: `color-mix(in srgb, ${accentVar} 12%, transparent)`,
          border: `1px solid color-mix(in srgb, ${accentVar} 28%, transparent)`,
        }}
      >
        {icon}
      </div>
      <h2 className="font-montserrat text-sm font-bold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
        {title}
      </h2>
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      {/* ===== Header ===== */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-bebas text-3xl tracking-wide sm:text-4xl" style={{ color: "var(--site-text-primary, #ffffff)" }}>
            FINALIZAR PEDIDO
          </h1>
          <p className="mt-1 text-sm" style={{ color: "var(--site-text-muted, #999999)" }}>
            Complete seus dados para confirmar o pedido.
          </p>
        </div>
        <Link href="/carrinho" className="cc-btn-ghost px-4 py-2.5 text-sm">
          <ArrowLeft className="h-4 w-4" />
          Voltar ao carrinho
        </Link>
      </div>

      {error && (
        <div
          className="mt-6 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm"
          style={{
            borderColor: "color-mix(in srgb, var(--brand-accent, #E30613) 35%, transparent)",
            backgroundColor: "color-mix(in srgb, var(--brand-accent, #E30613) 10%, transparent)",
            color: "#ff8f8f",
          }}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px] lg:items-start lg:gap-8">
        {/* ===== Coluna esquerda: formulário ===== */}
        <div className="space-y-6">
          {/* Endereço cadastrado */}
          {existingAddress && (hasPartnerService || hasProduct) && (
            <label
              className="cc-card cc-card--hover flex cursor-pointer items-start gap-3 p-4 sm:p-5"
              style={{ borderColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 32%, var(--site-card-border))" }}
            >
              <input
                type="checkbox"
                checked={useExisting}
                onChange={(e) => setUseExisting(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--brand-primary)]"
                style={{ accentColor: "var(--brand-primary, #C9A84C)" }}
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                  Usar endereço cadastrado
                </p>
                <p className="mt-0.5 truncate text-xs" style={{ color: "var(--site-text-muted, #999999)" }}>
                  {existingAddress.rua}, {existingAddress.numero} - {existingAddress.bairro}, {existingAddress.localidade}/{existingAddress.uf}
                </p>
              </div>
            </label>
          )}

          {/* Informações do serviço */}
          {hasService && (
            <section className="cc-card space-y-5 p-5 sm:p-6">
              {sectionHead(<Wrench className="h-4 w-4" style={{ color: "var(--brand-accent, #E30613)" }} />, "Informações do serviço", "var(--brand-accent, #E30613)")}

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--site-text-muted, #999999)" }}>
                  Data e hora desejada *
                </label>
                <div className="relative">
                  <Calendar className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--brand-primary, #C9A84C)" }} />
                  <input
                    type="datetime-local"
                    required
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="cc-field"
                    style={{ paddingLeft: "2.75rem", colorScheme: "dark" }}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--site-text-muted, #999999)" }}>
                  Descrição do problema / marca / modelo
                </label>
                <textarea
                  value={problemDescription}
                  onChange={(e) => setProblemDescription(e.target.value)}
                  rows={3}
                  className="cc-field resize-none"
                  placeholder="Ex: Geladeira Consul 340L não gela o freezer..."
                />
              </div>

              {/* Endereço: serviço parceiro usa serviceAddress; serviço normal + produto usa um único endereço */}
              {hasPartnerService ? (
                <div className="border-t pt-5" style={{ borderColor: "var(--site-card-border, rgba(255,255,255,0.08))" }}>
                  <AddressFields addr={serviceAddress} setAddr={setServiceAddress} target="service" label="Endereço do serviço *" />
                </div>
              ) : hasProduct ? (
                <div className="border-t pt-5" style={{ borderColor: "var(--site-card-border, rgba(255,255,255,0.08))" }}>
                  <AddressFields addr={deliveryAddress} setAddr={setDeliveryAddress} target="delivery" label="Endereço de entrega *" />
                </div>
              ) : null}
            </section>
          )}

          {/* Endereço de entrega — só produto (sem serviço) */}
          {hasProduct && !hasService && (
            <section className="cc-card p-5 sm:p-6">
              <AddressFields addr={deliveryAddress} setAddr={setDeliveryAddress} target="delivery" label="Endereço de entrega *" />
            </section>
          )}

          {/* Forma de pagamento */}
          <section className="cc-card space-y-5 p-5 sm:p-6">
            {sectionHead(<CreditCard className="h-4 w-4" style={{ color: "var(--brand-primary, #C9A84C)" }} />, "Forma de pagamento", "var(--brand-primary, #C9A84C)")}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { id: "dinheiro" as const, label: "Dinheiro", desc: "Na entrega", icon: Banknote },
                { id: "pix" as const, label: "PIX", desc: "Instantâneo", icon: QrCode },
                { id: "cartao" as const, label: "Cartão", desc: "Crédito / Débito", icon: CreditCard },
              ].map((opt) => {
                const Icon = opt.icon;
                const selected = paymentMethod === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPaymentMethod(opt.id)}
                    className="cc-pay"
                    data-selected={selected}
                  >
                    <span
                      className="flex h-11 w-11 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: selected
                          ? "color-mix(in srgb, var(--brand-accent, #E30613) 18%, transparent)"
                          : "color-mix(in srgb, var(--site-text-primary, #ffffff) 7%, transparent)",
                      }}
                    >
                      <Icon className="h-5 w-5" style={{ color: selected ? "var(--brand-accent, #E30613)" : "var(--site-text-primary, #ffffff)" }} />
                    </span>
                    <span className="text-sm font-semibold" style={{ color: selected ? "var(--site-text-primary, #ffffff)" : "var(--site-text-muted, #999999)" }}>
                      {opt.label}
                    </span>
                    <span className="text-[11px]" style={{ color: "var(--site-text-muted, #999999)" }}>
                      {opt.desc}
                    </span>
                    {selected && (
                      <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full" style={{ backgroundColor: "var(--brand-accent, #E30613)" }}>
                        <Check className="h-3 w-3 text-white" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {paymentMethod === "pix" && !hasProduct && (
              <div
                className="flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm"
                style={{
                  borderColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 32%, transparent)",
                  backgroundColor: "color-mix(in srgb, var(--brand-primary, #C9A84C) 8%, transparent)",
                  color: "var(--brand-primary, #C9A84C)",
                }}
              >
                <QrCode className="h-4 w-4 shrink-0" />
                <span>
                  Chave PIX: <strong>(79) 99944-6596</strong>
                </span>
              </div>
            )}
          </section>
        </div>

        {/* ===== Coluna direita: resumo fixo ===== */}
        <div className="cc-summary">
          <div className="cc-card cc-card--accent p-6">
            <h3 className="font-montserrat text-sm font-bold uppercase tracking-wider" style={{ color: "var(--site-text-primary, #ffffff)" }}>
              Seu pedido
            </h3>

            <div className="mt-5 space-y-3.5">
              {items.map((item) => {
                const isPartner = item.type === "service" && !!item.service.partnerId;
                const accent = isPartner ? "#10B981" : "var(--brand-accent, #E30613)";
                return (
                  <div key={item.id} className="flex items-center gap-3">
                    {item.type === "service" ? (
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                        style={{ backgroundColor: isPartner ? "rgba(16,185,129,0.12)" : "color-mix(in srgb, var(--brand-accent, #E30613) 12%, transparent)" }}
                      >
                        <ServiceIcon iconName={item.service.iconName} className="h-4 w-4" style={{ color: accent }} />
                      </div>
                    ) : (
                      <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg" style={{ border: "1px solid var(--site-card-border, rgba(255,255,255,0.08))" }}>
                        {item.image ? (
                          <img src={item.image} alt={item.name} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <Package className="h-4 w-4" style={{ color: "var(--site-text-muted, #666666)" }} />
                          </div>
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                        {item.type === "service" ? item.service.name : item.name}
                      </span>
                      {item.type === "product" && (
                        <span className="text-xs" style={{ color: "var(--site-text-muted, #999999)" }}>
                          Qtd: {item.quantity}
                        </span>
                      )}
                    </div>
                    {item.type === "service" && item.service.price ? (
                      <span className="shrink-0 font-oswald text-sm font-bold" style={{ color: accent }}>
                        R$ {getServicePrice(item as CartServiceItem).toFixed(2).replace(".", ",")}
                      </span>
                    ) : item.type === "product" ? (
                      <span className="shrink-0 font-oswald text-sm font-bold" style={{ color: "var(--brand-accent, #E30613)" }}>
                        R$ {(item.price * item.quantity).toFixed(2).replace(".", ",")}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="my-5 h-px" style={{ backgroundColor: "var(--site-card-border, rgba(255,255,255,0.1))" }} />

            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold" style={{ color: "var(--site-text-primary, #ffffff)" }}>
                Total
              </span>
              <span className="font-oswald text-2xl font-bold" style={{ color: "var(--brand-primary, #C9A84C)" }}>
                R$ {subtotal.toFixed(2).replace(".", ",")}
              </span>
            </div>

            <button
              onClick={handleSubmit}
              disabled={loading}
              className="btn-premium-red mt-6 flex w-full items-center justify-center gap-2 px-6 py-3.5 text-sm disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processando...
                </>
              ) : (
                <>
                  Confirmar Pedido
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            <div className="mt-5 flex items-center justify-center gap-2 text-[11px]" style={{ color: "var(--site-text-muted, #999999)" }}>
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: "#44dd88" }} />
              Pagamento seguro · Garantia de 90 dias
            </div>
          </div>
        </div>
      </div>

      {pendingPayment && (
        <ProductPaymentModal
          open
          onOpenChange={() => {
            // O modal bloqueia fechamento externo (clique fora / ESC / X).
            // A saída é sempre explícita e chega via onComplete.
          }}
          orderId={pendingPayment.orderId}
          amount={pendingPayment.amount}
          initialMethod={paymentMethod === "cartao" ? "credit_card" : "pix"}
          onComplete={finishPaymentFlow}
        />
      )}
    </div>
  );
}


























