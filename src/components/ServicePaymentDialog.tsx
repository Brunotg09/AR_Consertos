"use client";

import {
  clearClientIntentId,
  getOrCreateClientIntentId,
} from "@/lib/payment-intent";
import {
  BRAND_LABEL,
  MP_PUBLIC_KEY,
  detectBrand,
  loadMpSdk,
  resolvePaymentMethodId,
} from "@/lib/mercadopago-client";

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
  /** Tipo do item alvo ("produto" | "servico"): produto exige pagamento integral. */
  itemType?: string | null;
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

interface ManualPaymentBoxProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  buttonLabel: string;
  note: string;
  onNoteChange: (value: string) => void;
  onConfirm: () => void;
  loading: boolean;
  disabled: boolean;
}

/**
 * Registro manual de pagamento recebido "por fora" (sem chamar o Mercado Pago).
 * Usado nas abas PIX, Aproximação e Cartão (somente admin — ver `registerManualPayment`).
 */
function ManualPaymentBox({
  icon: Icon,
  title,
  description,
  buttonLabel,
  note,
  onNoteChange,
  onConfirm,
  loading,
  disabled,
}: ManualPaymentBoxProps) {
  return (
    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 space-y-2.5">
      <div className="flex items-start gap-2.5">
        <Icon className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs space-y-0.5">
          <p className="font-semibold text-emerald-200">{title}</p>
          <p className="text-white/50 leading-relaxed">{description}</p>
        </div>
      </div>
      <Input
        placeholder="Observação (opcional) — ex: recebido por fora"
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
        className="border-white/10 bg-white/[0.04] text-white text-xs h-9"
      />
      <button
        type="button"
        onClick={onConfirm}
        disabled={disabled || loading}
        className="w-full flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-600/90 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Icon className="h-4 w-4" />
        )}
        {buttonLabel}
      </button>
    </div>
  );
}

