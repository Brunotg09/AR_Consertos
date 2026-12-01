"use client";

import { useEffect, useState } from "react";
import { Loader2, Users, UserCheck, Building2, FileText } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase, withTimeout } from "@/lib/supabase";
import { CATEGORY_OPTIONS } from "@/lib/partner-utils";
import { sendPush } from "@/lib/pushClient";
import { pushTemplates } from "@/lib/push-templates";

interface InitialOfferData {
  status: string;
  category: string;
  commission_percentage: number;
  offer_expires_at: string | null;
  offered_to: string[] | null;
  os_type: string;
  accepted_by: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  orderItemId: number | string | null;
  clientName: string;
  clientPhone?: string | null;
  address?: string | null;
  total: number;
  initialCategory?: string;
  initialCommission?: number | null;
  onOfferCreated?: () => void;
  // Modo edição
  mode?: "create" | "edit";
  serviceOrderId?: string;
  initialData?: InitialOfferData;
}

const OS_TYPE_OPTIONS = [
  {
    value: "ar_consertos",
    label: "AR Consertos",
    desc: "OS padrão da AR (marca travada, sem plano).",
  },
  {
    value: "partner",
    label: "OS do Parceiro",
    desc: "Parceiro usa seu modelo (sem plano = básica; Premium/Cortesia = custom).",
  },
  {
    value: "none",
    label: "Sem OS",
    desc: "Parceiro cria a OS depois (sempre OS do parceiro).",
  },
] as const;

