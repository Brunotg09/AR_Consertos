"use client";

import { getOrCreateClientIntentId } from "@/lib/payment-intent";

import React, { useState, useRef, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { supabase } from "@/lib/supabase";
import {
  Loader2,
  QrCode,
  CreditCard,
  Copy,
  CheckCircle2,
  Radio,
  Lock,
  ArrowRight,
  Banknote,
  Smartphone,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  Crown,
} from "lucide-react";
import Link from "next/link";

export interface ServicePaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** OS de serviço (fluxo normal de cobrança). Ausente quando o alvo é um item. */
  serviceOrderId?: string;
  /** Alvo item de pedido: pedido + item (cobrança real sem OS — admin). */
  orderId?: string;
  orderItemId?: number;
  serviceName: string;
  clientName?: string;
  remainingAmount: number;
  totalAmount: number;
  isOffer?: boolean;
  platformFeePct?: number; // 10.0 no Básico, 4.49 no Premium/Cortesia
  mode?: "partner" | "admin";
  clientHasAccount?: boolean;
  onPaid?: () => void;
  /**
   * Consulta o valor já pago no alvo (amount_paid). Usado para confirmar PIX
   * sem depender de F5: enquanto o QR estiver aberto, o diálogo compara com o
   * valor pago no momento em que o QR foi gerado.
   */
  fetchPaid?: () => Promise<number>;
}

type TabType = "pix" | "card_tap" | "card_manual" | "cash";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_MP_PUBLIC_KEY || "";

/** Carrega o SDK do Mercado Pago v2 sob demanda */
function loadMpSdk(): Promise<any> {
  return new Promise((resolve, reject) => {
    const w = window as any;
    if (w.MercadoPago) return resolve(w.MercadoPago);
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-mp-sdk="true"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(w.MercadoPago));
      existing.addEventListener("error", () =>
        reject(new Error("Falha ao carregar SDK do Mercado Pago"))
      );
      return;
    }
    const script = document.createElement("script");
    script.src = "https://sdk.mercadopago.com/js/v2";
    script.async = true;
    script.dataset.mpSdk = "true";
    const timeout = setTimeout(() => {
      reject(new Error("Timeout ao carregar SDK do Mercado Pago"));
    }, 15000);
    script.onload = () => {
      clearTimeout(timeout);
      resolve(w.MercadoPago);
    };
    script.onerror = () => {
      clearTimeout(timeout);
      reject(new Error("Falha ao carregar SDK do Mercado Pago"));
    };
    document.body.appendChild(script);
  });
}

function detectBrand(value: string): string {
  const n = value.replace(/\D/g, "");
  if (/^4/.test(n)) return "visa";
  if (/^(5[1-5]|2[2-7])/.test(n)) return "master";
  if (/^3[47]/.test(n)) return "amex";
  if (/^(606282|3841)/.test(n)) return "hipercard";
  if (/^(4011|4312|4389|5041|5066|5067|5090|6277|6362|6363|65)/.test(n)) return "elo";
  return "visa";
}

const BRAND_LABEL: Record<string, string> = {
  visa: "Visa",
  master: "Mastercard",
  amex: "Amex",
  hipercard: "Hipercard",
  elo: "Elo",
};

/**
 * Abas de pagamento.
 *
 * Regras por contexto:
 * - Admin (meus serviços e oferta): todas as abas livres.
 * - Parceiro na oferta: PIX + Aproximação (NFC).
 * - Parceiro no serviço que ele cria: + Dinheiro.
 * - Parceiro NUNCA insere dados de cartão: esse fluxo existe apenas para o
 *   cliente logado no site (histórico).
 */
const PAYMENT_TABS: {
  id: TabType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "pix", label: "PIX", icon: QrCode },
  { id: "card_tap", label: "Aproximação", icon: Radio },
  { id: "card_manual", label: "Cartão", icon: CreditCard },
  { id: "cash", label: "Dinheiro", icon: Banknote },
];

/** Grid dinâmico conforme a quantidade de abas visíveis. */
const GRID_COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

