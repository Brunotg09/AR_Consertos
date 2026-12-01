"use client";

import EquipeValoresSection from "@/components/EquipeValoresSection";
import ServicePaymentDialog from "@/components/ServicePaymentDialog";
import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import { usePartner } from "@/hooks/usePartners";
import { compressImageToWebP, signServiceOrderPhotoUrls } from "@/lib/imageUtils";
import { formatBRL, SO_STATUS_LABELS } from "@/lib/partner-utils";
import {
  deleteServicePhotoFile,
  saveServiceProgress,
  SERVICE_PHOTOS_BUCKET,
} from "@/lib/serviceProgress";
import { supabase, withTimeout } from "@/lib/supabase";
import {
  ArrowLeft,
  Calendar,
  Camera,
  CheckCircle2,
  CreditCard,
  Crown,
  FileText,
  ImagePlus,
  Loader2,
  Lock,
  MapPin,
  PlayCircle,
  RefreshCw,
  Signature as SignatureIcon,
  Star,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

interface ServiceDetail {
  id: string;
  category: string | null;
  client_name: string;
  client_phone: string | null;
  address: string;
  scheduled_date: string;
  status: string;
  total: number | null;
  amount_paid: number | null;
  remaining_amount: number | null;
  payment_status: string | null;
  order_id: string | null;
  commission_percentage: number | null;
  commission_value: number | null;
  partner_value: number | null;
  technical_report: string | null;
  before_photos: string[] | null;
  after_photos: string[] | null;
  signature_url: string | null;
  cancellation_reason: string | null;
  os_type: string | null;
  os_generated_at: string | null;
  // Avaliação pública
  rating_token: string | null;
  rated_at: string | null;
  rating: number | null;
  review: string | null;
}

export default function ParceiroServicoDetalhe() {
  const params = useParams();
  const orderId = params?.orderId as string;
  const router = useRouter();
  const { partner } = usePartner();
  const { allowsPhotos, platformFeePct } = usePartnerPlan();

  const [so, setSo] = useState<ServiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);

  const [report, setReport] = useState("");
  const [beforePhotos, setBeforePhotos] = useState<string[]>([]);
  const [afterPhotos, setAfterPhotos] = useState<string[]>([]);
  // URLs assinadas — o bucket é privado, a URL "public" devolve 400
  const [beforePhotoView, setBeforePhotoView] = useState<string[]>([]);
  const [afterPhotoView, setAfterPhotoView] = useState<string[]>([]);
  const [signature, setSignature] = useState<string | null>(null);
  // Autosave: indicador "Salvando… / ✓ Salvo"
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [generatingOS, setGeneratingOS] = useState(false);
  // null = fechado | "before" | "after" → abre o modal de escolha da foto
  const [photoModal, setPhotoModal] = useState<"before" | "after" | null>(null);
  // Câmera ao vivo (getUserMedia)
  const [cameraTarget, setCameraTarget] = useState<"before" | "after" | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Fotos: liberadas pelo plano OU quando a OS é da marca AR
  // (a OS da AR não é recurso premium do parceiro — é documento da plataforma)
  const photosAllowed = allowsPhotos || so?.os_type === "ar_consertos";

  const beforeInputRef = useRef<HTMLInputElement>(null);
  const afterInputRef = useRef<HTMLInputElement>(null);
  const beforeCameraRef = useRef<HTMLInputElement>(null);
  const afterCameraRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const facingRef = useRef<"environment" | "user">("environment");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const signatureHydratedRef = useRef(false);
  // ref (não state): o mouseup pode chegar antes do re-render do React,
  // e com state a assinatura "sexta" — ela não era salva.
  const drawingRef = useRef(false);

  const fetchSO = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    const data = await withTimeout(
      () =>
        supabase
          .from("service_orders")
          .select(
            "id, category, client_name, client_phone, address, scheduled_date, status, total, amount_paid, remaining_amount, payment_status, order_id, commission_percentage, commission_value, partner_value, technical_report, before_photos, after_photos, signature_url, cancellation_reason, os_type, os_generated_at"
          )
          .eq("id", orderId)
          .maybeSingle<ServiceDetail>(),
      5000,
      null
    );
    if (data?.data) {
      setSo(data.data);
      setReport(data.data.technical_report || "");
      setBeforePhotos(data.data.before_photos || []);
      setAfterPhotos(data.data.after_photos || []);
      setSignature(data.data.signature_url || null);
      // Bucket privado → URLs assinadas para exibição
      const [bv, av] = await Promise.all([
        signServiceOrderPhotoUrls(supabase, data.data.before_photos || []),
        signServiceOrderPhotoUrls(supabase, data.data.after_photos || []),
      ]);
      setBeforePhotoView(bv);
      setAfterPhotoView(av);
      // permite redesenhar a assinatura salva no canvas
      signatureHydratedRef.current = false;
    }
    setLoading(false);
  }, [orderId]);

  useEffect(() => {
    fetchSO();
  }, [fetchSO]);

  /**
   * Autosave: grava fotos/assinatura/relatório na OS sem mudar o status.
   * Devolve { ok, error } — o delete depende disso para decidir se apaga
   * o arquivo no Storage (sempre DEPOIS do banco).
   */
  const persist = useCallback(
    async (
      partial: Partial<{
        beforePhotos: string[];
        afterPhotos: string[];
        signatureUrl: string;
        technicalReport: string;
      }>
    ): Promise<{ ok: boolean; error: string | null }> => {
      setSaveState("saving");
      const { ok, error } = await saveServiceProgress({
        serviceOrderId: orderId,
        ...partial,
      });
      if (!ok) {
        toast.error(error || "Não foi possível salvar");
        setSaveState("idle");
        return { ok, error };
      }
      setSaveState("saved");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setSaveState("idle"), 2000);
      return { ok, error };
    },
    [orderId]
  );

  // Limpa os timers no unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
    };
  }, []);

  const handleGenerateOS = async () => {
    if (!orderId) return;
    setGeneratingOS(true);
    try {
      const res = await fetch("/api/partner/os/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service_order_id: orderId }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Falha ao gerar OS");
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `os-${orderId}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success("OS gerada com sucesso");
      // Atualiza os dados para refletir os_generated_at
      fetchSO();
    } catch (err) {
      console.error("Erro ao gerar OS:", err);
      toast.error(err instanceof Error ? err.message : "Erro ao gerar OS");
    } finally {
      setGeneratingOS(false);
    }
  };

  const uploadFiles = async (files: File[], kind: "before" | "after") => {
    if (!files.length) return;
    setSaving(true);
    try {
      const stored = kind === "before" ? beforePhotos : afterPhotos;
      const view = kind === "before" ? beforePhotoView : afterPhotoView;
      const next = [...stored];
      const nextView = [...view];

      for (const file of files) {
        const compressed = await compressImageToWebP(file, 200, 1280, 1280);
        const path = `so/${orderId}/${Date.now()}-${compressed.name}`;
        const { error: upError } = await supabase.storage
          .from(SERVICE_PHOTOS_BUCKET)
          .upload(path, compressed);
        if (upError) throw upError;
        const { data: pub } = supabase.storage
          .from(SERVICE_PHOTOS_BUCKET)
          .getPublicUrl(path);
        next.push(pub.publicUrl);
        // exibe via URL assinada (bucket privado)
        const signed = await signServiceOrderPhotoUrls(supabase, [pub.publicUrl]);
        nextView.push(signed[0] || pub.publicUrl);
      }

      // Atualiza a tela
      if (kind === "before") {
        setBeforePhotos(next);
        setBeforePhotoView(nextView);
      } else {
        setAfterPhotos(next);
        setAfterPhotoView(nextView);
      }

      // Autosave: grava na OS na hora (não depende do "Concluir Serviço")
      await persist({
        beforePhotos: kind === "before" ? next : undefined,
        afterPhotos: kind === "after" ? next : undefined,
      });

      toast.success("Foto adicionada");
    } catch {
      toast.error("Erro ao enviar foto");
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: "before" | "after"
  ) => {
    const files = e.target.files;
    if (!files?.length) return;
    await uploadFiles(Array.from(files), kind);
    e.target.value = "";
  };

  /**
   * Apaga uma foto: primeiro tira a URL do banco (RPC), depois apaga o
   * arquivo do Storage. Se o Storage falhar, sobra um órfão (aviso) —
   * nunca fica referência quebrada na OS.
   */
  const handleDeletePhoto = async (url: string, kind: "before" | "after") => {
    if (!confirm("Apagar esta foto? Ela sai da OS e do storage.")) return;

    const stored = kind === "before" ? beforePhotos : afterPhotos;
    const next = stored.filter((u) => u !== url);

    const { ok } = await persist({
      beforePhotos: kind === "before" ? next : undefined,
      afterPhotos: kind === "after" ? next : undefined,
    });
    if (!ok) return; // banco não mudou → não apaga o arquivo

    // remove da tela (lista e URLs assinadas — mesma ordem dos arrays)
    const idx = stored.indexOf(url);
    if (kind === "before") {
      setBeforePhotos(next);
      setBeforePhotoView((prev) => prev.filter((_, i) => i !== idx));
    } else {
      setAfterPhotos(next);
      setAfterPhotoView((prev) => prev.filter((_, i) => i !== idx));
    }

    const del = await deleteServicePhotoFile(url);
    if (!del.ok) {
      toast.warning(
        "Foto removida da OS, mas o arquivo não pôde ser excluído do storage"
      );
    }
  };

  // ─── Câmera (getUserMedia) — funciona no PC e no celular ───
  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraTarget(null);
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(
    async (target: "before" | "after", facing: "environment" | "user") => {
      setCameraError(null);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Câmera indisponível neste navegador");
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        facingRef.current = facing;
        // o <video> só existe depois do render do modal
        requestAnimationFrame(() => {
          const video = videoRef.current;
          if (!video) return;
          video.srcObject = stream;
          video.play().catch(() => null);
          setCameraReady(true);
        });
      } catch (err) {
        // Sem permissão, sem HTTPS ou sem câmera → mostra o aviso e deixa
        // o usuário abrir o seletor nativo (que no celular abre a câmera).
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setCameraReady(false);
        setCameraError(
          err instanceof Error && err.name === "NotAllowedError"
            ? "Permissão de câmera negada. Autorize o acesso nas configurações do navegador."
            : "Não foi possível acessar a câmera. Use HTTPS ou escolha um arquivo."
        );
      }
    },
    [stopCamera]
  );

  const openCamera = async (target: "before" | "after") => {
    setPhotoModal(null);
    setCameraTarget(target);
    setCameraReady(false);
    setCameraError(null);
    await startCamera(target, "environment");
  };

  /** Fallback: seletor nativo de arquivos (no celular abre a câmera) */
  const openNativePicker = () => {
    if (!cameraTarget) return;
    const ref = cameraTarget === "before" ? beforeCameraRef : afterCameraRef;
    stopCamera();
    ref.current?.click();
  };

  const flipCamera = async () => {
    if (!cameraTarget) return;
    const next = facingRef.current === "environment" ? "user" : "environment";
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraReady(false);
    await startCamera(cameraTarget, next);
  };

  const captureFrame = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      toast.error("Câmera ainda não está pronta");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92)
    );
    if (!blob) {
      toast.error("Não foi possível capturar a foto");
      return;
    }
    const file = new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" });
    stopCamera();
    await uploadFiles([file], cameraTarget === "before" ? "before" : "after");
  };

  // Garante que a câmera é desligada ao sair da página
  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  /**
   * Assinatura (canvas): inicializa o canvas e redesenha a assinatura que
   * JÁ está salva na OS.
   *
   * IMPORTANTE: o `loading` está no efeito porque a página mostra um spinner
   * enquanto carrega — o <canvas> só existe DEPOIS (no status in_progress).
   * Sem o `loading` no deps, o effect rodava antes do canvas existir e a
   * assinatura salva nunca era desenhada (parecia não salvar).
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Fundo branco em PIXELS (não só via CSS) — assim o PNG exportado
    // sai com fundo claro e a assinatura aparece bem no PDF.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
  }, [so?.status, loading]);

  // Redesenha a assinatura salva (uma vez por carga da OS)
  useEffect(() => {
    if (signatureHydratedRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas || !signature) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    signatureHydratedRef.current = true;
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.onerror = () => {
      console.error("Falha ao carregar a assinatura salva");
    };
    img.src = signature;
  }, [signature, loading]);

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // ref + state: o ref evita a corrida do clique rápido (mouseup antes
    // do re-render), que fazia a assinatura não ser salva.
    drawingRef.current = true;
    const pos = getPos(e, canvas);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pos = getPos(e, canvas);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const endDraw = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) {
      const dataUrl = canvas.toDataURL("image/png");
      setSignature(dataUrl);
      // o que o usuário desenhou já está no canvas — não redesenhar a imagem
      signatureHydratedRef.current = true;
      // Autosave da assinatura
      persist({ signatureUrl: dataUrl });
    }
  };

  function getPos(
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement
  ) {
    const rect = canvas.getBoundingClientRect();
    // O canvas é redimensionado pelo CSS (w-full), então as coordenadas do
    // ponteiro (px de CSS) precisam ser convertidas para px do buffer —
    // sem isso o traço sai deslocado/escalado.
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    const clientX = "touches" in e ? e.touches[0]?.clientX ?? 0 : e.clientX;
    const clientY = "touches" in e ? e.touches[0]?.clientY ?? 0 : e.clientY;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      setSignature(null);
      signatureHydratedRef.current = true;
      // Autosave: string vazia limpa o campo no banco
      persist({ signatureUrl: "" });
    }
  };

  const notifyEvent = (event: string, extra?: Record<string, string | undefined>) => {
    fetch("/api/notifications/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, serviceOrderId: orderId, extra }),
    }).catch(() => null);
  };

  const handleStart = async () => {
    setSaving(true);
    const { data, error } = await withTimeout(
      () => supabase.rpc("start_service_offer", { p_service_order_id: orderId }),
      8000,
      { data: null, error: new Error("Timeout") }
    );
    setSaving(false);
    if (error || !data) {
      toast.error("Não foi possível iniciar o serviço");
      return;
    }
    toast.success("Serviço iniciado!");
    notifyEvent("service_started", { partnerName: partner?.full_name });
    fetchSO();
  };

  const handleComplete = async () => {
    if (!so) return;
    if (photosAllowed && beforePhotos.length < 1) return toast.error("Adicione ao menos 1 foto ANTES");
    if (photosAllowed && afterPhotos.length < 1) return toast.error("Adicione ao menos 1 foto DEPOIS");
    if (!report.trim()) return toast.error("Preencha o relatório técnico");
    if (!signature) return toast.error("Capture a assinatura do cliente");

    setSaving(true);
    const { data, error } = await withTimeout(
      () =>
        supabase.rpc("complete_partner_service", {
          p_service_order_id: orderId,
          p_technical_report: report,
          p_before_photos: beforePhotos,
          p_after_photos: afterPhotos,
          p_signature_url: signature,
        }),
      10000,
      { data: null, error: new Error("Timeout") }
    );
    setSaving(false);
    if (error || !data) {
      toast.error("Erro ao concluir serviço");
      return;
    }
    toast.success("Serviço concluído!");
    notifyEvent("service_completed", {
      partnerName: partner?.full_name,
      serviceName: so?.client_name,
    });
    fetchSO();
  };

  const handleCancel = async () => {
    if (!cancelReason.trim()) return toast.error("Informe a justificativa");
    setSaving(true);
    const { data, error } = await withTimeout(
      () =>
        supabase.rpc("cancel_partner_service", {
          p_service_order_id: orderId,
          p_reason: cancelReason,
        }),
      8000,
      { data: null, error: new Error("Timeout") }
    );
    setSaving(false);
    setCancelOpen(false);
    if (error || !data) {
      toast.error("Erro ao cancelar");
      return;
    }
    toast.success("Serviço cancelado");
    notifyEvent("service_cancelled", { partnerName: partner?.full_name });
    router.push("/parceiro/servicos");
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
      </div>
    );
  }

  if (!so) {
    return (
      <div className="py-20 text-center text-white/60">
        Serviço não encontrado.{" "}
        <Link href="/parceiro/servicos" className="text-[#C9A84C] underline">
          Voltar
        </Link>
      </div>
    );
  }

  const isActive = so.status === "accepted" || so.status === "in_progress";

  return (
    <div className="mx-auto max-w-7xl px-4">
      <Link
        href="/parceiro/servicos"
        className="mb-6 inline-flex items-center gap-2 text-sm text-white/50 hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> Voltar
      </Link>

      <div className="mb-6 rounded-2xl border border-white/10 bg-white/[0.02] p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h1 className="font-bebas text-3xl tracking-wide text-white">
            {(so.category || "SERVIÇO").toUpperCase()}
          </h1>
          <div className="flex shrink-0 items-center gap-2">
            {saveState === "saving" && (
              <span className="flex items-center gap-1 text-xs text-white/50">
                <Loader2 className="h-3 w-3 animate-spin" /> Salvando…
              </span>
            )}
            {saveState === "saved" && (
              <span className="text-xs text-[#22c55e]">✓ Salvo</span>
            )}
            <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/70">
              {SO_STATUS_LABELS[so.status] || so.status}
            </span>
          </div>
        </div>

        <div className="grid gap-3 text-sm text-white/60 sm:grid-cols-2">
          <p>
            <span className="text-white/40">Cliente:</span> {so.client_name}
            {so.client_phone && ` — ${so.client_phone}`}
          </p>
          <p className="flex items-center gap-1 cursor-pointer hover:text-[#C9A84C] transition-colors"
             onClick={() => window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(so.address)}`, "_blank")}>
            <MapPin className="h-4 w-4" /> {so.address}
          </p>
          {so.scheduled_date && (
            <p className="flex items-center gap-1">
              <Calendar className="h-4 w-4" />
              {new Date(so.scheduled_date).toLocaleString("pt-BR")}
            </p>
          )}
          <p>
            <span className="text-white/40">Valor total:</span> {formatBRL(so.total)}
          </p>
          {so.amount_paid != null && Number(so.amount_paid) > 0 && (
            <p>
              <span className="text-white/40">Valor pago:</span>{" "}
              <span className="text-[#22c55e] font-medium">{formatBRL(so.amount_paid)}</span>
            </p>
          )}
          {so.remaining_amount != null && (
            <p>
              <span className="text-white/40">Restante:</span>{" "}
              <span className="text-[#F59E0B] font-medium">{formatBRL(so.remaining_amount)}</span>
            </p>
          )}
          {so.partner_value != null && (
            <p>
              <span className="text-white/40">Valor a receber:</span>{" "}
              <span className="text-green-400 font-bebas text-lg">
                {formatBRL(so.partner_value)}
              </span>
            </p>
          )}
        </div>

        {so.status === "cancelled" && so.cancellation_reason && (
          <p className="mt-4 rounded-xl bg-red-500/10 p-3 text-sm text-red-400">
            Cancelado: {so.cancellation_reason}
          </p>
        )}
      </div>

      {/* Equipe e Valores - só aparece quando há dono (status não offered) */}
      {so.status !== "offered" && (
        <EquipeValoresSection serviceOrderId={orderId} mode="partner" />
      )}

      {/* Ações: Gerar OS + Iniciar Serviço, lado a lado */}
      {(so.status !== "offered" || so.os_type === "none") && (
        <div className="m-6 flex flex-wrap items-stretch gap-3">
          <button
            onClick={handleGenerateOS}
            disabled={generatingOS}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#8B5CF6]/20 px-5 py-2.5 text-sm font-semibold text-[#8B5CF6] hover:bg-[#8B5CF6]/30 disabled:opacity-50"
          >
            {generatingOS ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            {generatingOS ? "Gerando..." : so.os_type === "none" ? "Criar OS" : "Gerar OS"}
          </button>

          {so.status === "accepted" && (
            <button onClick={handleStart} disabled={saving} className="btn-premium-red flex items-center justify-center gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
              Iniciar Serviço
            </button>
          )}

          {so.status !== "offered" && so.status !== "cancelled" && (
            <button
              onClick={() => setPaymentDialogOpen(true)}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#22c55e]/20 px-5 py-2.5 text-sm font-semibold text-[#22c55e] hover:bg-[#22c55e]/30 border border-[#22c55e]/30 transition-colors"
            >
              <CreditCard className="h-4 w-4" />
              {so.payment_status === "paid" ? "Pagamento Concluído (Ver)" : "Cobrar Cliente (PIX / NFC)"}
            </button>
          )}
        </div>
      )}

      {so.status === "in_progress" && (
        <div className="mt-6">
          {photosAllowed ? (
            <>
              {/* Fotos ANTES */}
              <Section icon={<Camera className="h-5 w-5" />} title="Fotos ANTES (mín. 1)">
                <div className="flex flex-wrap gap-3">
                  {beforePhotoView.map((p, i) => (
                    <div key={i} className="group relative">
                      <img
                        src={p}
                        alt="antes"
                        className="h-24 w-24 rounded-xl object-cover"
                      />
                      {so.status === "in_progress" && (
                        <button
                          onClick={() =>
                            beforePhotos[i] &&
                            handleDeletePhoto(beforePhotos[i], "before")
                          }
                          title="Apagar foto"
                          className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#EF4444] text-white shadow-lg transition-transform hover:scale-110"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    onClick={() => setPhotoModal("before")}
                    title="Adicionar foto"
                    className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/20 text-white/40 hover:border-[#C9A84C] hover:text-[#C9A84C]"
                  >
                    <ImagePlus className="h-6 w-6" />
                    <span className="text-[10px]">Adicionar</span>
                  </button>
                </div>
                {/* galeria / arquivos */}
                <input
                  ref={beforeInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => handleUpload(e, "before")}
                />
                {/* câmera (fallback quando o getUserMedia não está disponível) */}
                <input
                  ref={beforeCameraRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => handleUpload(e, "before")}
                />
              </Section>

              {/* Fotos DEPOIS */}
              <Section icon={<Camera className="h-5 w-5" />} title="Fotos DEPOIS (mín. 1)">
                <div className="flex flex-wrap gap-3">
                  {afterPhotoView.map((p, i) => (
                    <div key={i} className="group relative">
                      <img
                        src={p}
                        alt="depois"
                        className="h-24 w-24 rounded-xl object-cover"
                      />
                      {so.status === "in_progress" && (
                        <button
                          onClick={() =>
                            afterPhotos[i] &&
                            handleDeletePhoto(afterPhotos[i], "after")
                          }
                          title="Apagar foto"
                          className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#EF4444] text-white shadow-lg transition-transform hover:scale-110"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    onClick={() => setPhotoModal("after")}
                    title="Adicionar foto"
                    className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/20 text-white/40 hover:border-[#C9A84C] hover:text-[#C9A84C]"
                  >
                    <ImagePlus className="h-6 w-6" />
                    <span className="text-[10px]">Adicionar</span>
                  </button>
                </div>
                {/* galeria / arquivos */}
                <input
                  ref={afterInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => handleUpload(e, "after")}
                />
                {/* câmera (fallback quando o getUserMedia não está disponível) */}
                <input
                  ref={afterCameraRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => handleUpload(e, "after")}
                />
              </Section>
            </>
          ) : (
            <Section icon={<Lock className="h-5 w-5" />} title="Fotos do Serviço (Premium)">
              <p className="text-sm text-white/50">
                Adicionar fotos antes/depois é um recurso dos planos Premium e Cortesia.
              </p>
              <Link
                href="/parceiro/planos"
                className="mt-3 inline-flex items-center gap-2 rounded-xl border border-[#C9A84C]/30 px-4 py-2 text-sm font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/10"
              >
                <Crown className="h-4 w-4" />
                Fazer upgrade
              </Link>
            </Section>
          )}

          {/* Relatório */}
          <Section icon={<FileText className="h-5 w-5" />} title="Relatório Técnico">
            <textarea
              value={report}
              onChange={(e) => {
                const value = e.target.value;
                setReport(value);
                // Autosave do relatório (debounce)
                if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
                reportTimerRef.current = setTimeout(() => {
                  persist({ technicalReport: value });
                }, 1200);
              }}
              rows={8}
              placeholder={
                "Descreva o serviço com detalhes:\n• Diagnóstico do problema\n• O que foi feito (peças trocadas, ajustes, testes)\n• Resultado final e recomendações\n• Observações para o cliente"
              }
              className="min-h-44 w-full rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-[#C9A84C] focus:outline-none"
            />
            <p className="mt-2 flex items-center justify-between text-xs text-white/40">
              <span>Este relatório entra na Ordem de Serviço (Laudo Técnico).</span>
              <span>{report.length} caracteres</span>
            </p>
          </Section>

          {/* Assinatura */}
          <Section icon={<SignatureIcon className="h-5 w-5" />} title="Assinatura do Cliente">
            <canvas
              ref={canvasRef}
              width={960}
              height={360}
              className="w-full cursor-crosshair rounded-xl border border-white/20 bg-white"
              onMouseDown={startDraw}
              onMouseMove={draw}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={startDraw}
              onTouchMove={draw}
              onTouchEnd={endDraw}
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <button onClick={clearSignature} className="text-xs text-white/40 hover:text-white">
                Limpar assinatura
              </button>
              {signature && (
                <span className="flex items-center gap-1 text-xs text-[#22c55e]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Assinatura salva
                </span>
              )}
            </div>
          </Section>

          <div className="mb-8 flex flex-wrap gap-3">
            <button
              onClick={handleComplete}
              disabled={saving}
              className="btn-premium-red flex items-center gap-2 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Concluir Serviço
            </button>
            <button
              onClick={() => setCancelOpen(true)}
              className="flex items-center gap-2 rounded-xl border border-red-500/30 px-5 py-3 text-sm text-red-400 hover:bg-red-500/10"
            >
              <XCircle className="h-4 w-4" /> Cancelar Serviço
            </button>
          </div>
        </div>
      )}

      {/* Modal: escolher a origem da foto (câmera ou upload) */}
      {photoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPhotoModal(null)}
        >
          <div
            className="w-full max-w-sm space-y-3 rounded-2xl border border-white/10 bg-[#111] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-bebas text-2xl text-white">
              {photoModal === "before" ? "Foto ANTES do serviço" : "Foto DEPOIS do serviço"}
            </h3>
            <p className="text-sm text-white/50">Como você quer adicionar a foto?</p>

            <button
              onClick={() => openCamera(photoModal)}
              className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left text-sm text-white transition-colors hover:border-[#C9A84C]/40 hover:bg-[#C9A84C]/10"
            >
              <Camera className="h-5 w-5 shrink-0 text-[#C9A84C]" />
              <span>
                <span className="block font-medium">Tirar foto</span>
                <span className="block text-xs text-white/50">Usar a câmera do aparelho</span>
              </span>
            </button>

            <button
              onClick={() => {
                const ref = photoModal === "before" ? beforeInputRef : afterInputRef;
                setPhotoModal(null);
                ref.current?.click();
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left text-sm text-white transition-colors hover:border-[#C9A84C]/40 hover:bg-[#C9A84C]/10"
            >
              <Upload className="h-5 w-5 shrink-0 text-[#C9A84C]" />
              <span>
                <span className="block font-medium">Selecionar ou enviar</span>
                <span className="block text-xs text-white/50">Escolher da galeria ou enviar um arquivo</span>
              </span>
            </button>

            <button
              onClick={() => setPhotoModal(null)}
              className="w-full rounded-xl px-4 py-2.5 text-sm text-white/50 transition-colors hover:bg-white/[0.04] hover:text-white"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Modal: câmera ao vivo (getUserMedia) */}
      {cameraTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4">
          <div className="w-full max-w-lg space-y-3 rounded-2xl border border-white/10 bg-[#111] p-6">
            <h3 className="font-bebas text-2xl text-white">
              {cameraTarget === "before" ? "Foto ANTES do serviço" : "Foto DEPOIS do serviço"}
            </h3>

            <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="h-full w-full object-cover"
              />
              {!cameraReady && !cameraError && (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-white/50">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  Ligando a câmera...
                </div>
              )}
            </div>

            {cameraError && (
              <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                {cameraError}
              </p>
            )}

            <div className="flex flex-wrap gap-3">
              <button
                onClick={captureFrame}
                disabled={!cameraReady}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-3 text-sm font-semibold text-black disabled:opacity-40"
              >
                <Camera className="h-4 w-4" />
                Capturar
              </button>

              {cameraError ? (
                <button
                  onClick={openNativePicker}
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm text-white/70 transition-colors hover:bg-white/[0.04]"
                >
                  <Upload className="h-4 w-4" />
                  Abrir seletor de arquivos
                </button>
              ) : (
                <button
                  onClick={flipCamera}
                  disabled={!cameraReady}
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm text-white/70 transition-colors hover:bg-white/[0.04] disabled:opacity-40"
                >
                  <RefreshCw className="h-4 w-4" />
                  Trocar câmera
                </button>
              )}

              <button
                onClick={stopCamera}
                className="flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm text-white/70 transition-colors hover:bg-white/[0.04]"
              >
                <XCircle className="h-4 w-4" />
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {so.status === "completed" && (
        <div className="rounded-2xl border border-green-500/20 bg-green-500/5 p-6">
          <CheckCircle2 className="mb-2 h-8 w-8 text-green-400" />
          <p className="font-medium text-white">Serviço concluído</p>
          {so.technical_report && (
            <p className="mt-2 text-sm text-white/60">{so.technical_report}</p>
          )}
          {so.rating_token && !so.rated_at && (
            <a
              href={`/avaliar/${so.rating_token}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-500/20 px-4 py-2 text-sm font-medium text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30"
              title="Copiar link de avaliação para o cliente"
            >
              <Star className="h-4 w-4 fill-current" />
              Enviar link de avaliação ao cliente
            </a>
          )}
          {so.rated_at && (
            <div className="mt-4 flex items-center gap-2 text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <span className="text-sm font-medium">Serviço avaliado ({so.rating}/5)</span>
              {so.review && <span className="text-white/60">— "{so.review}"</span>}
            </div>
          )}
        </div>
      )}

      {cancelOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111] p-6">
            <h3 className="mb-3 font-bebas text-2xl text-white">Cancelar Serviço</h3>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              placeholder="Justificativa (obrigatória)..."
              className="mb-4 w-full rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white focus:border-red-500 focus:outline-none"
            />
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setCancelOpen(false)}
                className="rounded-xl border border-white/10 px-4 py-2 text-sm text-white/60"
              >
                Voltar
              </button>
              <button
                onClick={handleCancel}
                disabled={saving}
                className="rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmar cancelamento"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Pagamento Unificado (PIX / NFC / Cartão / Dinheiro) */}
      {so && (
        <ServicePaymentDialog
          open={paymentDialogOpen}
          onOpenChange={setPaymentDialogOpen}
          serviceOrderId={so.id}
          serviceName={so.category || "Serviço"}
          clientName={so.client_name}
          remainingAmount={Number(so.remaining_amount ?? (so.total || 0) - (so.amount_paid || 0))}
          totalAmount={Number(so.total || 0)}
          isOffer={Boolean(so.order_id || (so.commission_percentage && so.commission_percentage > 0))}
          platformFeePct={platformFeePct}
          mode="partner"
          clientHasAccount={Boolean(so.order_id)}
          onPaid={() => {
            fetchSO();
          }}
          fetchPaid={async () => {
            const { data } = await supabase
              .from("service_orders")
              .select("amount_paid")
              .eq("id", so.id)
              .maybeSingle();
            return Number(data?.amount_paid || 0);
          }}
        />
      )}
    </div>
  );
}

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-6 rounded-2xl border border-white/10 bg-white/[0.02] p-6">
      <div className="mb-3 flex items-center gap-2 text-[#C9A84C]">
        {icon}
        <h2 className="font-bebas text-xl tracking-wide text-white">{title}</h2>
      </div>
      {children}
    </section>
  );
}
