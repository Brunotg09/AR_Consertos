"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter, usePathname } from "next/navigation";

// Force dynamic rendering (uses PrivateLayout which uses usePathname)
export const dynamic = "force-dynamic";

import {
  ArrowLeft, User, MapPin, Calendar, Clock, CheckCircle, XCircle,
  FileText, Phone, Camera, Trash2, Pen, Loader2, Check, Wallet, ImagePlus, CreditCard,
  Star,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { compressImageToWebP, signServiceOrderPhotoUrls } from "@/lib/imageUtils";
import {
  saveServiceProgress,
  deleteServicePhotoFile,
  SERVICE_PHOTOS_BUCKET,
} from "@/lib/serviceProgress";
import { downloadServiceOrderOS } from "@/lib/serviceOrderOSClient";
import { formatBRL, PAYMENT_STATUS_LABELS } from "@/lib/partner-utils";
import EquipeValoresSection from "@/components/EquipeValoresSection";
import ServicePaymentDialog from "@/components/ServicePaymentDialog";
import RefundPaymentButton from "@/components/admin/RefundPaymentButton";

interface ServiceOrder {
  id: string;
  client_name: string;
  client_cpf: string | null;
  client_phone: string | null;
  address: string;
  scheduled_date: string;
  status: string;
  tech_notes: string | null;
  partner_id: string;
  technician_id: string | null;
  subscription_id: string | null;
  photos: any[];
  client_signature: string | null;
  checked_in_at: string | null;
  completed_at: string | null;
  created_at: string;
  // Modelo atual (Oferta v2 + Equipe e Valores)
  before_photos: string[] | null;
  after_photos: string[] | null;
  signature_url: string | null;
  technical_report: string | null;
  os_type: string | null;
  os_generated_at: string | null;
  total: number | null;
  commission_percentage: number | null;
  commission_value: number | null;
  partner_value: number | null;
  payment_status: string | null;
  // Avaliação pública
  rating_token: string | null;
  rated_at: string | null;
  rating: number | null;
  review: string | null;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: any }> = {
  pending: { label: "Pendente", color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/10", icon: Clock },
  assigned_partner: { label: "Atribuído", color: "text-[#8B5CF6]", bg: "bg-[#8B5CF6]/10", icon: FileText },
  assigned_tech: { label: "Com Técnico", color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/10", icon: User },
  offered: { label: "Ofertada", color: "text-[#EAB308]", bg: "bg-[#EAB308]/10", icon: Clock },
  accepted: { label: "Aceita", color: "text-[#8B5CF6]", bg: "bg-[#8B5CF6]/10", icon: FileText },
  in_progress: { label: "Em Andamento", color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/10", icon: Clock },
  completed: { label: "Concluído", color: "text-[#22c55e]", bg: "bg-[#22c55e]/10", icon: CheckCircle },
  cancelled: { label: "Cancelado", color: "text-[#EF4444]", bg: "bg-[#EF4444]/10", icon: XCircle },
};

const OS_TYPE_LABEL: Record<string, string> = {
  ar_consertos: "A.R. Consertos",
  partner: "OS do Parceiro",
  none: "Sem OS",
};

export default function PartnerOSPage() {
  const params = useParams();
  const router = useRouter();
  const pathname = usePathname();
  const partnerId = params.id as string;
  const orderId = params.orderId as string;
  const isPartnerRoute = pathname.startsWith("/parceiro");
  const basePath = isPartnerRoute ? "/parceiro" : "/private/parceiros";

  const [order, setOrder] = useState<ServiceOrder | null>(null);
  const [partnerName, setPartnerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generatingOS, setGeneratingOS] = useState(false);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);

  const [techNotes, setTechNotes] = useState("");
  // URLs gravadas no banco (modelo atual)
  const [beforePhotos, setBeforePhotos] = useState<string[]>([]);
  const [afterPhotos, setAfterPhotos] = useState<string[]>([]);
  // URLs assinadas para exibição (bucket privado)
  const [beforePhotoView, setBeforePhotoView] = useState<string[]>([]);
  const [afterPhotoView, setAfterPhotoView] = useState<string[]>([]);
  // Registro antigo (coluna legada `photos`) — somente leitura
  const [legacyBefore, setLegacyBefore] = useState<string[]>([]);
  const [legacyAfter, setLegacyAfter] = useState<string[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);

  const fetchOrder = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("service_orders")
        .select("*")
        .eq("id", orderId)
        .single();
      if (error) throw error;
      setOrder(data);
      setTechNotes(data.tech_notes || "");

      // ─── Fotos do modelo atual (before_photos / after_photos) ───
      const beforeStored: string[] = data.before_photos || [];
      const afterStored: string[] = data.after_photos || [];
      const [beforeSigned, afterSigned] = await Promise.all([
        signServiceOrderPhotoUrls(supabase, beforeStored),
        signServiceOrderPhotoUrls(supabase, afterStored),
      ]);
      setBeforePhotos(beforeStored);
      setAfterPhotos(afterStored);
      setBeforePhotoView(beforeSigned);
      setAfterPhotoView(afterSigned);

      // ─── Registro anterior (coluna legada `photos`) — só leitura ───
      const legacy = Array.isArray(data.photos) ? data.photos : [];
      setLegacyBefore(
        legacy.filter((p: any) => p?.photo_type === "before").map((p: any) => p?.url).filter(Boolean)
      );
      setLegacyAfter(
        legacy.filter((p: any) => p?.photo_type === "after").map((p: any) => p?.url).filter(Boolean)
      );

      setHasSignature(!!(data.signature_url || data.client_signature));

      if (data.partner_id) {
        const { data: partner } = await supabase.from("partners").select("full_name").eq("id", data.partner_id).single();
        if (partner) setPartnerName(partner.full_name);
      }
    } catch {
      toast.error("Erro ao carregar OS.");
      router.back();
    } finally {
      setLoading(false);
    }
  }, [orderId, router]);

  useEffect(() => { fetchOrder(); }, [fetchOrder]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // `loading` no deps: o canvas só existe depois que a página para de
    // mostrar o spinner — sem isso o efeito rodava antes do canvas existir.
  }, [order?.status, loading]);

  const getPos = (e: React.TouchEvent | React.MouseEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const startDraw = (e: React.TouchEvent | React.MouseEvent) => {
    setIsDrawing(true);
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const pos = getPos(e);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  };

  const draw = (e: React.TouchEvent | React.MouseEvent) => {
    if (!isDrawing) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const pos = getPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    setHasSignature(true);
  };

  const endDraw = () => setIsDrawing(false);

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  /**
   * Sobe uma foto para o bucket e grava na OS (modelo atual).
   * O admin enxerga a foto em qualquer status; o upload continua restrito
   * ao serviço em andamento (o botão só aparece nesse caso).
   */
  const uploadPhoto = async (file: File, type: "before" | "after") => {
    setUploading(type);
    try {
      const compressed = await compressImageToWebP(file, 150, 1280, 1280);
      const fileName = `so/${orderId}/${Date.now()}-${compressed.name}`;
      const { error: uploadError } = await supabase.storage
        .from(SERVICE_PHOTOS_BUCKET)
        .upload(fileName, compressed);
      if (uploadError) throw uploadError;

      const { data: pub } = supabase.storage
        .from(SERVICE_PHOTOS_BUCKET)
        .getPublicUrl(fileName);

      const current = type === "before" ? beforePhotos : afterPhotos;
      const next = [...current, pub.publicUrl];

      const { ok, error } = await saveServiceProgress({
        serviceOrderId: orderId,
        beforePhotos: type === "before" ? next : undefined,
        afterPhotos: type === "after" ? next : undefined,
      });
      if (!ok) throw new Error(error || "Não foi possível salvar a foto na OS");

      const signed = await signServiceOrderPhotoUrls(supabase, next);
      if (type === "before") {
        setBeforePhotos(next);
        setBeforePhotoView(signed);
      } else {
        setAfterPhotos(next);
        setAfterPhotoView(signed);
      }

      toast.success(`Foto ${type === "before" ? "ANTES" : "DEPOIS"} salva!`);
    } catch (e: any) {
      toast.error(e?.message || "Erro ao enviar foto.");
    } finally {
      setUploading(null);
    }
  };

  /**
   * Apaga a foto: primeiro tira a URL da OS (RPC), depois o arquivo do
   * Storage. O admin pode apagar em qualquer status.
   */
  const removePhoto = async (url: string, type: "before" | "after") => {
    if (!confirm("Apagar esta foto? Ela sai da OS e do storage.")) return;

    const current = type === "before" ? beforePhotos : afterPhotos;
    const idx = current.indexOf(url);
    const next = current.filter((u) => u !== url);

    const { ok, error } = await saveServiceProgress({
      serviceOrderId: orderId,
      beforePhotos: type === "before" ? next : undefined,
      afterPhotos: type === "after" ? next : undefined,
    });
    if (!ok) {
      toast.error(error || "Não foi possível remover a foto da OS");
      return;
    }

    if (type === "before") {
      setBeforePhotos(next);
      setBeforePhotoView((prev) => prev.filter((_, i) => i !== idx));
    } else {
      setAfterPhotos(next);
      setAfterPhotoView((prev) => prev.filter((_, i) => i !== idx));
    }

    const del = await deleteServicePhotoFile(url);
    if (!del.ok) {
      toast.warning("Foto removida da OS, mas o arquivo não pôde ser excluído do storage");
    }
  };

  const handleGenerateOS = async () => {
    setGeneratingOS(true);
    const { ok, error } = await downloadServiceOrderOS(orderId);
    setGeneratingOS(false);
    if (!ok) toast.error(error || "Erro ao gerar OS");
  };

  const startService = async () => {
    setSaving(true);
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        console.error("Session error:", sessionError);
        throw new Error("Erro ao obter sessão: " + sessionError.message);
      }
      if (!session) {
        toast.error("Faça login para iniciar o atendimento");
        return;
      }

      const { error } = await supabase.rpc("tech_checkin", {
        p_so_id: orderId,
        p_client_cpf_input: "",
      });
      if (error) {
        console.error("tech_checkin error:", JSON.stringify(error, null, 2));
        throw new Error(error.message || error.details || error.hint || "Erro ao iniciar atendimento");
      }
      toast.success("Atendimento iniciado!");
      fetchOrder();
    } catch (e: any) {
      console.error("startService error:", e);
      toast.error(e.message || "Erro ao iniciar.");
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async () => {
    if (!order) return;
    if (beforePhotos.length === 0) { toast.error("Adicione pelo menos 1 foto ANTES."); return; }
    if (afterPhotos.length === 0) { toast.error("Adicione pelo menos 1 foto DEPOIS."); return; }
    if (!techNotes.trim()) { toast.error("O laudo técnico é obrigatório."); return; }
    if (!hasSignature) { toast.error("A assinatura do cliente é obrigatória."); return; }

    setSaving(true);
    try {
      const canvas = canvasRef.current;
      const signatureData = canvas?.toDataURL("image/png") || "";
      const photosPayload = [
        ...beforePhotos.map((url) => ({ url, photo_type: "before" })),
        ...afterPhotos.map((url) => ({ url, photo_type: "after" })),
      ];

      const { error } = await supabase.rpc("complete_service_order", {
        p_so_id: orderId,
        p_tech_notes: techNotes,
        p_photos: photosPayload,
        p_client_signature: signatureData,
      });
      if (error) throw error;

      if (order.subscription_id) {
        const now = new Date();
        const currentMonth = format(now, "yyyy-MM");
        const { data: visit } = await supabase
          .from("subscription_visits")
          .select("id")
          .eq("subscription_id", order.subscription_id)
          .like("visit_date", `${currentMonth}%`)
          .maybeSingle();
        if (visit) await supabase.from("subscription_visits").update({ status: "completed", service_order_id: orderId }).eq("id", visit.id);
      }

      toast.success("OS concluída com sucesso!");
      fetchOrder();
    } catch (e: any) {
      toast.error(e.message || "Erro ao concluir.");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    setSaving(true);
    try {
      const { error } = await supabase.rpc("cancel_service_order", {
        p_so_id: orderId,
        p_reason: null,
      });
      if (error) throw error;
      toast.success("OS cancelada.");
      fetchOrder();
    } catch (e: any) {
      toast.error(e.message || "Erro ao cancelar.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-[#0a0a0a]"><div className="text-sm text-white/40">Carregando OS...</div></div>;
  }

  if (!order) return null;

  const statusConfig = STATUS_CONFIG[order.status] || STATUS_CONFIG.pending;
  const StatusIcon = statusConfig.icon;
  const isDone = order.status === "completed" || order.status === "cancelled";
  const isActive = order.status === "in_progress";
  const canStart = ["pending", "assigned_partner", "assigned_tech"].includes(order.status);
  const commissionValue =
    order.commission_value != null
      ? Number(order.commission_value)
      : ((Number(order.total) || 0) * (Number(order.commission_percentage) || 0)) / 100;

  const PhotoGrid = ({
    urls,
    legacyUrls,
    type,
    title,
    tone,
  }: {
    urls: string[];
    legacyUrls: string[];
    type: "before" | "after";
    title: string;
    tone: string;
  }) => (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className={`text-sm font-medium ${tone} flex items-center gap-2`}>
          <Camera className="h-4 w-4" /> {title}
        </h3>
        {isActive && (
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/[0.1]">
            {uploading === type ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
            {uploading === type ? "Enviando..." : "Adicionar"}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={!!uploading}
              onChange={(e) => {
                if (e.target.files?.[0]) uploadPhoto(e.target.files[0], type);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>

      {urls.length === 0 ? (
        <p className="text-xs text-white/30">Nenhuma foto ainda.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {urls.map((url, i) => (
            <div key={i} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-white/10">
              <img src={url} alt={`${type === "before" ? "Antes" : "Depois"} ${i + 1}`} className="h-full w-full object-cover" />
              <button
                onClick={() => removePhoto(url, type)}
                title="Apagar foto"
                className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#EF4444] text-white transition-transform hover:scale-110"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {legacyUrls.length > 0 && (
        <div className="border-t border-white/[0.06] pt-3">
          <p className="mb-2 text-[10px] uppercase tracking-wider text-white/30">
            Registro anterior (somente leitura)
          </p>
          <div className="flex flex-wrap gap-2">
            {legacyUrls.map((url, i) => (
              <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                <img
                  src={url}
                  alt={`${type === "before" ? "Antes" : "Depois"} ${i + 1} (antiga)`}
                  className="h-20 w-20 rounded-lg border border-white/10 object-cover"
                />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0a0a0a] p-4 sm:p-6">
      <div className="mb-6">
        <button onClick={() => router.push(`${basePath}/${partnerId}`)} className="mb-4 inline-flex items-center gap-1.5 text-sm text-white/50 transition-colors hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Voltar ao Painel
        </button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Ordem de Serviço</h1>
            <p className="text-sm text-white/50">#{order.id.slice(0, 8)} &middot; {partnerName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={handleGenerateOS}
              disabled={generatingOS}
              className="bg-[#8B5CF6]/20 text-[#8B5CF6] hover:bg-[#8B5CF6]/30"
            >
              {generatingOS ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileText className="mr-2 h-4 w-4" />
              )}
              {generatingOS ? "Gerando..." : "Gerar OS"}
            </Button>
            <Button
              onClick={() => setPaymentDialogOpen(true)}
              className="bg-[#22c55e]/20 text-[#22c55e] hover:bg-[#22c55e]/30 border border-[#22c55e]/30"
            >
              <CreditCard className="mr-2 h-4 w-4" />
              Cobrar / Pagamento
            </Button>
            {/* Reembolso (T8): MP primeiro, efeito local idempotente */}
            <RefundPaymentButton
              targetType="service_order"
              targetId={orderId}
              maxAmount={Number((order as any).amount_paid) || 0}
              onRefunded={() => {
                void fetchOrder();
              }}
            />
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${statusConfig.bg} ${statusConfig.color}`}>
              <StatusIcon className="h-4 w-4" />
              {statusConfig.label}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-4">
          <h3 className="text-sm font-medium text-white/70 flex items-center gap-2"><User className="h-4 w-4" /> Cliente</h3>
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-20">Nome:</span><span className="text-white font-medium">{order.client_name}</span></div>
            {order.client_cpf && <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-20">CPF:</span><span className="text-white">{order.client_cpf}</span></div>}
            {order.client_phone && <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-20">Telefone:</span><span className="text-white flex items-center gap-1"><Phone className="h-3 w-3" /> {order.client_phone}</span></div>}
            <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-20">Endereço:</span><span className="text-white flex items-center gap-1"><MapPin className="h-3 w-3" /> {order.address}</span></div>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-4">
          <h3 className="text-sm font-medium text-white/70 flex items-center gap-2"><FileText className="h-4 w-4" /> Detalhes</h3>
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-sm">
              <span className="text-white/50 w-24">Agendamento:</span>
              <span className="text-white flex items-center gap-1"><Calendar className="h-3 w-3" />{format(new Date(order.scheduled_date), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}</span>
            </div>
            {order.subscription_id && <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-24">Tipo:</span><span className="inline-flex items-center gap-1 rounded-full bg-[#8B5CF6]/10 px-2 py-0.5 text-xs font-medium text-[#8B5CF6]">Assinatura</span></div>}
            {order.checked_in_at && <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-24">Check-in:</span><span className="text-[#22c55e]">{format(new Date(order.checked_in_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}</span></div>}
            {order.completed_at && <div className="flex items-center gap-3 text-sm"><span className="text-white/50 w-24">Concluído:</span><span className="text-[#22c55e]">{format(new Date(order.completed_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}</span></div>}
            {order.status === "completed" && order.rating_token && !order.rated_at && (
              <div className="flex items-center gap-3 text-sm">
                <span className="text-white/50 w-24">Avaliação:</span>
                <a
                  href={`/avaliar/${order.rating_token}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-400 hover:bg-emerald-500/30"
                  title="Copiar link de avaliação para o cliente"
                >
                  <Star className="h-3 w-3 fill-current" />
                  Enviar link de avaliação
                </a>
              </div>
            )}
            {order.status === "completed" && order.rated_at && (
              <div className="flex items-center gap-3 text-sm">
                <span className="text-white/50 w-24">Avaliação:</span>
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <CheckCircle className="h-3 w-3" />
                  Avaliado ({order.rating}/5)
                  {order.review && <span className="text-white/60">— "{order.review}"</span>}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Valores da OS */}
      <div className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.02] p-5">
        <h3 className="text-sm font-medium text-white/70 flex items-center gap-2 mb-4">
          <Wallet className="h-4 w-4" /> Valores da OS
        </h3>
        <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <span className="text-white/40">Total: </span>
            <span className="text-white font-medium">{formatBRL(order.total)}</span>
          </div>
          <div>
            <span className="text-white/40">Comissão: </span>
            <span className="text-white">
              {order.commission_percentage != null ? `${order.commission_percentage}% = ` : ""}
              {formatBRL(commissionValue)}
            </span>
          </div>
          <div>
            <span className="text-white/40">Ganho do parceiro: </span>
            <span className="text-[#C9A84C] font-medium">{formatBRL(order.partner_value)}</span>
          </div>
          <div>
            <span className="text-white/40">Pagamento: </span>
            <span className="text-white">
              {PAYMENT_STATUS_LABELS[order.payment_status || "pending"] || order.payment_status}
            </span>
          </div>
          <div>
            <span className="text-white/40">Tipo de OS: </span>
            <span className="text-white">
              {OS_TYPE_LABEL[order.os_type || "ar_consertos"] || order.os_type}
            </span>
          </div>
          <div>
            <span className="text-white/40">OS gerada em: </span>
            <span className="text-white">
              {order.os_generated_at
                ? format(new Date(order.os_generated_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
                : "—"}
            </span>
          </div>
        </div>
      </div>

      {/* Equipe e Valores */}
      <div className="mt-4">
        <EquipeValoresSection serviceOrderId={orderId} mode="admin" />
      </div>

      {/* Fotos do serviço */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PhotoGrid
          urls={beforePhotoView}
          legacyUrls={legacyBefore}
          type="before"
          title="Fotos ANTES"
          tone="text-[#F59E0B]"
        />
        <PhotoGrid
          urls={afterPhotoView}
          legacyUrls={legacyAfter}
          type="after"
          title="Fotos DEPOIS"
          tone="text-[#22c55e]"
        />
      </div>

      {/* Relatório técnico (leitura) */}
      {(order.technical_report || order.tech_notes) && (
        <div className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-3">
          <h3 className="text-sm font-medium text-white/70 flex items-center gap-2">
            <FileText className="h-4 w-4" /> Relatório Técnico
          </h3>
          <p className="text-sm text-white/60 whitespace-pre-wrap">
            {order.technical_report || order.tech_notes}
          </p>
        </div>
      )}

      {/* Assinatura do cliente (leitura) */}
      {(order.signature_url || order.client_signature) && (
        <div className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-3">
          <h3 className="text-sm font-medium text-white/70 flex items-center gap-2">
            <Pen className="h-4 w-4" /> Assinatura do Cliente
          </h3>
          <img
            src={order.signature_url || order.client_signature || ""}
            alt="Assinatura"
            className="max-h-32 rounded-lg border border-white/10 bg-white p-2"
          />
        </div>
      )}

      {/* Botão Iniciar */}
      {canStart && (
        <div className="mt-6 rounded-xl border border-[#3B82F6]/20 bg-[#3B82F6]/5 p-5">
          <h3 className="text-sm font-medium text-[#3B82F6] mb-3 flex items-center gap-2"><CheckCircle className="h-4 w-4" /> Iniciar Atendimento</h3>
          <p className="text-xs text-white/40 mb-4">Clique para iniciar o atendimento desta OS.</p>
          <Button onClick={startService} disabled={saving} className="bg-[#3B82F6] text-white hover:bg-[#3B82F6]/80">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle className="mr-2 h-4 w-4" />}
            Iniciar Atendimento
          </Button>
        </div>
      )}

      {/* Formulário do técnico */}
      {isActive && (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-3">
            <Label className="text-sm font-medium text-white/70 flex items-center gap-2"><FileText className="h-4 w-4" /> Laudo Técnico <span className="text-[10px] text-[#F59E0B]">(obrigatório)</span></Label>
            <textarea value={techNotes} onChange={(e) => setTechNotes(e.target.value)} placeholder="Descreva o serviço realizado..." className="w-full rounded-xl border border-white/10 bg-[#1a1a1a] px-4 py-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#3B82F6]/50" rows={4} />
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <Label className="text-sm font-medium text-white/70 flex items-center gap-2"><Pen className="h-4 w-4" /> Assinatura do Cliente <span className="text-[10px] text-[#F59E0B]">(obrigatório)</span></Label>
              <button onClick={clearSignature} className="text-xs text-white/40 hover:text-white/70">Limpar</button>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#1a1a1a] overflow-hidden">
              <canvas ref={canvasRef} className="w-full cursor-crosshair touch-none" style={{ height: "150px" }}
                onMouseDown={startDraw} onMouseMove={draw} onMouseUp={endDraw} onMouseLeave={endDraw}
                onTouchStart={startDraw} onTouchMove={draw} onTouchEnd={endDraw} />
            </div>
            {hasSignature && <p className="text-xs text-[#22c55e] flex items-center gap-1"><Check className="h-3 w-3" /> Assinatura capturada</p>}
          </div>

          <div className="flex flex-wrap gap-3">
            <Button onClick={handleComplete} disabled={saving} className="bg-[#22c55e] text-white hover:bg-[#22c55e]/80">
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle className="mr-2 h-4 w-4" />} Concluir OS
            </Button>
            <Button onClick={handleCancel} disabled={saving} variant="outline" className="border-[#EF4444]/30 text-[#EF4444] hover:bg-[#EF4444]/10">
              <XCircle className="mr-2 h-4 w-4" /> Cancelar OS
            </Button>
          </div>
        </div>
      )}

      {/* Ações para OS concluída/cancelada */}
      {isDone && (
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={handleCancel} disabled={saving} variant="outline" className="border-[#EF4444]/30 text-[#EF4444] hover:bg-[#EF4444]/10">
            <XCircle className="mr-2 h-4 w-4" /> Cancelar OS
          </Button>
        </div>
      )}

      {/* Diálogo Unificado de Cobrança / Pagamento (Admin) */}
      {order && (
        <ServicePaymentDialog
          open={paymentDialogOpen}
          onOpenChange={setPaymentDialogOpen}
          serviceOrderId={order.id}
          serviceName="Ordem de Serviço"
          clientName={order.client_name}
          remainingAmount={Math.max(0, (Number(order.total) || 0) - (Number((order as any).amount_paid) || 0))}
          totalAmount={Number(order.total) || 0}
          isOffer={Boolean(order.subscription_id || (order.commission_percentage && Number(order.commission_percentage) > 0))}
          platformFeePct={4.49}
          mode="admin"
          clientHasAccount={Boolean(order.subscription_id)}
          onPaid={() => {
            fetchOrder();
          }}
          fetchPaid={async () => {
            const { data } = await supabase
              .from("service_orders")
              .select("amount_paid")
              .eq("id", order.id)
              .maybeSingle();
            return Number(data?.amount_paid || 0);
          }}
        />
      )}
    </div>
  );
}
