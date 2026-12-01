"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  User,
  Truck,
  Tag,
  Calendar,
  Loader2,
  Save,
  Crown,
  Search,
} from "lucide-react";
import { supabase, withTimeout } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import { toast } from "sonner";

type FormData = {
  client_name: string;
  client_phone: string;
  client_email: string;
  client_cpf: string;
  cep: string;
  street: string;
  neighborhood: string;
  city_state: string;
  equipment_type: string;
  equipment_brand: string;
  equipment_model: string;
  equipment_serial: string;
  description: string;
  notes: string;
  scheduled_date: string;
  total: string;
};

const initialForm: FormData = {
  client_name: "",
  client_phone: "",
  client_email: "",
  client_cpf: "",
  cep: "",
  street: "",
  neighborhood: "",
  city_state: "",
  equipment_type: "",
  equipment_brand: "",
  equipment_model: "",
  equipment_serial: "",
  description: "",
  notes: "",
  scheduled_date: "",
  total: "",
};

export default function NovoServicoPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { limits, plan, isBasico } = usePartnerPlan();
  const [form, setForm] = useState<FormData>(initialForm);
  const [submitting, setSubmitting] = useState(false);
  const [fetchingCep, setFetchingCep] = useState(false);


  const handleChange = <K extends keyof FormData>(field: K, value: FormData[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };


  const fetchCep = async () => {
    const cep = form.cep.replace(/\D/g, "");
    if (cep.length !== 8) return;
    setFetchingCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const data = await res.json();
      if (!data.erro) {
        handleChange("street", data.logradouro || "");
        handleChange("neighborhood", data.bairro || "");
        handleChange("city_state", `${data.localidade}/${data.uf}`);
      } else {
        toast.error("CEP não encontrado");
      }
    } catch {
      toast.error("Falha ao buscar CEP");
    } finally {
      setFetchingCep(false);
    }
  };

  const handleCepChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value.replace(/\D/g, "").slice(0, 8);
    handleChange("cep", value);
    if (value.length === 8) fetchCep();
  };

  const validate = () => {
    if (!form.client_name.trim()) return "Nome do cliente é obrigatório";
    if (form.client_phone.trim().length < 8) return "Telefone inválido";
    if (!form.equipment_type) return "Tipo do equipamento é obrigatório";
    if (!form.equipment_brand.trim()) return "Marca é obrigatória";
    if (!form.equipment_model.trim()) return "Modelo é obrigatório";
    if (form.description.trim().length < 10) return "Descrição muito curta (mínimo 10 caracteres)";
    if (form.client_cpf && !/^\d{11}$/.test(form.client_cpf)) return "CPF deve ter 11 dígitos";
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        client_name: form.client_name.trim(),
        client_phone: form.client_phone.trim(),
        client_email: form.client_email || null,
        client_cpf: form.client_cpf || null,
        client_address: {
          cep: form.cep.replace(/\D/g, "") || undefined,
          street: form.street || undefined,
          neighborhood: form.neighborhood || undefined,
          city_state: form.city_state || undefined,
        },
        equipment_type: form.equipment_type,
        equipment_brand: form.equipment_brand.trim(),
        equipment_model: form.equipment_model.trim(),
        equipment_serial: form.equipment_serial || null,
        description: form.description.trim(),
        notes: form.notes || null,
        scheduled_date: form.scheduled_date || null,
        total: form.total ? Number(form.total) : 0,
      };

      const res = await fetch("/api/partner/service-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Falha ao criar serviço");

      toast.success("Serviço criado com sucesso");
      router.push(`/parceiro/servicos/${data.service_order_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível criar o serviço");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-4">
        <Link
          href="/parceiro/servicos"
          className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white">Novo Serviço</h1>
          <p className="mt-1 text-sm text-white/40">Cadastre um novo serviço ou agende uma ordem</p>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs text-white/50 sm:flex-row sm:items-center sm:justify-between">
        <span>
          Plano <span className="font-medium text-white">{plan.name}</span> ·{" "}
          {limits.maxActiveFichas < 0
            ? "serviços ativos ilimitados"
            : `até ${limits.maxActiveFichas} serviços ativos`}
        </span>
        {isBasico && (
          <Link href="/parceiro/planos" className="inline-flex items-center gap-1 text-[#C9A84C] hover:underline">
            <Crown className="h-3 w-3" />
            Ver Premium
          </Link>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
            <User className="h-4 w-4 text-[#C9A84C]" />
            Dados do Cliente
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-white/50">Nome *</label>
              <input
                value={form.client_name}
                onChange={(e) => handleChange("client_name", e.target.value)}
                placeholder="Nome completo"
                className={inputClass}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Telefone *</label>
              <input
                value={form.client_phone}
                onChange={(e) => handleChange("client_phone", e.target.value)}
                placeholder="(99) 99999-9999"
                className={inputClass}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">E-mail</label>
              <input
                type="email"
                value={form.client_email}
                onChange={(e) => handleChange("client_email", e.target.value)}
                placeholder="cliente@email.com"
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">CPF</label>
              <input
                value={form.client_cpf}
                onChange={(e) => handleChange("client_cpf", e.target.value.replace(/\D/g, "").slice(0, 11))}
                placeholder="00000000000"
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-white/50">CEP</label>
              <div className="flex gap-2">
                <input
                  value={form.cep}
                  onChange={handleCepChange}
                  placeholder="00000-000"
                  className={`${inputClass} flex-1`}
                  maxLength={9}
                />
                <button
                  type="button"
                  onClick={fetchCep}
                  disabled={fetchingCep || form.cep.replace(/\D/g, "").length !== 8}
                  className="flex items-center justify-center gap-1.5 px-3 rounded-xl bg-[#C9A84C]/10 border border-[#C9A84C]/30 text-[#C9A84C] text-sm font-medium transition-colors hover:bg-[#C9A84C]/20 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Search className="h-4 w-4" />
                  Buscar
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Rua, número</label>
              <input
                value={form.street}
                onChange={(e) => handleChange("street", e.target.value)}
                placeholder="Rua, número"
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Bairro</label>
              <input
                value={form.neighborhood}
                onChange={(e) => handleChange("neighborhood", e.target.value)}
                placeholder="Bairro"
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-white/50">Cidade/UF</label>
              <input
                value={form.city_state}
                onChange={(e) => handleChange("city_state", e.target.value)}
                placeholder="Cidade/UF"
                className={inputClass}
              />
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
            <Truck className="h-4 w-4 text-[#C9A84C]" />
            Equipamento
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-white/50">Tipo *</label>
              <select
                value={form.equipment_type}
                onChange={(e) => handleChange("equipment_type", e.target.value)}
                className={inputClass}
                required
              >
                <option value="">Selecione</option>
                <option value="Ar Condicionado Split">Ar Condicionado Split</option>
                <option value="Ar Condicionado Janela">Ar Condicionado Janela</option>
                <option value="Ar Condicionado Cassete">Ar Condicionado Cassete</option>
                <option value="Ar Condicionado Piso Teto">Ar Condicionado Piso Teto</option>
                <option value="Ar Condicionado Central">Ar Condicionado Central</option>
                <option value="Refrigeração Comercial">Refrigeração Comercial</option>
                <option value="Outros">Outros</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Marca *</label>
              <input
                value={form.equipment_brand}
                onChange={(e) => handleChange("equipment_brand", e.target.value)}
                placeholder="Ex: LG, Samsung, Gree"
                className={inputClass}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Modelo *</label>
              <input
                value={form.equipment_model}
                onChange={(e) => handleChange("equipment_model", e.target.value)}
                placeholder="Ex: S4-Q12JA3WA"
                className={inputClass}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Nº Série</label>
              <input
                value={form.equipment_serial}
                onChange={(e) => handleChange("equipment_serial", e.target.value)}
                placeholder="Opcional"
                className={inputClass}
              />
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
            <Tag className="h-4 w-4 text-[#C9A84C]" />
            Serviço
          </legend>
          <div>
            <label className="mb-1 block text-xs text-white/50">Descrição *</label>
            <textarea
              value={form.description}
              onChange={(e) => handleChange("description", e.target.value)}
              rows={4}
              placeholder="Descreva o problema, diagnóstico e peças necessárias..."
              className={`${inputClass} resize-none`}
              required
            />
            <p className="mt-1 text-xs text-white/30">Mínimo 10 caracteres</p>
          </div>
          <div>
            <label className="mb-1 block text-xs text-white/50">Observações internas</label>
            <textarea
              value={form.notes}
              onChange={(e) => handleChange("notes", e.target.value)}
              rows={2}
              placeholder="Notas para a equipe (opcional)"
              className={`${inputClass} resize-none`}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-white/50">Valor do serviço (R$)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.total}
              onChange={(e) => handleChange("total", e.target.value)}
              placeholder="0,00"
              className={inputClass}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-3 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
            <Calendar className="h-4 w-4 text-[#C9A84C]" />
            Agendamento
          </legend>
          <div>
            <label className="mb-1 block text-xs text-white/50">Data e hora</label>
            <input
              type="datetime-local"
              value={form.scheduled_date}
              onChange={(e) => handleChange("scheduled_date", e.target.value)}
              className={inputClass}
            />
          </div>
        </fieldset>


        <div className="flex flex-col gap-4 border-t border-white/5 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/parceiro/servicos"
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
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {submitting ? "Criando..." : "Criar Serviço"}
          </button>
        </div>
      </form>
    </div>
  );
}