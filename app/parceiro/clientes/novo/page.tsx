"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  User,
  Phone,
  Mail,
  Tag,
  Loader2,
  Save,
  XCircle,
} from "lucide-react";
import { supabase, withTimeout } from "@/lib/supabase";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";

type FormData = {
  name: string;
  phone: string;
  email: string;
  cpf: string;
  address: Record<string, unknown>;
  notes: string;
};

const initialForm: FormData = {
  name: "",
  phone: "",
  email: "",
  cpf: "",
  address: {},
  notes: "",
};

export default function NovoClientePage() {
  const { user } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState<FormData>(initialForm);
  const [submitting, setSubmitting] = useState(false);

  const handleChange = (field: keyof FormData, value: unknown) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!form.name.trim()) {
      toast.error("Nome é obrigatório");
      return;
    }
    if (!form.phone.trim()) {
      toast.error("Telefone é obrigatório");
      return;
    }
    if (form.cpf && !/^\d{11}$/.test(form.cpf.replace(/\D/g, ""))) {
      toast.error("CPF deve ter 11 dígitos");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: form.name,
        phone: form.phone,
        email: form.email || null,
        cpf: form.cpf.replace(/\D/g, "") || null,
        address: Object.keys(form.address).length ? form.address : null,
        notes: form.notes || null,
      };

      const res = await fetch("/api/partner/clientes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao criar cliente");

      toast.success("Cliente criado com sucesso");
      router.push(`/parceiro/clientes/${data.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível criar o cliente");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 max-w-2xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href="/parceiro/clientes"
          className="rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] hover:text-white transition-colors"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white">Novo Cliente</h1>
          <p className="mt-1 text-sm text-white/40">Cadastre um novo cliente no seu fichário</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Dados Pessoais */}
        <fieldset className="rounded-2xl border border-white/5 bg-white/[0.02] p-5 space-y-4">
          <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
            <User className="h-4 w-4 text-[#C9A84C]" />
            Dados Pessoais
          </legend>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-white/50 mb-1">Nome *</label>
              <input
                value={form.name}
                onChange={(e) => handleChange("name", e.target.value)}
                placeholder="Nome completo"
                className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                required
              />
            </div>
            <div>
              <label className="block text-xs text-white/50 mb-1">Telefone *</label>
              <input
                value={form.phone}
                onChange={(e) => handleChange("phone", e.target.value)}
                placeholder="(99) 99999-9999"
                className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                required
              />
            </div>
            <div>
              <label className="block text-xs text-white/50 mb-1">E-mail</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => handleChange("email", e.target.value)}
                placeholder="cliente@email.com"
                className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
            <div>
              <label className="block text-xs text-white/50 mb-1">CPF</label>
              <input
                value={form.cpf}
                onChange={(e) => handleChange("cpf", e.target.value.replace(/\D/g, "").slice(0, 11))}
                placeholder="000.000.000-00"
                className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-white/50 mb-1">Endereço</label>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                placeholder="Rua, número"
                className="rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    address: { ...prev.address, street: e.target.value },
                  }))
                }
              />
              <input
                placeholder="Bairro"
                className="rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    address: { ...prev.address, neighborhood: e.target.value },
                  }))
                }
              />
              <input
                placeholder="Cidade/UF"
                className="rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    address: { ...prev.address, city_state: e.target.value },
                  }))
                }
              />
            </div>
          </div>
        </fieldset>

        {/* Observações */}
        <fieldset className="rounded-2xl border border-white/5 bg-white/[0.02] p-5 space-y-4">
          <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
            <Tag className="h-4 w-4 text-[#C9A84C]" />
            Observações
          </legend>
          <textarea
            value={form.notes}
            onChange={(e) => handleChange("notes", e.target.value)}
            rows={3}
            placeholder="Observações internas sobre o cliente..."
            className="w-full resize-none rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
          />
        </fieldset>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-4 border-t border-white/5">
          <Link
            href="/parceiro/clientes"
            className="flex items-center justify-center gap-2 rounded-xl border border-white/10 px-6 py-3 text-sm font-medium text-white/70 transition-colors hover:bg-white/[0.04]"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-8 py-3 text-sm font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Salvando...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                Criar Cliente
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}