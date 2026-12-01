"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  User,
  Phone,
  Mail,
  Tag,
  Calendar,
  Loader2,
  Pencil,
  Trash2,
  AlertCircle,
  FileText,
} from "lucide-react";
import { supabase, withTimeout } from "@/lib/supabase";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

interface Cliente {
  id: string;
  partner_id: string;
  name: string;
  phone: string;
  email: string | null;
  cpf: string | null;
  address: Record<string, unknown> | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  partner_fichas: {
    id: string;
    status: string;
    equipment_type: string;
    equipment_model: string;
    description: string;
    scheduled_date: string | null;
    created_at: string;
    completed_at: string | null;
    service_order_id: string | null;
  }[];
}

const STATUS_LABEL: Record<string, string> = {
  aberta: "Aberta",
  agendada: "Agendada",
  em_andamento: "Em andamento",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

const STATUS_STYLE: Record<string, string> = {
  aberta: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  agendada: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  em_andamento: "bg-purple-500/15 text-purple-400 border-purple-500/30",
  concluida: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  cancelada: "bg-white/5 text-white/50 border-white/10",
};

export default function ClienteDetailPage() {
  const { user } = useAuth();
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;

  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const fetchCliente = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await withTimeout(
        () => fetch(`/api/partner/clientes/${id}`),
        10000,
        { ok: false, json: () => Promise.resolve(null) }
      );
      if (!res.ok) throw new Error("Falha ao carregar");
      const data = await res.json();
      setCliente(data);
    } catch {
      toast.error("Não foi possível carregar o cliente");
      router.push("/parceiro/clientes");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCliente();
  }, [id, user, router]);

  const handleDelete = async () => {
    if (!cliente) return;
    if (!confirm("Excluir este cliente permanentemente? As fichas vinculadas permanecerão.")) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/partner/clientes/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Falha ao excluir");
      toast.success("Cliente excluído");
      router.push("/parceiro/clientes");
    } catch {
      toast.error("Não foi possível excluir");
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <svg className="animate-spin h-8 w-8 text-[#C9A84C]" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      </div>
    );
  }

  if (!cliente) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center">
        <AlertCircle className="h-12 w-12 text-white/20" />
        <p className="mt-4 text-lg text-white/50">Cliente não encontrado</p>
        <Link href="/parceiro/clientes" className="mt-4 text-[#C9A84C] hover:underline">
          Voltar à lista
        </Link>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link
            href="/parceiro/clientes"
            className="rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="font-bebas text-3xl tracking-wide text-white">{cliente.name}</h1>
            <p className="mt-1 text-sm text-white/40">Cadastrado em {format(new Date(cliente.created_at), "dd/MM/yyyy", { locale: ptBR })}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/parceiro/clientes/${id}/editar`}
            className="flex items-center gap-2 rounded-xl bg-[#C9A84C]/15 border border-[#C9A84C]/30 px-4 py-2 text-sm font-medium text-[#C9A84C] hover:bg-[#C9A84C]/25 transition-colors"
          >
            <Pencil className="h-4 w-4" />
            Editar
          </Link>
          <button
            onClick={handleDelete}
            disabled={deleting}
            className="flex items-center gap-2 rounded-xl border border-[#E30613]/30 bg-[#E30613]/10 px-4 py-2 text-sm font-medium text-[#E30613] hover:bg-[#E30613]/20 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Excluir
          </button>
        </div>
      </div>

      {/* Dados do Cliente */}
      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5 space-y-4">
        <h2 className="font-bebas text-lg tracking-wide text-white flex items-center gap-2">
          <User className="h-5 w-5 text-[#C9A84C]" />
          Dados do Cliente
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs text-white/40">Nome</p>
            <p className="mt-1 font-medium text-white">{cliente.name}</p>
          </div>
          <div>
            <p className="text-xs text-white/40">Telefone</p>
            <p className="mt-1 text-white/70 flex items-center gap-1">
              <Phone className="h-3.5 w-3.5" /> {cliente.phone}
            </p>
          </div>
          <div>
            <p className="text-xs text-white/40">E-mail</p>
            <p className="mt-1 text-white/70 flex items-center gap-1">
              <Mail className="h-3.5 w-3.5" /> {cliente.email ?? "—"}
            </p>
          </div>
          <div>
            <p className="text-xs text-white/40">CPF</p>
            <p className="mt-1 text-white/70">{cliente.cpf ? cliente.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : "—"}</p>
          </div>
        </div>

        {cliente.address && Object.keys(cliente.address).length > 0 && (
          <div>
            <p className="text-xs text-white/40">Endereço</p>
            <p className="mt-1 text-white/70 whitespace-pre-wrap">{JSON.stringify(cliente.address, null, 2).replace(/[{}""]/g, "").replace(/,/g, ", ")}</p>
          </div>
        )}

        {cliente.notes && (
          <div>
            <p className="text-xs text-white/40">Observações</p>
            <p className="mt-1 text-white/60">{cliente.notes}</p>
          </div>
        )}
      </div>

      {/* Histórico de Fichas */}
      <div className="rounded-2xl border border-white/5 bg-white/[0.02] overflow-hidden">
        <div className="border-b border-white/5 p-5">
          <h2 className="font-bebas text-lg tracking-wide text-white flex items-center gap-2">
            <FileText className="h-5 w-5 text-[#C9A84C]" />
            Histórico de Fichas ({cliente.partner_fichas?.length ?? 0})
          </h2>
        </div>

        {cliente.partner_fichas && cliente.partner_fichas.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-white/5 bg-white/[0.02]">
                  <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Ficha</th>
                  <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Equipamento</th>
                  <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Status</th>
                  <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Agendamento</th>
                  <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Criada em</th>
                  <th className="text-right px-4 py-3 text-xs uppercase tracking-wider text-white/40">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {cliente.partner_fichas.map((f) => (
                  <tr key={f.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 text-sm font-mono text-white/70">{f.id.slice(0, 8)}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{f.equipment_model}</p>
                      <p className="text-xs text-white/40">{f.equipment_type}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLE[f.status]}`}>
                        {STATUS_LABEL[f.status] || f.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-white/50">
                      {f.scheduled_date ? format(new Date(f.scheduled_date), "dd/MM HH:mm", { locale: ptBR }) : "—"}
                    </td>
                    <td className="px-4 py-3 text-sm text-white/50">
                      {format(new Date(f.created_at), "dd/MM/yyyy", { locale: ptBR })}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={f.service_order_id ? `/parceiro/servicos/${f.service_order_id}` : `/parceiro/servicos`}
                        className="flex items-center justify-end gap-1.5 rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] hover:text-white transition-colors"
                        title="Ver ficha"
                      >
                        <FileText className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 text-center text-white/40">
            Nenhuma ficha vinculada a este cliente.
          </div>
        )}
      </div>
    </div>
  );
}