export default function ServicePaymentDialog({
  open,
  onOpenChange,
  serviceOrderId,
  orderId,
  orderItemId,
  itemType,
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
  /** Produto só pode ser cobrado pelo valor integral (regra do /api/mercadopago/pay). */
  const requiresFullPayment = targetItem && itemType === "produto";
  const isPartner = mode === "partner";
  /** Alvo da intenção de pagamento (mesma convenção do /api/mercadopago/pay). */
  const intentTargetType = targetItem ? "order_item" : "service_order";
  const intentTargetId = targetItem ? orderItemId! : serviceOrderId!;
  const clearIntent = () => clearClientIntentId(intentTargetType, intentTargetId);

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
  const [cardType, setCardType] = useState<"credit_card" | "debit_card">("credit_card");
  const [cardNumber, setCardNumber] = useState("");
  const [cardName, setCardName] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [cardCpf, setCardCpf] = useState("");
  /** Observação dos registros manuais (por fora) — compartilhada entre as abas. */
  const [manualNote, setManualNote] = useState("");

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
          clearIntent();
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
  const validNumber = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const exceedsRemaining = validNumber && parsedAmount > remainingAmount + 0.01;
  const isValidAmount = validNumber && !exceedsRemaining;
  const amountError = !validNumber
    ? "Informe um valor válido."
    : exceedsRemaining
    ? "Valor maior que o restante a pagar."
    : null;
  // Produto via Mercado Pago (PIX/cartão) exige valor integral; registro manual
  // "por fora" aceita parcial (a RPC marca o item como pago_parcial).
  const productNeedsFull =
    requiresFullPayment &&
    isValidAmount &&
    Math.abs(parsedAmount - remainingAmount) > 0.01;
  const isMpAmountValid = isValidAmount && !productNeedsFull;
  const mpAmountError = productNeedsFull
    ? "Produtos devem ser pagos no valor integral."
    : amountError;

  /** Payload comum da cobrança: item de pedido (sem OS) ou OS de serviço. */
  const chargePayload = (method: string, extra?: Record<string, unknown>) => ({
    ...(targetItem
      ? { orderItemId, paymentMethod: method }
      : { serviceOrderId, paymentMethod: method }),
    // Mesma intenção em retries/duplo clique do MESMO valor+método; se o
    // valor mudar (cobrança parcial) ou o método (PIX→cartão), o helper
    // gera uma nova intenção — evita o MP replayar a cobrança anterior.
    clientIntentId: getOrCreateClientIntentId(
      intentTargetType,
      intentTargetId,
      undefined,
      parsedAmount,
      method
    ),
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
    setCardType("credit_card");
    setCardNumber("");
    setCardName("");
    setCardExpiry("");
    setCardCvv("");
    setCardCpf("");
    setManualNote("");
    setActiveTab("pix");
  };

  const handleOpenChange = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  // Estado sempre limpo ao abrir/trocar de alvo: fechamentos programáticos
  // (após pagamento) chamam onOpenChange direto e não passam por handleOpenChange.
  useEffect(() => {
    if (open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, orderItemId, serviceOrderId]);

  // 1. Processar PIX
  const payPix = async () => {
    if (!isMpAmountValid) {
      toast.error(mpAmountError || "Informe um valor válido.");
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
        return;
      }
      // Intenção já aprovada (ex.: pagamento anterior confirmado): não há QR.
      if (data.status === "approved" || data.reused) {
        clearIntent();
        setPaid(true);
        toast.success("Pagamento aprovado!");
        setTimeout(() => {
          onPaid?.();
          onOpenChange(false);
        }, 1500);
        return;
      }
      toast.error(
        data?.error ||
          "Mercado Pago não retornou o QR Code PIX. Tente novamente."
      );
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
    if (!isMpAmountValid) {
      toast.error(mpAmountError || "Informe um valor válido.");
      return;
    }
    if (cardType === "credit_card" && parsedAmount < remainingAmount - 0.01) {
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
      if (!MP_PUBLIC_KEY) {
        toast.error("Chave pública do Mercado Pago não configurada.");
        return;
      }
      const mp = new MP(MP_PUBLIC_KEY, { locale: "pt-BR" });
      const pmId = await resolvePaymentMethodId(mp, digits, cardType);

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
          chargePayload(cardType, {
            cardToken,
            cardPaymentMethodId: pmId,
            installments: 1,
            payerCpf: cardCpf.replace(/\D/g, ""),
          })
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "Pagamento recusado.");
        return;
      }

      if (data.status === "approved") {
        clearIntent();
        setPaid(true);
        toast.success("Pagamento aprovado!");
        setTimeout(() => {
          onPaid?.();
          handleOpenChange(false);
        }, 1500);
      } else {
        toast.info("Pagamento em análise pelo Mercado Pago.");
        onPaid?.();
        handleOpenChange(false);
      }
    } catch (e: any) {
      toast.error(e?.message || "Erro ao processar cartão.");
    } finally {
      setLoading(false);
    }
  };

  // 3. Registro manual de pagamento recebido por fora (sem Mercado Pago)
  //    O método é o do banco: order_items/service_orders só aceitam
  //    'dinheiro' | 'pix' | 'cartao'. Aproximação e Cartão viram 'cartao'.
  const registerManualPayment = async (
    method: "pix" | "cartao" | "dinheiro",
    defaultNote: string,
    successMessage: string
  ) => {
    if (!isValidAmount) {
      toast.error(amountError || "Informe um valor válido.");
      return;
    }
    setLoading(true);
    try {
      const note = manualNote.trim() || defaultNote;
      if (targetItem) {
        // Item de pedido: crédito atômico no próprio item (mesma RPC do webhook)
        const { data, error } = await supabase.rpc("credit_order_item_payment", {
          p_order_item_id: orderItemId,
          p_amount: parsedAmount,
          p_method: method,
          p_mp_payment_id: null,
          p_note: note,
        });
        if (error) throw error;
        const result = data as { ok?: boolean; error?: string } | null;
        if (result && result.ok === false) {
          throw new Error(result.error || "Erro ao registrar o pagamento.");
        }
      } else {
        const { error } = await supabase.rpc("register_so_payment", {
          p_service_order_id: serviceOrderId,
          p_amount: parsedAmount,
          p_method: method,
          p_note: note,
        });
        if (error) throw error;
      }
      clearIntent();
      setPaid(true);
      toast.success(successMessage);
      setTimeout(() => {
        onPaid?.();
        handleOpenChange(false);
      }, 1500);
    } catch (e: any) {
      toast.error(e?.message || "Erro ao registrar o pagamento.");
    } finally {
      setLoading(false);
    }
  };

  // 3a. PIX recebido por fora
  const payPixManual = () =>
    registerManualPayment(
      "pix",
      targetItem ? "Recebido por fora (PIX)" : "Pagamento PIX recebido por fora",
      "Pagamento PIX registrado com sucesso!"
    );

  // 3b. Cartão por aproximação recebido por fora
  const payCardTapManual = () =>
    registerManualPayment(
      "cartao",
      targetItem
        ? "Recebido por fora (Aproximação)"
        : "Pagamento por aproximação recebido por fora",
      "Pagamento no cartão registrado com sucesso!"
    );

  // 3c. Cartão (maquininha/link externo) recebido por fora
  const payCardManualOffline = () =>
    registerManualPayment(
      "cartao",
      targetItem ? "Recebido por fora (Cartão)" : "Pagamento em cartão recebido por fora",
      "Pagamento no cartão registrado com sucesso!"
    );

  // 3d. Registrar Dinheiro Físico / Manual
  const payCashManual = () =>
    registerManualPayment(
      "dinheiro",
      targetItem ? "Recebido em dinheiro" : "Pagamento presencial em dinheiro",
      "Pagamento em dinheiro registrado com sucesso!"
    );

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
            {/* Seletor de Valor (parcial permitido; produto via MP exige integral) */}
            <div className="space-y-1">
              <Label className="text-xs text-white/60">Valor a ser cobrado agora (R$)</Label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                max={remainingAmount}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  // QR de outro valor não pode continuar visível.
                  if (qrCode) {
                    setQrCode(null);
                    setQrBase64(null);
                    setCopied(false);
                  }
                }}
                className="border-white/10 bg-white/[0.04] text-white font-medium"
              />
              {requiresFullPayment && (
                <p className="text-[11px] text-amber-300/80">
                  PIX e Cartão pelo Mercado Pago exigem o valor integral. O registro
                  manual por fora aceita valor parcial.
                </p>
              )}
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
                      disabled={loading || !isMpAmountValid}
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

                {!isPartner && (
                  <ManualPaymentBox
                    icon={QrCode}
                    title="Recebimento por fora (PIX)"
                    description="O cliente já pagou o PIX por outra chave ou maquininha? Registre o valor recebido sem gerar cobrança no Mercado Pago."
                    buttonLabel="Registrar PIX recebido por fora"
                    note={manualNote}
                    onNoteChange={setManualNote}
                    onConfirm={payPixManual}
                    loading={loading}
                    disabled={!isValidAmount}
                  />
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

                {!isPartner && (
                  <ManualPaymentBox
                    icon={Radio}
                    title="Recebimento por fora (Aproximação)"
                    description="Já recebeu o cartão por aproximação em outra maquininha? Registre o pagamento manualmente, sem chamar o Mercado Pago."
                    buttonLabel="Registrar recebido por fora"
                    note={manualNote}
                    onNoteChange={setManualNote}
                    onConfirm={payCardTapManual}
                    loading={loading}
                    disabled={!isValidAmount}
                  />
                )}
              </div>
            )}

            {/* Conteúdo da Aba 3: Cartão Manual (Inserir dados) — NUNCA no parceiro */}
            {activeTab === "card_manual" && !isPartner && (
              <div className="space-y-3 py-1">
                <div className="space-y-1">
                  <Label className="text-xs text-white/60">Tipo de cartão</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "credit_card", label: "Crédito" },
                        { id: "debit_card", label: "Débito" },
                      ] as const
                    ).map((opt) => {
                      const selected = cardType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={loading}
                          onClick={() => setCardType(opt.id)}
                          className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-all disabled:opacity-50 ${
                            selected
                              ? "border-[#C9A84C] bg-[#C9A84C]/15 text-[#E8D48A]"
                              : "border-white/10 bg-white/[0.03] text-white/60 hover:bg-white/[0.06]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {cardType === "credit_card" && parsedAmount < remainingAmount - 0.01 && (
                    <p className="text-[10px] text-amber-300">
                      Crédito exige o valor integral restante. Para pagamento parcial use PIX ou débito.
                    </p>
                  )}
                </div>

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
                  disabled={loading || !isMpAmountValid}
                  className="btn-premium-red w-full flex items-center justify-center gap-2 py-2.5 text-xs font-semibold mt-2"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CreditCard className="h-4 w-4" />
                  )}
                  Processar Pagamento (R$ {parsedAmount.toFixed(2).replace(".", ",")})
                </button>

                <ManualPaymentBox
                  icon={CreditCard}
                  title="Recebimento por fora (Cartão)"
                  description="O cliente já pagou no cartão por outra maquininha ou link? Registre o pagamento manualmente, sem preencher os dados do cartão."
                  buttonLabel="Registrar cartão recebido por fora"
                  note={manualNote}
                  onNoteChange={setManualNote}
                  onConfirm={payCardManualOffline}
                  loading={loading}
                  disabled={!isValidAmount}
                />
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
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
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