export default function ServicePaymentDialog({
  open,
  onOpenChange,
  serviceOrderId,
  orderId,
  orderItemId,
  serviceName,
  clientName,
  remainingAmount,
  totalAmount,
  isOffer = false,
  platformFeePct = 10.0,
  mode = "partner",
  clientHasAccount = false,
  onPaid,
  fetchPaid,
}: ServicePaymentDialogProps) {
  const { settings } = useSeasonalTheme();
  const primary = settings?.primary_color || "#C9A84C";

  /** Alvo = item de pedido (admin cobrando sem OS) em vez de OS de serviço. */
  const targetItem = orderItemId !== undefined && orderItemId !== null;
  const isPartner = mode === "partner";

  /** Abas liberadas neste contexto (ver regra em PAYMENT_TABS). */
  const visibleTabs = PAYMENT_TABS.filter((tab) => {
    if (!isPartner) return true; // admin: todas
    if (tab.id === "card_manual") return false; // parceiro nunca insere cartão
    if (tab.id === "cash") return !isOffer; // dinheiro só no serviço que ele cria
    return true; // PIX + Aproximação
  });
  const visibleTabIds = visibleTabs.map((t) => t.id).join(",");

  // Se admin, padrão pode ser PIX ou Cartão Manual. Se parceiro, padrão é PIX ou Tap.
  const [activeTab, setActiveTab] = useState<TabType>("pix");
  const [amount, setAmount] = useState(String(remainingAmount.toFixed(2)));
  const [loading, setLoading] = useState(false);
  const [paid, setPaid] = useState(false);

  // PIX
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [qrBase64, setQrBase64] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Cartão Manual
  const [cardNumber, setCardNumber] = useState("");
  const [cardName, setCardName] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [cardCpf, setCardCpf] = useState("");
  const [cashNote, setCashNote] = useState("");

  // NFC Status no dispositivo
  const [hasNfcHardware, setHasNfcHardware] = useState<boolean | null>(null);

  // Link copiado para o cliente
  const [linkCopied, setLinkCopied] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setHasNfcHardware("NDEFReader" in window);
    }
  }, []);

  useEffect(() => {
    setAmount(String(remainingAmount.toFixed(2)));
  }, [remainingAmount]);

  // Referência estável: evita recriar o intervalo de PIX a cada render do pai
  const fetchPaidRef = useRef<(() => Promise<number>) | undefined>(fetchPaid);
  useEffect(() => {
    fetchPaidRef.current = fetchPaid;
  });
  // Valor pago no momento em que o QR foi gerado (baseline da confirmação)
  const qrBaselineRef = useRef<number>(0);
  const paidRef = useRef(false);

  // Aba ativa sempre precisa existir entre as visíveis (muda com oferta/parceiro)
  useEffect(() => {
    if (!open) return;
    if (!visibleTabIds.split(",").includes(activeTab)) setActiveTab("pix");
  }, [open, visibleTabIds, activeTab]);

  // Confirmação de PIX: enquanto o QR estiver aberto, consulta o valor pago
  // a cada 4s e conclui sozinho quando o Mercado Pago aprovar (webhook credita).
  useEffect(() => {
    if (!open || !qrCode || !fetchPaidRef.current) return;
    let stopped = false;
    const check = async () => {
      if (stopped || paidRef.current) return;
      try {
        const paid = await fetchPaidRef.current!();
        if (stopped || paidRef.current) return;
        if (paid > qrBaselineRef.current + 0.001) {
          paidRef.current = true;
          setPaid(true);
          toast.success("Pagamento confirmado pelo Mercado Pago!");
          setTimeout(() => {
            onPaid?.();
            onOpenChange(false);
          }, 1500);
        }
      } catch {
        /* falha na consulta não deve quebrar o fluxo */
      }
    };
    const id = setInterval(check, 4000);
    void check();
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [open, qrCode, onPaid, onOpenChange]);

  const parsedAmount = Number(amount.replace(",", "."));
  const isValidAmount = parsedAmount > 0 && parsedAmount <= remainingAmount + 0.01;

  /** Payload comum da cobrança: item de pedido (sem OS) ou OS de serviço. */
  const chargePayload = (method: string, extra?: Record<string, unknown>) => ({
    ...(targetItem
      ? { orderItemId, paymentMethod: method }
      : { serviceOrderId, paymentMethod: method }),
    // Mesma intenção em retries/duplo clique: o MP não cobra duas vezes.
    clientIntentId: targetItem
      ? getOrCreateClientIntentId("order_item", orderItemId!)
      : getOrCreateClientIntentId("service_order", serviceOrderId!),
    amount: parsedAmount,
    ...extra,
  });

  const reset = () => {
    setAmount(String(remainingAmount.toFixed(2)));
    setLoading(false);
    setPaid(false);
    paidRef.current = false;
    setQrCode(null);
    setQrBase64(null);
    setCopied(false);
    setCardNumber("");
    setCardName("");
    setCardExpiry("");
    setCardCvv("");
    setCardCpf("");
    setCashNote("");
  };

  const handleOpenChange = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  // 1. Processar PIX
  const payPix = async () => {
    if (!isValidAmount) {
      toast.error("Informe um valor válido.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/mercadopago/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chargePayload("pix")),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "Erro ao gerar PIX");
        return;
      }
      if (data.qrCode) {
        qrBaselineRef.current = Math.max(0, totalAmount - remainingAmount);
        setQrCode(data.qrCode);
        setQrBase64(data.qrCodeBase64 || null);
        toast.info("QR Code PIX gerado com sucesso!");
      }
    } catch {
      toast.error("Erro de conexão ao gerar PIX");
    } finally {
      setLoading(false);
    }
  };

  const copyPix = async () => {
    if (!qrCode) return;
    try {
      await navigator.clipboard.writeText(qrCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Código PIX copiado!");
    } catch {
      toast.error("Não foi possível copiar.");
    }
  };

  // 2. Processar Cartão Manual (Inserir dados)
  const payCardManual = async () => {
    if (!isValidAmount) {
      toast.error("Informe um valor válido.");
      return;
    }
    if (parsedAmount < remainingAmount - 0.01) {
      toast.error("Cartão de crédito exige o valor integral.");
      return;
    }
    const digits = cardNumber.replace(/\D/g, "");
    if (digits.length < 13) {
      toast.error("Número do cartão inválido");
      return;
    }
    if (!cardName.trim()) {
      toast.error("Informe o nome impresso no cartão");
      return;
    }
    const [mm, yy] = cardExpiry.split("/");
    if (!mm || !yy || Number(mm) < 1 || Number(mm) > 12) {
      toast.error("Validade inválida (MM/AA)");
      return;
    }
    if (cardCvv.length < 3) {
      toast.error("CVV inválido");
      return;
    }
    if (cardCpf.replace(/\D/g, "").length !== 11) {
      toast.error("CPF do titular inválido");
      return;
    }

    setLoading(true);
    try {
      const MP = await loadMpSdk();
      if (!PUBLIC_KEY) {
        toast.error("Chave pública do Mercado Pago não configurada.");
        return;
      }
      const mp = new MP(PUBLIC_KEY, { locale: "pt-BR" });
      const pmId = detectBrand(digits);

      const tokenRes = await mp.createCardToken({
        cardNumber: digits,
        cardholderName: cardName,
        cardExpirationMonth: mm.trim().padStart(2, "0"),
        cardExpirationYear: `20${yy.trim()}`,
        securityCode: cardCvv,
        identificationType: "CPF",
        identificationNumber: cardCpf.replace(/\D/g, ""),
      });

      const cardToken = tokenRes?.id;
      if (!cardToken) {
        toast.error("Falha ao tokenizar o cartão.");
        return;
      }

      const res = await fetch("/api/mercadopago/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          chargePayload("credit_card", {
            cardToken,
            cardPaymentMethodId: pmId,
            installments: 1,
          })
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "Pagamento recusado.");
        return;
      }

      if (data.status === "approved") {
        setPaid(true);
        toast.success("Pagamento aprovado!");
        setTimeout(() => {
          onPaid?.();
          onOpenChange(false);
        }, 1500);
      } else {
        toast.info("Pagamento em análise pelo Mercado Pago.");
        onPaid?.();
        onOpenChange(false);
      }
    } catch (e: any) {
      toast.error(e?.message || "Erro ao processar cartão.");
    } finally {
      setLoading(false);
    }
  };

  // 3. Registrar Dinheiro Físico / Manual
  const payCashManual = async () => {
    if (!isValidAmount) {
      toast.error("Informe um valor válido.");
      return;
    }
    setLoading(true);
    try {
      if (targetItem) {
        // Item de pedido: crédito atômico no próprio item (mesma RPC do webhook)
        const { data, error } = await supabase.rpc("credit_order_item_payment", {
          p_order_item_id: orderItemId,
          p_amount: parsedAmount,
          p_method: "dinheiro",
          p_mp_payment_id: null,
          p_note: cashNote || "Recebido em dinheiro",
        });
        if (error) throw error;
        const result = data as { ok?: boolean; error?: string } | null;
        if (result && result.ok === false) {
          throw new Error(result.error || "Erro ao registrar pagamento em dinheiro.");
        }
        setPaid(true);
        toast.success("Pagamento em dinheiro registrado com sucesso!");
      } else {
        const { error } = await supabase.rpc("register_so_payment", {
          p_service_order_id: serviceOrderId,
          p_amount: parsedAmount,
          p_method: "dinheiro",
          p_note: cashNote || "Pagamento presencial em dinheiro",
        });
        if (error) throw error;
        setPaid(true);
        toast.success("Pagamento em dinheiro registrado com sucesso!");
      }
      setTimeout(() => {
        onPaid?.();
        onOpenChange(false);
      }, 1500);
    } catch (e: any) {
      toast.error(e?.message || "Erro ao registrar pagamento em dinheiro.");
    } finally {
      setLoading(false);
    }
  };

  const copyClientPayLink = () => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const url = `${origin}/historico`;
    navigator.clipboard.writeText(url);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
    toast.success("Link do Histórico copiado para enviar ao cliente!");
  };

  const brand = detectBrand(cardNumber);
  const brandKnown = cardNumber.replace(/\D/g, "").length >= 6;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg border-white/10 bg-[#0f0f0f] text-white p-0 shadow-2xl">
        {/* Top Header (sticky: acompanha o scroll do modal) */}
        <div className="sticky top-0 z-10 border-b border-white/10 bg-[#141414] p-5">
          <div className="flex items-center justify-between">
            <div>
              <DialogTitle className="font-bebas text-2xl tracking-wide text-white">
                {targetItem ? "Cobrar Item" : "Cobrar Serviço"}
              </DialogTitle>
              <p className="text-xs text-white/50">{serviceName}</p>
            </div>
            <div className="text-right">
              <span className="text-[10px] uppercase text-white/40 block">Restante a pagar</span>
              <span className="font-oswald text-xl font-bold" style={{ color: primary }}>
                R$ {remainingAmount.toFixed(2).replace(".", ",")}
              </span>
            </div>
          </div>

          {/* Banner de Taxa da Plataforma (não se aplica à cobrança direta de item) */}
          {!targetItem && (
          <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs">
            <span className="text-white/60">Taxa da plataforma:</span>
            {isOffer ? (
              <span className="font-medium text-[#C9A84C]">Comissão fixa da oferta</span>
            ) : platformFeePct === 4.49 ? (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                <Crown className="h-3.5 w-3.5" /> 4,49% (Plano Pago)
              </span>
            ) : (
              <div className="flex items-center gap-2">
                <span className="font-medium text-amber-400">10,0% (Plano Básico)</span>
                {mode === "partner" && (
                  <Link
                    href="/parceiro/planos"
                    className="text-[10px] text-[#C9A84C] underline hover:text-white"
                  >
                    Baixar p/ 4,49%
                  </Link>
                )}
              </div>
            )}
          </div>
          )}

          {/* Alerta: Cliente tem conta no sistema */}
          {clientHasAccount && (
            <div className="mt-2.5 flex items-center justify-between rounded-xl border border-blue-500/30 bg-blue-500/10 p-2.5 text-xs text-blue-200">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0" />
                <span>Cliente cadastrado: pode pagar pelo <strong>Histórico</strong>.</span>
              </div>
              <button
                type="button"
                onClick={copyClientPayLink}
                className="flex items-center gap-1 rounded bg-blue-500/20 px-2 py-1 text-[11px] font-medium text-blue-300 hover:bg-blue-500/30"
              >
                {linkCopied ? "Copiado!" : "Copiar link"}
              </button>
            </div>
          )}
        </div>

        {paid ? (
          <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
            <CheckCircle2 className="h-16 w-16 text-[#22c55e] mb-3 animate-bounce" />
            <h3 className="font-bebas text-2xl text-white">Pagamento Aprovado!</h3>
            <p className="text-xs text-white/60 mt-1">
              O saldo do serviço foi atualizado e registrado com sucesso.
            </p>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            {/* Seletor de Valor (se parcial permitido) */}
            <div className="space-y-1">
              <Label className="text-xs text-white/60">Valor a ser cobrado agora (R$)</Label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                max={remainingAmount}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="border-white/10 bg-white/[0.04] text-white font-medium"
              />
            </div>

            {/* Abas de Método — conforme contexto (ver PAYMENT_TABS) */}
            <div
              className={`grid ${
                GRID_COLS[visibleTabs.length] || "grid-cols-4"
              } gap-1.5 rounded-xl border border-white/10 bg-black/40 p-1`}
            >
              {visibleTabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      if (tab.id === "pix") setQrCode(null);
                    }}
                    className={`flex flex-col items-center justify-center gap-1 py-2 rounded-lg text-xs font-medium transition-all ${
                      activeTab === tab.id
                        ? "bg-[#C9A84C]/20 border border-[#C9A84C]/50 text-[#C9A84C]"
                        : "text-white/50 hover:text-white"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Conteúdo da Aba 1: PIX */}
            {activeTab === "pix" && (
              <div className="space-y-3 py-1">
                {qrCode ? (
                  <div className="flex flex-col items-center gap-3">
                    {qrBase64 && (
                      <div className="rounded-xl border border-white/10 bg-white p-3 shadow-lg">
                        <img
                          src={`data:image/png;base64,${qrBase64}`}
                          alt="QR Code PIX"
                          className="h-44 w-44 object-contain"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={copyPix}
                      className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-medium text-white hover:bg-white/[0.08]"
                    >
                      {copied ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#22c55e]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#C9A84C]" />
                      )}
                      {copied ? "Código PIX Copiado!" : "Copiar Chave Copia e Cola"}
                    </button>
                    <p className="text-[11px] text-white/40 text-center">
                      Peça ao cliente para escanear no app do banco. A aprovação é imediata.
                    </p>
                  </div>
                ) : (
                  <div className="text-center py-4 space-y-3">
                    <p className="text-xs text-white/60">
                      Gera uma cobrança PIX com QR Code oficial na tela para o cliente pagar na hora.
                    </p>
                    <button
                      type="button"
                      onClick={payPix}
                      disabled={loading || !isValidAmount}
                      className="btn-premium-red mx-auto flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold"
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <QrCode className="h-4 w-4" />
                      )}
                      Gerar QR Code PIX
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Conteúdo da Aba 2: Cartão por Aproximação (NFC / Tap to Pay) — admin e parceiro */}
            {activeTab === "card_tap" && (
              <div className="space-y-3 py-1">
                {/* Status do Hardware NFC */}
                {hasNfcHardware === false ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1.5">
                    <div className="flex items-center gap-1.5 font-medium text-amber-300">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>Sensor NFC não detectado neste aparelho</span>
                    </div>
                    <p className="text-amber-200/80">
                      O seu dispositivo atual não possui leitor NFC ou está desativado nas configurações do Android.
                    </p>
                    <p className="text-[11px] text-white/60">
                      💡 Alternativa: Você pode usar a aba <strong>PIX</strong> ou a maquininha física do Mercado Pago.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 space-y-2">
                    <div className="flex items-center gap-1.5 font-medium text-emerald-300">
                      <Radio className="h-4 w-4 shrink-0 animate-pulse" />
                      <span>Suporte a Aproximação (NFC) Ativo</span>
                    </div>
                    <p className="text-emerald-200/80">
                      Cobrança presencial por aproximação no celular ou maquininha Point. O cliente encosta o cartão no verso do aparelho.
                    </p>
                  </div>
                )}

                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <Smartphone className="h-8 w-8 text-[#C9A84C] shrink-0" />
                    <div className="text-xs space-y-1">
                      <p className="font-semibold text-white">Mercado Pago Point Tap (Cobrar no Celular)</p>
                      <p className="text-white/50">
                        Transforma seu celular Android com NFC em maquininha de cartão sem precisar digitar dados.
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        // Deep link do app Mercado Pago para cobrar com Point Tap
                        window.open("mercadopago://", "_blank");
                        toast.info("Abrindo o app Mercado Pago para aproximação...");
                      }}
                      className="flex items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2.5 text-xs font-bold text-black hover:bg-[#C9A84C]/90"
                    >
                      <Radio className="h-4 w-4" />
                      Abrir Point Tap no Celular
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const origin = typeof window !== "undefined" ? window.location.origin : "";
                        const url = `${origin}/historico`;
                        navigator.clipboard.writeText(url);
                        toast.success("Link para aproximação via carteira digital copiado!");
                      }}
                      className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-xs text-white/70 hover:bg-white/[0.06]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Cobrar por Google Pay / Apple Pay do Cliente
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Conteúdo da Aba 3: Cartão Manual (Inserir dados) — NUNCA no parceiro */}
            {activeTab === "card_manual" && !isPartner && (
              <div className="space-y-3 py-1">
                <div className="space-y-1">
                  <Label className="text-xs text-white/60">Número do cartão</Label>
                  <div className="relative">
                    <Input
                      inputMode="numeric"
                      placeholder="0000 0000 0000 0000"
                      value={cardNumber}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "").slice(0, 16);
                        setCardNumber(v.replace(/(\d{4})(?=\d)/g, "$1 "));
                      }}
                      className="border-white/10 bg-white/[0.04] pr-16 text-white text-xs"
                    />
                    {brandKnown && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#C9A84C]">
                        {BRAND_LABEL[brand]}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-white/60">Nome impresso no cartão</Label>
                  <Input
                    placeholder="Como impresso no cartão"
                    value={cardName}
                    onChange={(e) => setCardName(e.target.value.toUpperCase())}
                    className="border-white/10 bg-white/[0.04] text-white text-xs"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-white/60">Validade</Label>
                    <Input
                      inputMode="numeric"
                      placeholder="MM/AA"
                      value={cardExpiry}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                        setCardExpiry(v.length >= 3 ? `${v.slice(0, 2)}/${v.slice(2)}` : v);
                      }}
                      className="border-white/10 bg-white/[0.04] text-white text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-white/60">CVV</Label>
                    <Input
                      inputMode="numeric"
                      placeholder="123"
                      value={cardCvv}
                      onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      className="border-white/10 bg-white/[0.04] text-white text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-white/60">CPF Titular</Label>
                    <Input
                      inputMode="numeric"
                      placeholder="000.000.000-00"
                      value={cardCpf}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "").slice(0, 11);
                        setCardCpf(
                          v
                            .replace(/(\d{3})(\d)/, "$1.$2")
                            .replace(/(\d{3})(\d)/, "$1.$2")
                            .replace(/(\d{3})(\d{1,2})$/, "$1-$2")
                        );
                      }}
                      className="border-white/10 bg-white/[0.04] text-white text-xs"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1.5 text-[10px] text-white/40">
                  <Lock className="h-3 w-3 text-emerald-400" />
                  <span>Tokenizado com segurança pelo Mercado Pago. Dados não ficam salvos.</span>
                </div>

                <button
                  type="button"
                  onClick={payCardManual}
                  disabled={loading || !isValidAmount}
                  className="btn-premium-red w-full flex items-center justify-center gap-2 py-2.5 text-xs font-semibold mt-2"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CreditCard className="h-4 w-4" />
                  )}
                  Processar Pagamento (R$ {parsedAmount.toFixed(2).replace(".", ",")})
                </button>
              </div>
            )}

            {/* Conteúdo da Aba 4: Dinheiro Físico */}
            {activeTab === "cash" && (
              <div className="space-y-3 py-1">
                <p className="text-xs text-white/60">
                  O cliente pagou em dinheiro físico / espécie em mãos. Registre para dar baixa no valor restante.
                </p>
                <div className="space-y-1">
                  <Label className="text-xs text-white/60">Observação (opcional)</Label>
                  <Input
                    placeholder="Ex: Recebido em espécie na conclusão da visita"
                    value={cashNote}
                    onChange={(e) => setCashNote(e.target.value)}
                    className="border-white/10 bg-white/[0.04] text-white text-xs"
                  />
                </div>

                <button
                  type="button"
                  onClick={payCashManual}
                  disabled={loading || !isValidAmount}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Banknote className="h-4 w-4" />
                  )}
                  Confirmar Recebimento em Dinheiro
                </button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
