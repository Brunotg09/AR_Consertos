"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, QrCode, CreditCard, Copy, CheckCircle2, Lock } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { resolvePaymentOutcome } from "@/lib/order-status";
import {
  clearClientIntentId,
  getOrCreateClientIntentId,
} from "@/lib/payment-intent";
import {
  BRAND_LABEL,
  MP_PUBLIC_KEY,
  detectBrand,
  formatCardNumber,
  formatExpiry,
  loadMpSdk,
  resolvePaymentMethodId,
} from "@/lib/mercadopago-client";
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

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serviceOrderId: string;
  serviceName: string;
  remainingAmount: number;
  onPaid?: () => void;
}

type Method = "pix" | "debit_card" | "credit_card";

/**
 * Modal de pagamento do cliente (PIX / cartão) via /api/mercadopago/pay.
 * PIX: parcial ou integral. Débito: parcial. Crédito: apenas integral.
 */
export default function PaymentDialog({
  open,
  onOpenChange,
  serviceOrderId,
  serviceName,
  remainingAmount,
  onPaid,
}: Props) {
  const [method, setMethod] = useState<Method>("pix");
  const [amount, setAmount] = useState(String(remainingAmount.toFixed(2)));
  const [loading, setLoading] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [qrBase64, setQrBase64] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paid, setPaid] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Valor já pago no início da cobrança (confirma também pagamentos parciais). */
  const baselinePaidRef = useRef<number | null>(null);

  // Cartão (tokenizado no browser via SDK do Mercado Pago)
  const [cardNumber, setCardNumber] = useState("");
  const [cardName, setCardName] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [cardCpf, setCardCpf] = useState("");

  const { settings } = useSeasonalTheme();
  const primary = settings?.primary_color || "#C9A84C";
  const textColor = "var(--site-text-primary)";
  const mutedColor = "var(--site-text-muted)";
  const cardBg = "var(--site-card-bg)";
  const cardBorder = "var(--site-card-border)";
  const btnBg = "var(--site-btn-bg)";
  const btnText = settings?.button_text || "#ffffff";

  const parsedAmount = Number(amount.replace(",", "."));
  const isValidAmount =
    parsedAmount > 0 && parsedAmount <= remainingAmount + 0.01;
  const mustBeFull = method === "credit_card";
  const amountOk = mustBeFull
    ? Math.abs(parsedAmount - remainingAmount) < 0.01
    : isValidAmount;

  const brand = detectBrand(cardNumber);
  const brandKnown = cardNumber.replace(/\D/g, "").length >= 6 && !!BRAND_LABEL[brand];

  // Intenção estável por OS + valor + MÉTODO (retries do mesmo valor não
  // duplicam; mudar o valor ou o método — PIX→cartão — gera nova intenção
  // para o banco/MP aceitarem a nova cobrança sem replay da anterior).
  const clientIntentId = () =>
    getOrCreateClientIntentId(
      "service_order",
      serviceOrderId,
      undefined,
      parsedAmount,
      method
    );
  const clearIntent = () => clearClientIntentId("service_order", serviceOrderId);

  const reset = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    setMethod("pix");
    setAmount(String(remainingAmount.toFixed(2)));
    setQrCode(null);
    setQrBase64(null);
    setCopied(false);
    setPaid(false);
    setAwaitingConfirmation(false);
    setCardNumber("");
    setCardName("");
    setCardExpiry("");
    setCardCvv("");
    setCardCpf("");
    baselinePaidRef.current = null;
  };

  /**
   * Confirmação REAL do pagamento.
   *
   * Antes havia um `setTimeout(onPaid, 30000)` no PIX: o cliente era
   * marcado como pago 30s depois de exibir o QR, sem pagar. Agora o
   * status é lido do banco (quem grava é o webhook/apply_so_payment).
   */
  useEffect(() => {
    if (!open || !awaitingConfirmation || paid) return;

    let attempts = 0;
    const maxAttempts = 60; // ~3 min

    pollRef.current = setInterval(async () => {
      attempts += 1;
      try {
        const { data } = await supabase
          .from("service_orders")
          .select("payment_status, amount_paid")
          .eq("id", serviceOrderId)
          .maybeSingle();

        const currentPaid = Number(data?.amount_paid || 0);
        const baseline = baselinePaidRef.current;
        const newlyPaid =
          baseline !== null && currentPaid > baseline + 0.001;

        if (data?.payment_status === "paid" || newlyPaid) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setAwaitingConfirmation(false);
          clearIntent();
          setPaid(true);
          toast.success("Pagamento aprovado!");
          onPaid?.();
        } else if (attempts >= maxAttempts) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setAwaitingConfirmation(false);
          toast.info(
            "A confirmação está demorando. Acompanhe em Histórico."
          );
        }
      } catch {
        /* mantém o polling */
      }
    }, 3000);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, awaitingConfirmation, paid, serviceOrderId]);

  const handleOpenChange = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  const pay = async () => {
    if (!amountOk) {
      toast.error(
        mustBeFull
          ? "Cartão de crédito exige valor integral"
          : "Valor inválido"
      );
      return;
    }

    let cardToken: string | undefined;
    let pmId: string | undefined;

    if (method !== "pix") {
      if (!MP_PUBLIC_KEY) {
        toast.error("Pagamento por cartão não configurado (chave pública)");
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
        const mp = new MP(MP_PUBLIC_KEY, { locale: "pt-BR" });
        pmId = await resolvePaymentMethodId(mp, digits, method);
        const tokenRes = await mp.createCardToken({
          cardNumber: digits,
          cardholderName: cardName.trim(),
          cardExpirationMonth: mm.trim().padStart(2, "0"),
          cardExpirationYear: `20${yy.trim()}`,
          securityCode: cardCvv,
          identificationType: "CPF",
          identificationNumber: cardCpf.replace(/\D/g, ""),
        });
        cardToken = tokenRes?.id;
        if (!cardToken) {
          toast.error("Falha ao tokenizar o cartão.");
          return;
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        toast.error(
          msg.includes("SDK")
            ? "Falha ao carregar o Mercado Pago. Verifique sua conexão."
            : msg || "Erro ao tokenizar o cartão."
        );
        return;
      } finally {
        setLoading(false);
      }
    }

    setLoading(true);
    try {
      // Baseline ANTES de cobrar: evita confundir saldo antigo com pagamento novo.
      try {
        const { data: before } = await supabase
          .from("service_orders")
          .select("amount_paid")
          .eq("id", serviceOrderId)
          .maybeSingle();
        baselinePaidRef.current = before ? Number(before.amount_paid || 0) : null;
      } catch {
        baselinePaidRef.current = null;
      }

      const payload: Record<string, unknown> = {
        serviceOrderId,
        paymentMethod: method,
        amount: parsedAmount,
        clientIntentId: clientIntentId(),
      };
      if (method !== "pix") {
        payload.cardToken = cardToken;
        payload.cardPaymentMethodId = pmId;
        payload.installments = 1;
        payload.payerCpf = cardCpf.replace(/\D/g, "");
      }

      const res = await fetch("/api/mercadopago/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "Erro ao processar pagamento");
        return;
      }

      if (method === "pix") {
        if (data.qrCode) {
          setQrCode(data.qrCode);
          setQrBase64(data.qrCodeBase64 || null);
          toast.info("Pague com PIX para concluir");
          // Nada de marcar como pago por timer: o polling confirma.
          setAwaitingConfirmation(true);
          return;
        }
        if (data.status === "approved" || data.reused) {
          clearIntent();
          setPaid(true);
          toast.success("Pagamento aprovado!");
          onPaid?.();
          return;
        }
        toast.error(
          data?.error ||
            "Mercado Pago não retornou o QR Code PIX. Tente novamente."
        );
        return;
      }

      // HTTP 2xx não é sinônimo de aprovado: o MP devolve 201 com
      // status "pending"/"in_process" para análise de risco.
      const outcome = resolvePaymentOutcome({
        httpOk: res.ok,
        status: data?.status,
      });

      if (outcome === "approved") {
        clearIntent();
        setPaid(true);
        toast.success("Pagamento aprovado!");
        onPaid?.();
      } else if (outcome === "pending") {
        toast.info("Pagamento em análise. A confirmação chega em instantes.");
        setAwaitingConfirmation(true);
      } else {
        toast.error(data?.error || "Pagamento recusado");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      toast.error(
        msg.includes("SDK")
          ? "Falha ao carregar o Mercado Pago. Verifique sua conexão."
          : "Erro de conexão"
      );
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
    } catch {
      /* ignore */
    }
  };

  const methods: { value: Method; label: string; icon: React.ReactNode; note: string }[] = [
    {
      value: "pix",
      label: "PIX",
      icon: <QrCode className="h-4 w-4" />,
      note: "Aprovação imediata · valor parcial permitido",
    },
    {
      value: "debit_card",
      label: "Cartão de Débito",
      icon: <CreditCard className="h-4 w-4" />,
      note: "Valor parcial permitido",
    },
    {
      value: "credit_card",
      label: "Cartão de Crédito",
      icon: <CreditCard className="h-4 w-4" />,
      note: "Somente valor integral",
    },
  ];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-white/10 bg-[#0f0f0f] text-white sm:max-w-md" style={{ backgroundColor: cardBg, color: textColor }}>
        <DialogHeader>
          <DialogTitle className="font-bebas text-2xl tracking-wide" style={{ color: textColor }}>
            Pagar Serviço
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3" style={{ borderColor: cardBorder, backgroundColor: cardBg }}>
            <p className="text-sm text-white/70" style={{ color: mutedColor }}>{serviceName}</p>
            <p className="mt-1 font-oswald text-lg font-bold" style={{ color: primary }}>
              Restante: R$ {remainingAmount.toFixed(2).replace(".", ",")}
            </p>
          </div>

          {paid ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <CheckCircle2 className="h-12 w-12 text-[#22c55e]" />
              <p className="text-sm text-white/70" style={{ color: textColor }}>Pagamento aprovado!</p>
            </div>
          ) : qrCode ? (
            <div className="flex flex-col items-center gap-3">
              {qrBase64 && (
                <img
                  src={`data:image/png;base64,${qrBase64}`}
                  alt="QR Code PIX"
                  className="h-48 w-48 rounded-lg bg-white p-2"
                />
              )}
              <button
                onClick={copyPix}
                className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-white/70 hover:bg-white/[0.04]"
                style={{ borderColor: cardBorder, color: mutedColor }}
              >
                {copied ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#22c55e]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" style={{ color: textColor }} />
                )}
                {copied ? "Copiado!" : "Copiar código PIX"}
              </button>
              <p className="text-[11px] text-white/40" style={{ color: mutedColor }}>
                Após pagar, o status atualiza automaticamente.
              </p>
            </div>
          ) : (
            <>
              {/* Método */}
              <div className="space-y-2">
                <Label className="text-white/70" style={{ color: mutedColor }}>Forma de pagamento</Label>
                <div className="grid gap-2">
                  {methods.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => {
                        setMethod(m.value);
                        if (m.value === "credit_card") {
                          setAmount(String(remainingAmount.toFixed(2)));
                        }
                      }}
                      className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                        method === m.value
                          ? `border-[${primary}]/50 bg-[${primary}]/10`
                          : "border-white/10 bg-white/[0.02] hover:bg-white/[0.04]"
                      }`}
                    >
                      <span style={{ color: method === m.value ? primary : mutedColor }}>
                        {m.icon}
                      </span>
                      <div className="flex-1">
                        <p className="text-sm font-medium text-white" style={{ color: textColor }}>{m.label}</p>
                        <p className="text-[11px] text-white/40" style={{ color: mutedColor }}>{m.note}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Valor */}
              <div className="space-y-2">
                <Label className="text-white/70" style={{ color: mutedColor }}>
                  Valor {mustBeFull ? "(integral)" : "(parcial permitido)"}
                </Label>
                <Input
                  type="number"
                  min="0.01"
                  step="0.01"
                  max={remainingAmount}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  disabled={mustBeFull}
                  className="border-white/10 bg-white/[0.03] text-white"
                  style={{ color: textColor }}
                />
              </div>

              {/* Cartão — tokenização no browser via SDK do Mercado Pago */}
              {method !== "pix" && (
                <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                  <div className="space-y-1.5">
                    <Label className="text-white/70">Número do cartão</Label>
                    <div className="relative">
                      <Input
                        inputMode="numeric"
                        placeholder="0000 0000 0000 0000"
                        value={cardNumber}
                        onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                        className="border-white/10 bg-white/[0.03] pr-16 text-white"
                      />
                      {brandKnown && (
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/70">
                          {BRAND_LABEL[brand]}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-white/70">Nome no cartão</Label>
                    <Input
                      placeholder="Como impresso no cartão"
                      value={cardName}
                      onChange={(e) => setCardName(e.target.value.toUpperCase())}
                      className="border-white/10 bg-white/[0.03] text-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-white/70">Validade</Label>
                      <Input
                        inputMode="numeric"
                        placeholder="MM/AA"
                        value={cardExpiry}
                        onChange={(e) => setCardExpiry(formatExpiry(e.target.value))}
                        className="border-white/10 bg-white/[0.03] text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-white/70">CVV</Label>
                      <Input
                        inputMode="numeric"
                        placeholder="123"
                        value={cardCvv}
                        onChange={(e) =>
                          setCardCvv(e.target.value.replace(/\D/g, "").slice(0, 4))
                        }
                        className="border-white/10 bg-white/[0.03] text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-white/70">CPF</Label>
                      <Input
                        inputMode="numeric"
                        placeholder="000.000.000-00"
                        value={cardCpf}
                        onChange={(e) =>
                          setCardCpf(
                            e.target.value
                              .replace(/\D/g, "")
                              .slice(0, 11)
                              .replace(/(\d{3})(\d)/, "$1.$2")
                              .replace(/(\d{3})(\d)/, "$1.$2")
                              .replace(/(\d{3})(\d{1,2})$/, "$1-$2")
                          )
                        }
                        className="border-white/10 bg-white/[0.03] text-white"
                      />
                    </div>
                  </div>
                  <p className="flex items-center gap-1.5 text-[11px] text-white/40">
                    <Lock className="h-3 w-3" />
                    Dados tokenizados pelo Mercado Pago — não passam pelos nossos servidores.
                  </p>
                </div>
              )}

              <button
                onClick={pay}
                disabled={loading || !amountOk}
                className="btn-premium-red w-full disabled:opacity-50"
                style={{
                  background: `linear-gradient(135deg, ${btnBg} 0%, ${btnBg}dd 100%)`,
                  color: btnText,
                  boxShadow: `0 4px 14px rgba(${hexToRgb(btnBg)},0.35), inset 0 1px 0 rgba(255,255,255,0.12)`,
                }}
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processando...
                  </span>
                ) : method === "pix" ? (
                  `Gerar QR Code PIX · R$ ${(parsedAmount || 0).toFixed(2).replace(".", ",")}`
                ) : (
                  `Pagar R$ ${(parsedAmount || 0).toFixed(2).replace(".", ",")}`
                )}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* Converte #RRGGBB -> "r,g,b" para rgba() */
function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  const bigint = parseInt(h, 16);
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255].join(", ");
}
