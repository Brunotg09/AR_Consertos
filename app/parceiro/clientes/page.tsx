"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Search,
  Plus,
  User,
  Phone,
  Mail,
  Tag,
  Filter,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Eye,
  Pencil,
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
  partner_fichas: { id: string; status: string; created_at: string }[];
}

export default function ClientesPage() {
  const { user } = useAuth();
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const LIMIT = 20;

  const fetchClientes = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(LIMIT),
      });
      if (search.trim()) params.set("search", search.trim());

      const res = await withTimeout(
        () => fetch(`/api/partner/clientes?${params.toString()}`),
        10000,
        { ok: false, json: () => Promise.resolve({ clientes: [], pagination: {} }) }
      );

      if (!res.ok) throw new Error("Falha ao carregar");
      const data = await res.json();
      setClientes(data.clientes ?? []);
      setTotalPages(data.pagination?.totalPages ?? 1);
      setTotalCount(data.pagination?.total ?? 0);
    } catch {
      toast.error("Não foi possível carregar os clientes");
    } finally {
      setLoading(false);
    }
  }, [user, page, search]);

  useEffect(() => {
    fetchClientes();
  }, [fetchClientes]);

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white">Clientes</h1>
          <p className="mt-1 text-sm text-white/40">
            {totalCount} cliente{totalCount !== 1 ? "s" : ""} cadastrado{totalCount !== 1 ? "s" : ""}
          </p>
        </div>
        <Link
          href="/parceiro/clientes/novo"
          className="flex items-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-semibold text-black hover:opacity-90 transition-opacity"
        >
          <Plus className="h-4 w-4" />
          Novo Cliente
        </Link>
      </div>

      {/* Filtros */}
      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (setPage(1), fetchClientes())}
              placeholder="Buscar por nome, telefone, e-mail, CPF..."
              className="w-full rounded-xl border border-white/5 bg-white/[0.03] pl-11 pr-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
            />
          </div>
        </div>
      </div>

      {/* Lista */}
      <div className="rounded-2xl border border-white/5 bg-white/[0.02] overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <svg className="animate-spin h-8 w-8 text-[#C9A84C]" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          </div>
        ) : clientes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <User className="h-12 w-12 text-white/20" />
            <p className="mt-4 text-lg text-white/50">Nenhum cliente encontrado</p>
            <p className="mt-1 text-sm text-white/30">
              {search ? "Tente ajustar a busca" : "Cadastre seu primeiro cliente"}
            </p>
            {!search && (
              <Link
                href="/parceiro/clientes/novo"
                className="mt-4 flex items-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-semibold text-black hover:opacity-90"
              >
                <Plus className="h-4 w-4" />
                Cadastrar Cliente
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-white/5 bg-white/[0.02]">
                    <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Cliente</th>
                    <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Contato</th>
                    <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Documentos</th>
                    <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Fichas</th>
                    <th className="text-left px-4 py-3 text-xs uppercase tracking-wider text-white/40">Cadastro</th>
                    <th className="text-right px-4 py-3 text-xs uppercase tracking-wider text-white/40">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {clientes.map((c) => (
                    <tr key={c.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-medium text-white truncate max-w-xs">{c.name}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-1">
                          <p className="text-sm text-white/70 flex items-center gap-1">
                            <Phone className="h-3.5 w-3.5" /> {c.phone}
                          </p>
                          {c.email && (
                            <p className="text-xs text-white/40 flex items-center gap-1">
                              <Mail className="h-3.5 w-3.5" /> {c.email}
                            </p>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-white/50">
                        {c.cpf ? `CPF: ${c.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4")}` : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center rounded-full bg-[#C9A84C]/15 border border-[#C9A84C]/30 px-2.5 py-0.5 text-xs font-medium text-[#C9A84C]">
                          {c.partner_fichas?.length ?? 0} ficha{c.partner_fichas?.length !== 1 ? "s" : ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-white/50">
                        {format(new Date(c.created_at), "dd/MM/yyyy", { locale: ptBR })}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/parceiro/clientes/${c.id}`}
                            className="rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] hover:text-white transition-colors"
                            title="Ver detalhes"
                          >
                            <Eye className="h-4 w-4" />
                          </Link>
                          <Link
                            href={`/parceiro/clientes/${c.id}/editar`}
                            className="rounded-lg p-1.5 text-[#C9A84C]/70 hover:bg-[#C9A84C]/10 hover:text-[#C9A84C] transition-colors"
                            title="Editar"
                          >
                            <Pencil className="h-4 w-4" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Paginação */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-white/5 px-4 py-3">
                <p className="text-sm text-white/40">
                  Página {page} de {totalPages} · {totalCount} total
                </p>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}