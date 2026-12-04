"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

export type RefundTargetType = "order_item" | "order" | "service_order";

interface RefundPaymentButtonProps {
  targetType: RefundTargetType;
  targetId: string;
  /** Saldo pago conhecido pela tela (apenas exibição/limite). */
  maxAmount?: number;
  label?: string;
  onRefunded?: (result: Record<string, unknown>) => void;
}

function newRefundId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // fallback no formato uuid v4 (o servidor valida o formato)
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * T8 — reembolso administrativo.
 *
 * O `client_refund_id` é gerado UMA vez por abertura do diálogo e mantido
 * durante o envio: duplo clique (ou reenvio por rede instável) usa a MESMA
 * chave, então o backend reembolsa uma única vez.
 */
export default function RefundPaymentButton({
  targetType,
  targetId,
  maxAmount,
  label = "Reembolsar",
  onRefunded,
}: RefundPaymentButtonProps) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [refundId, setRefundId] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    setRefundId(newRefundId());
    setAmount(maxAmount && maxAmount > 0 ? maxAmount.toFixed(2) : "");
    setReason("");
  }, [open, maxAmount]);

  const parsedAmount = Number(String(amount).replace(/\./g, "").replace(",", "."));
  const exceedsBalance =
    typeof maxAmount === "number" && maxAmount > 0 && parsedAmount > maxAmount;

  async function handleSubmit() {
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error("Informe um valor válido");
      return;
    }
    if (reason.trim().length < 5) {
      toast.error("Informe o motivo do reembolso (mínimo 5 caracteres)");
      return;
    }
    if (exceedsBalance) {
      toast.error("Valor acima do saldo pago");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/admin/payments/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_type: targetType,
          target_id: targetId,
          amount: parsedAmount,
          reason: reason.trim(),
          client_refund_id: refundId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

      if (!res.ok) {
        toast.error(String(data?.error ?? "Não foi possível reembolsar"));
        return; // refundId mantido: novo clique repete a MESMA chave
      }

      toast.success("Reembolso registrado");
      setOpen(false);
      onRefunded?.(data);
    } catch {
      toast.error("Falha de rede. Tente novamente (a repetição é idempotente).");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 hover:text-red-300"
        >
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="bg-[#0b0b12] border-white/10 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reembolsar pagamento</DialogTitle>
          <DialogDescription className="text-white/60">
            O reembolso é enviado ao Mercado Pago primeiro. Só depois o
            sistema atualiza o saldo — valor acima do saldo é recusado.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="refund-amount">Valor (R$)</Label>
            <Input
              id="refund-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0,00"
            />
            {typeof maxAmount === "number" && maxAmount > 0 && (
              <p className="text-xs text-white/40">
                Saldo pago: R$ {maxAmount.toFixed(2)}
                {exceedsBalance && (
                  <span className="text-red-400"> — acima do saldo</span>
                )}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="refund-reason">Motivo</Label>
            <Textarea
              id="refund-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: cliente desistiu da compra"
              rows={3}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={saving || exceedsBalance}
            className="bg-red-500/20 text-red-400 hover:bg-red-500/30"
          >
            {saving ? "Enviando..." : "Confirmar reembolso"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