export default function PassarParaParceiroDialog({
  open,
  onOpenChange,
  orderId,
  orderItemId,
  clientName,
  clientPhone,
  address,
  total,
  initialCategory,
  initialCommission,
  onOfferCreated,
  mode = "create",
  serviceOrderId,
  initialData,
}: Props) {
  const [category, setCategory] = useState<string>("");
  const [commission, setCommission] = useState("30");
  const [hours, setHours] = useState("24");
  const [saving, setSaving] = useState(false);
  const [partnerCount, setPartnerCount] = useState<number | null>(null);
  const [destMode, setDestMode] = useState<"all" | "specific">("all");
  const [selectedPartnerIds, setSelectedPartnerIds] = useState<string[]>([]);
  const [categoryPartners, setCategoryPartners] = useState<
    { id: string; full_name: string; mp_account_id: string | null }[]
  >([]);
  const [osType, setOsType] = useState<"ar_consertos" | "partner" | "none">(
    "ar_consertos"
  );
  const [fetchingPartners, setFetchingPartners] = useState(false);

  // Hidratação inicial (create ou edit)
  useEffect(() => {
    if (!open) return;

    if (mode === "edit" && initialData) {
      setCategory(initialData.category || "");
      setCommission(String(Math.round(initialData.commission_percentage)));
      if (initialData.offer_expires_at) {
        const diff = Math.round(
          (new Date(initialData.offer_expires_at).getTime() - Date.now()) /
            3_600_000
        );
        setHours(String(Math.max(1, diff)));
      }
      setDestMode(initialData.offered_to && initialData.offered_to.length > 0 ? "specific" : "all");
      setSelectedPartnerIds(initialData.offered_to || []);
      setOsType(initialData.os_type as "ar_consertos" | "partner" | "none");
    } else {
      if (initialCategory) setCategory(initialCategory);
      if (initialCommission && initialCommission > 0)
        setCommission(String(Math.round(initialCommission)));
      setDestMode("all");
      setSelectedPartnerIds([]);
      setOsType("ar_consertos");
    }
  }, [open, mode, initialData, initialCategory, initialCommission]);

  // Busca parceiros da categoria quando muda category (para count e lista specific)
  useEffect(() => {
    if (!open || !category) {
      setPartnerCount(null);
      setCategoryPartners([]);
      return;
    }
    const fetch = async () => {
      setFetchingPartners(true);
      try {
        const [{ count }, { data: partners }] = await Promise.all([
          withTimeout(
            () =>
              supabase
                .from("partners")
                .select("id", { count: "exact", head: true })
                .eq("active", true)
                .contains("categories", [category]),
            5000,
            { count: 0 }
          ),
          withTimeout(
            () =>
              supabase
                .from("partners")
                .select("id, full_name, mp_account_id")
                .eq("active", true)
                .contains("categories", [category])
                .order("full_name", { ascending: true })
                .limit(200),
            5000,
            { data: [] }
          ),
        ]);
        setPartnerCount(count || 0);
        setCategoryPartners((partners || []) as typeof categoryPartners);
      } catch {
        setPartnerCount(0);
        setCategoryPartners([]);
      } finally {
        setFetchingPartners(false);
      }
    };
    fetch();
  }, [open, category]);

  const togglePartner = (id: string) => {
    setSelectedPartnerIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : [...prev, id]
    );
  };

  const handleConfirm = async () => {
    if (!category) return toast.error("Selecione a categoria");
    const pct = parseFloat(commission);
    if (isNaN(pct) || pct < 0 || pct > 100) return toast.error("Comissão inválida");
    const h = parseInt(hours);
    if (isNaN(h) || h <= 0) return toast.error("Tempo de oferta inválido");

    const effectivePartnerIds =
      destMode === "specific" ? selectedPartnerIds : undefined;
    if (destMode === "specific" && (!effectivePartnerIds || effectivePartnerIds.length === 0)) {
      return toast.error("Selecione pelo menos um parceiro");
    }

    setSaving(true);
    try {
      if (mode === "create") {
        // 1. Criar OS oferecida
        const { data: soId, error: soError } = await withTimeout(
          () =>
            supabase.rpc("create_offered_service_order", {
              p_order_id: orderId,
              p_order_item_id: orderItemId,
              p_client_name: clientName,
              p_client_phone: clientPhone || null,
              p_address: address || null,
              p_total: total,
            }),
          10000,
          { data: null, error: new Error("Timeout") }
        );

        if (soError || !soId) throw soError || new Error("Falha ao criar OS");

        // 2. Criar oferta (notifica parceiros)
        const { error: offerError } = await withTimeout(
          () =>
            supabase.rpc("create_service_offer", {
              p_service_order_id: soId,
              p_category: category,
              p_commission_percentage: pct,
              p_expiration_hours: h,
              p_partner_ids: effectivePartnerIds || null,
              p_os_type: osType,
            }),
          10000,
          { error: new Error("Timeout") }
        );

        if (offerError) throw offerError;

        // Push best-effort para os alvos efetivos
        try {
          let targetIds = effectivePartnerIds;
          if (!targetIds) {
            const { data: catPartners } = await supabase
              .from("partners")
              .select("user_id")
              .eq("active", true)
              .contains("categories", [category]);
            targetIds = (catPartners || [])
              .map((p) => p.user_id)
              .filter(Boolean) as string[];
          }
          if (targetIds && targetIds.length) {
            // Template rico de oferta disponível
            const payload = pushTemplates.service_offer_available({
              category,
              expirationHours: h,
              commissionPercentage: pct,
              serviceName: clientName ? undefined : category,
              clientName,
              orderRef: String(orderId).slice(0, 6).toUpperCase(),
              estimatedValue: total,
            });

            sendPush({
              ...payload,
              userIds: targetIds,
            });
          }
        } catch {
          /* push é best-effort */
        }

        toast.success(
          `Oferta criada! ${effectivePartnerIds?.length || partnerCount} parceiro(s) notificado(s).`
        );
      } else {
        // Modo edição
        if (!serviceOrderId) throw new Error("serviceOrderId ausente");

        const { error: updateError } = await withTimeout(
          () =>
            supabase.rpc("update_service_offer", {
              p_service_order_id: serviceOrderId,
              p_category: category,
              p_commission_percentage: pct,
              p_expiration_hours: h,
              p_partner_ids: effectivePartnerIds || null,
              p_os_type: osType,
            }),
          10000,
          { error: new Error("Timeout") }
        );

        if (updateError) throw updateError;
        toast.success("Oferta atualizada com sucesso");
      }

      onOpenChange(false);
      onOfferCreated?.();
    } catch (err) {
      console.error("Erro ao criar/editar oferta:", err);
      const msg =
        (err as { message?: string })?.message ||
        (err instanceof Error ? err.message : "") ||
        "";
      toast.error(
        msg && !msg.includes("[object Object]") && msg !== "Timeout"
          ? `Erro: ${msg}`
          : mode === "create"
            ? "Erro ao criar oferta de serviço"
            : "Erro ao atualizar oferta"
      );
    } finally {
      setSaving(false);
    }
  };

  const isOfferAccepted = mode === "edit" && initialData?.status !== "offered";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#C9A84C]" />
            {mode === "edit" ? "Editar Oferta" : "Passar para Parceiro"}
          </DialogTitle>
        </DialogHeader>

        <p className="text-sm text-white/50">
          {clientName} — {total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
        </p>

        <div className="space-y-4">
          <div>
            <Label>Categoria *</Label>
            <Select value={category} onValueChange={setCategory} disabled={isOfferAccepted}>
              <SelectTrigger className="mt-1">
                <SelectValue placeholder="Selecione a categoria" />
              </SelectTrigger>
              <SelectContent className="bg-[#1a1a1a] border-white/10">
                {CATEGORY_OPTIONS.map((c) => (
                  <SelectItem key={c.value} value={c.value} className="text-white text-xs">
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isOfferAccepted && (
              <p className="mt-1 text-xs text-white/40">
                Categoria travada: oferta já foi aceita.
              </p>
            )}
            {partnerCount != null && (
              <p className={`mt-1 text-xs ${partnerCount === 0 ? "text-red-400" : "text-green-400"}`}>
                {fetchingPartners
                  ? "Buscando parceiros..."
                  : partnerCount === 0
                    ? "Nenhum parceiro ativo nesta categoria"
                    : `${partnerCount} parceiro(s) ativo(s) nesta categoria`}
              </p>
            )}
          </div>

          {/* Destino da oferta */}
          <div>
            <Label>Destino da oferta</Label>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setDestMode("all")}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  destMode === "all"
                    ? "border-[#C9A84C] bg-[#C9A84C]/10"
                    : "border-white/10 hover:border-white/20"
                }`}
                disabled={isOfferAccepted}
              >
                <div className="flex items-center gap-2">
                  <Building2 className={`h-4 w-4 ${destMode === "all" ? "text-[#C9A84C]" : "text-white/40"}`} />
                  <span className="font-medium text-white">Todos da categoria</span>
                </div>
                <p className="mt-1 text-xs text-white/50">
                  Notifica todos os parceiros ativos da categoria selecionada
                </p>
              </button>
              <button
                type="button"
                onClick={() => setDestMode("specific")}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  destMode === "specific"
                    ? "border-[#C9A84C] bg-[#C9A84C]/10"
                    : "border-white/10 hover:border-white/20"
                }`}
                disabled={isOfferAccepted || partnerCount === 0}
              >
                <div className="flex items-center gap-2">
                  <UserCheck className={`h-4 w-4 ${destMode === "specific" ? "text-[#C9A84C]" : "text-white/40"}`} />
                  <span className="font-medium text-white">Parceiros específicos</span>
                </div>
                <p className="mt-1 text-xs text-white/50">
                  {partnerCount === 0
                    ? "Nenhum parceiro disponível"
                    : `Escolha entre ${partnerCount} parceiro(s) ativo(s)`}
                </p>
              </button>
            </div>

            {destMode === "specific" && !fetchingPartners && (
              <div className="mt-3 max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.02] p-3">
                {categoryPartners.length === 0 ? (
                  <p className="text-center text-white/40 text-sm py-4">
                    Nenhum parceiro ativo nesta categoria
                  </p>
                ) : (
                  <div className="space-y-2">
                    {categoryPartners.map((p) => (
                      <label
                        key={p.id}
                        className="flex items-center gap-3 rounded-lg p-2.5 hover:bg-white/[0.04] transition-colors cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedPartnerIds.includes(p.id)}
                          onChange={() => togglePartner(p.id)}
                          className="h-4 w-4 rounded border-white/5 bg-white/[0.03] text-[#C9A84C] focus:ring-[#C9A84C]"
                        />
                        <span className="text-sm text-white flex-1 truncate">{p.full_name}</span>
                        {p.mp_account_id && (
                          <span className="text-[10px] text-green-400 px-1.5 py-0.5 rounded bg-green-500/10">
                            MP conectado
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            {destMode === "specific" && selectedPartnerIds.length > 0 && (
              <p className="mt-2 text-xs text-green-400">
                {selectedPartnerIds.length} parceiro(s) selecionado(s)
              </p>
            )}
          </div>

          {/* Tipo de OS */}
          <div>
            <Label>Tipo de OS *</Label>
            <div className="mt-2 grid gap-2">
              {OS_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setOsType(opt.value)}
                  disabled={isOfferAccepted}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    osType === opt.value
                      ? "border-[#C9A84C] bg-[#C9A84C]/10"
                      : "border-white/10 hover:border-white/20"
                  } ${isOfferAccepted ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  <div className="flex items-start gap-3">
                    <div className={`flex-shrink-0 mt-0.5 h-4 w-4 rounded border-2 ${
                      osType === opt.value
                        ? "border-[#C9A84C] bg-[#C9A84C]"
                        : "border-white/10"
                    } ${osType === opt.value ? "flex items-center justify-center" : ""}`}>
                      {osType === opt.value && (
                        <FileText className="h-2.5 w-2.5 text-black" />
                      )}
                    </div>
                    <div>
                      <p className="font-medium text-white">{opt.label}</p>
                      <p className="text-xs text-white/50">{opt.desc}</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
            {isOfferAccepted && (
              <p className="mt-1 text-xs text-white/40">
                Tipo de OS travado: oferta já foi aceita.
              </p>
            )}
          </div>

          <div>
            <Label>Comissão da empresa (%) *</Label>
            <input
              type="number"
              min={0}
              max={100}
              value={commission}
              onChange={(e) => setCommission(e.target.value)}
              disabled={isOfferAccepted}
              className="mt-1 w-full rounded-md border border-white/10 bg-transparent px-3 py-2 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-50"
            />
            <p className="mt-1 text-xs text-white/40">
              Parceiro recebe:{" "}
              {(total * (1 - (parseFloat(commission) || 0) / 100)).toLocaleString("pt-BR", {
                style: "currency",
                currency: "BRL",
              })}
            </p>
          </div>

          <div>
            <Label>Tempo de oferta (horas) *</Label>
            <Select value={hours} onValueChange={setHours} disabled={isOfferAccepted}>
              <SelectTrigger className="mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-[#1a1a1a] border-white/10">
                {["1", "2", "4", "8", "12", "24", "48", "72"].map((h) => (
                  <SelectItem key={h} value={h} className="text-white text-xs">
                    {h} hora(s)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <button
            onClick={() => onOpenChange(false)}
            disabled={saving}
            className="rounded-xl border border-white/10 px-4 py-2 text-sm text-white/60"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirm}
            disabled={saving || !category || (destMode === "specific" && selectedPartnerIds.length === 0)}
            className="btn-premium-red flex items-center gap-2 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === "create" ? "Criar Oferta" : "Salvar Alterações"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}