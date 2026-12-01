"use client";

import { useEffect, useState } from "react";
import { Users, Plus, Trash2, AlertTriangle, CheckCircle2, Loader2, Crown, DollarSign } from "lucide-react";
import { toast } from "sonner";
import { formatBRL } from "@/lib/partner-utils";
import { fetchActivePartnersDirectory } from "@/lib/partner-public-view";
import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import { usePartner } from "@/hooks/usePartners";

interface TeamMember {
  id: string;
  partner_id: string;
  role: "owner" | "member";
  value: number;
  partner: {
    full_name: string;
    mp_connected: boolean;
  };
}

interface ServiceTeamResponse {
  members: TeamMember[];
  net_total: number;
  owner_value: number;
  members_total: number;
  max_members: number;
  can_edit: boolean;
  anchor: {
    ficha_id: string | null;
    service_order_id: string | null;
  };
}

interface Props {
  serviceOrderId?: string;
  fichaId?: string;
  mode?: "partner" | "admin";
}

/** "1 membro" / "2 membros" */
function membros(n: number): string {
  return `${n} ${n === 1 ? "membro" : "membros"}`;
}

export default function EquipeValoresSection({ serviceOrderId, fichaId, mode = "partner" }: Props) {
  const { limits } = usePartnerPlan();
  const { id: myPartnerId } = usePartner().partner || { id: "" };
  const [team, setTeam] = useState<ServiceTeamResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [availablePartners, setAvailablePartners] = useState<{ id: string; full_name: string; mp_connected: boolean }[]>([]);
  const [fetchingPartners, setFetchingPartners] = useState(false);
  // true quando o usuário digita manualmente o valor do dono (sai do modo automático)
  const [ownerTouched, setOwnerTouched] = useState(false);

  const anchorId = serviceOrderId ?? fichaId;
  const isAdmin = mode === "admin";

  // Fetch equipe
  const fetchTeam = async () => {
    if (!anchorId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (serviceOrderId) params.set("service_order_id", serviceOrderId);
      if (fichaId) params.set("ficha_id", fichaId);
      const res = await fetch(`/api/partner/service-team?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Falha ao carregar equipe");
      const data = await res.json();
      setTeam(data);
      setOwnerTouched(false);
    } catch (err) {
      console.error("Erro ao buscar equipe:", err);
      toast.error("Não foi possível carregar a equipe");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTeam();
  }, [anchorId]);

  // Busca parceiros disponíveis (view segura: não expõe dados internos)
  const fetchAvailablePartners = async () => {
    setFetchingPartners(true);
    try {
      const rows = await fetchActivePartnersDirectory(200, 8000);
      setAvailablePartners(rows);
    } catch {
      setAvailablePartners([]);
    } finally {
      setFetchingPartners(false);
    }
  };

  useEffect(() => {
    if (showAddModal) fetchAvailablePartners();
  }, [showAddModal]);

  // Soma dos valores dos membros (exclui dono)
  const membersTotal = team?.members
    .filter((m) => m.role === "member")
    .reduce((sum, m) => sum + m.value, 0) ?? 0;

  const netTotal = team?.net_total ?? 0;

  // Dono: usa o valor salvo. Se ainda não foi definido (0 = "automático"),
  // o dono recebe o restante do líquido — spec: owner_value = líquido − Σ membros.
  const ownerMember = team?.members.find((m) => m.role === "owner");
  const storedOwnerValue = ownerMember ? Number(ownerMember.value || 0) : 0;
  const remainder = Math.max(0, Math.round((netTotal - membersTotal) * 100) / 100);
  const ownerValue = !team
    ? 0
    : ownerTouched
      ? storedOwnerValue
      : storedOwnerValue > 0
        ? storedOwnerValue
        : remainder;

  const memberMembers = team?.members.filter((m) => m.role === "member") || [];
  const totalSum = membersTotal + ownerValue;
  const isOverLimit = totalSum > netTotal + 0.001;
  const maxMembers = team?.max_members ?? (limits.maxAfiliadosPerFicha >= 0 ? limits.maxAfiliadosPerFicha : 1);
  const currentMembersCount = memberMembers.length;
  const canAddMore = maxMembers < 0 || currentMembersCount < maxMembers;

  const handleAddMember = (partnerId: string) => {
    if (!team) return;
    const existing = team.members.find((m) => m.partner_id === partnerId);
    if (existing) return toast.error("Este parceiro já está na equipe");
    if (!canAddMore) return toast.error(`Limite de ${membros(maxMembers)} atingido`);

    const newMember: TeamMember = {
      id: crypto.randomUUID(),
      partner_id: partnerId,
      role: "member",
      value: 0,
      partner: availablePartners.find((p) => p.id === partnerId) || { full_name: "Carregando...", mp_connected: false },
    };
    setTeam((prev) => prev ? { ...prev, members: [...prev.members, newMember] } : null);
    setShowAddModal(false);
    setSearchTerm("");
  };

  const handleRemoveMember = (memberId: string) => {
    setTeam((prev) => prev ? { ...prev, members: prev.members.filter((m) => m.id !== memberId) } : null );
  };

  const handleValueChange = (memberId: string, value: number) => {
    // Editar o valor do dono manualmente sai do modo automático
    if (memberId === ownerMember?.id) setOwnerTouched(true);
    setTeam((prev) => prev ? {
      ...prev,
      members: prev.members.map((m) => m.id === memberId ? { ...m, value: Math.max(0, value) } : m),
    } : null);
  };

  const handleSave = async () => {
    if (!team) return;
    if (isOverLimit) return toast.error("Soma dos valores excede o líquido do serviço");
    if (!team.can_edit && !isAdmin) return toast.error("Sem permissão para editar");

    setSaving(true);
    try {
      const res = await fetch("/api/partner/service-team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ficha_id: fichaId,
          service_order_id: serviceOrderId,
          members: team.members.map((m) => ({
            partner_id: m.partner_id,
            role: m.role,
            value: m.value,
          })),
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Falha ao salvar");
      }
      toast.success("Equipe salva com sucesso");
      fetchTeam();
    } catch (err) {
      console.error("Erro ao salvar equipe:", err);
      toast.error(err instanceof Error ? err.message : "Erro ao salvar equipe");
    } finally {
      setSaving(false);
    }
  };

  const formatValue = (v: number) => formatBRL(v);

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
      </div>
    );
  }

  if (!team) return null;

  const isOwner = ownerMember?.partner_id === myPartnerId;
  const canEdit = isAdmin || team.can_edit;

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bebas text-2xl tracking-wide text-white flex items-center gap-2">
          <Users className="h-6 w-6 text-[#C9A84C]" />
          Equipe e Valores
        </h2>
        {isAdmin && (
          <span className="text-xs px-2 py-0.5 rounded bg-purple-500/20 text-purple-400 font-medium">
            Admin
          </span>
        )}
      </div>

      {/* Resumo financeiro */}
      <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
        <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <div className="rounded-lg bg-white/[0.03] p-3">
            <p className="text-xs text-white/50">Líquido total</p>
            <p className="font-bebas text-xl text-white">{formatValue(netTotal)}</p>
          </div>
          <div className="rounded-lg bg-white/[0.03] p-3">
            <p className="text-xs text-white/50">Equipe (membros)</p>
            <p className="font-bebas text-xl text-blue-400">{formatValue(membersTotal)}</p>
          </div>
          <div className="rounded-lg bg-white/[0.03] p-3">
            <p className="text-xs text-white/50">Dono</p>
            <p className="font-bebas text-xl text-green-400">{formatValue(ownerValue)}</p>
          </div>
          <div className={`rounded-lg bg-white/[0.03] p-3 ${isOverLimit ? "border border-red-500/50" : ""}`}>
            <p className="text-xs text-white/50">Total</p>
            <p className={`font-bebas text-xl ${isOverLimit ? "text-red-400" : "text-white"}`}>
              {formatValue(totalSum)}
            </p>
          </div>
        </div>

        {/* Barra de progresso */}
        <div className="h-2 rounded-full bg-white/[0.05] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isOverLimit ? "bg-red-500" : "bg-[#C9A84C]"
            }`}
            style={{ width: `${Math.min(100, (totalSum / (netTotal || 1)) * 100)}%` }}
          />
        </div>
        <p className="text-xs text-white/50 flex justify-between">
          <span>
            {maxMembers < 0 ? "Equipe ilimitada" : `Máximo: ${membros(maxMembers)} na equipe`}
          </span>
          {isOverLimit && (
            <span className="text-red-400 flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" />
              Excede o líquido em {formatValue(totalSum - netTotal)}
            </span>
          )}
        </p>
      </div>

      {/* Lista da equipe */}
      <div className="rounded-xl border border-white/10 bg-white/[0.02] overflow-hidden">
        {/* Dono */}
        {ownerMember && (
          <div className="border-b border-white/10 p-4 bg-[#C9A84C]/5">
            <div className="flex items-center gap-3">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-[#C9A84C]/20 flex items-center justify-center">
                <Crown className="h-5 w-5 text-[#C9A84C]" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-white truncate">{ownerMember.partner.full_name}</p>
                <p className="text-xs text-white/50 flex items-center gap-1">
                  <DollarSign className="h-3 w-3" />
                  Dono do serviço
                  {ownerMember.partner.mp_connected && (
                    <>
                      <span className="text-green-400">· MP conectado</span>
                    </>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canEdit && (
                  <div className="w-40">
                    <label className="sr-only">Valor do dono</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={netTotal}
                      value={ownerValue}
                      onChange={(e) => handleValueChange(ownerMember.id, Number(e.target.value) || 0)}
                      className="w-full rounded-md border border-white/10 bg-transparent px-3 py-2 text-sm text-white text-right focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                )}

                <span className="font-bebas text-lg text-white w-28 text-right">
                  {formatValue(ownerValue)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Membros */}
        {memberMembers.length > 0 ? (
          <div className="divide-y divide-white/5">
            {memberMembers.map((m) => (
              <div key={m.id} className="p-4 flex items-center gap-3">
                <div className="flex-shrink-0 w-10 h-10 rounded-full bg-white/[0.03] flex items-center justify-center">
                  <Users className="h-5 w-5 text-white/40" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-white truncate">{m.partner.full_name}</p>
                  <p className="text-xs text-white/50 flex items-center gap-1">
                    {m.partner.mp_connected && (
                      <>
                        <span className="text-green-400">MP conectado</span>
                        <span className="text-white/30">·</span>
                      </>
                    )}
                    Membro da equipe
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {canEdit && (
                    <div className="w-40">
                      <label className="sr-only">Valor do membro</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={netTotal}
                        value={m.value}
                        onChange={(e) => handleValueChange(m.id, Number(e.target.value) || 0)}
                        className="w-full rounded-md border border-white/10 bg-transparent px-3 py-2 text-sm text-white text-right focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>
                  )}
                  <span className="font-bebas text-lg text-white w-28 text-right">
                    {formatValue(m.value)}
                  </span>
                  {canEdit && (
                    <button
                      onClick={() => handleRemoveMember(m.id)}
                      className="rounded p-1.5 text-white/40 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      title="Remover da equipe"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-8 text-center text-white/40">
            <Users className="mx-auto mb-2 h-10 w-10 text-white/20" />
            <p>Nenhum membro na equipe</p>
            {canAddMore && canEdit && (
              <button
                onClick={() => { setShowAddModal(true); fetchAvailablePartners(); }}
                className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#C9A84C]/20 px-4 py-2 text-sm font-medium text-[#C9A84C] hover:bg-[#C9A84C]/30"
              >
                <Plus className="h-4 w-4" />
                Adicionar primeiro membro
              </button>
            )}
          </div>
        )}

        {/* Botão adicionar membro */}
        {canAddMore && canEdit && memberMembers.length > 0 && (
          <div className="p-4 border-t border-white/10">
            <button
              onClick={() => { setShowAddModal(true); fetchAvailablePartners(); }}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-transparent px-4 py-2.5 text-sm font-medium text-white/60 hover:bg-white/[0.04] hover:text-white"
            >
              <Plus className="h-4 w-4" />
              Adicionar mais um membro
            </button>
          </div>
        )}

        {/* Limite atingido */}
        {!canAddMore && memberMembers.length > 0 && (
          <div className="p-4 border-t border-white/10 bg-orange-500/10">
            <p className="text-sm text-orange-400 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              Limite do plano atingido: máximo de {membros(maxMembers)} na equipe.
              {limits.maxAfiliadosPerFicha < 0 ? "" : " Faça upgrade para adicionar mais."}
            </p>
          </div>
        )}

        {/* Botão salvar */}
        {canEdit && (
          <div className="p-4 border-t border-white/10">
            <button
              onClick={handleSave}
              disabled={saving || isOverLimit}
              className={`w-full flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold transition-opacity ${
                isOverLimit
                  ? "bg-red-500/20 text-red-400 cursor-not-allowed opacity-50"
                  : "bg-[#C9A84C] text-black hover:opacity-90"
              }`}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {saving ? "Salvando..." : "Salvar Equipe e Valores"}
            </button>
          </div>
        )}

        {!canEdit && !isAdmin && (
          <div className="p-4 border-t border-white/10 text-center text-sm text-white/50">
            Apenas o dono do serviço ou admin pode editar a divisão de valores.
          </div>
        )}
      </div>

      {/* Modal adicionar membro */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1a1a1a] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bebas text-xl text-white">Adicionar Membro</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1.5 text-white/50 hover:bg-white/[0.06] hover:text-white"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="relative">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar parceiro por nome..."
                className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#C9A84C] focus:outline-none"
              />
              {fetchingPartners && (
                <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 animate-spin text-[#C9A84C]" />
              )}
            </div>

            {availablePartners.length === 0 && !fetchingPartners ? (
              <p className="text-center text-white/40 py-8">Nenhum parceiro ativo encontrado</p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-2">
                {availablePartners
                  .filter(
                    (p) =>
                      p.full_name.toLowerCase().includes(searchTerm.toLowerCase()) &&
                      !team?.members.some((m) => m.partner_id === p.id)
                  )
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAddMember(p.id)}
                      className="w-full flex items-center justify-between rounded-lg p-3 text-left hover:bg-white/[0.04] transition-colors"
                    >
                      <span className="text-sm text-white">{p.full_name}</span>
                      {p.mp_connected && (
                        <span className="text-[10px] text-green-400 px-1.5 py-0.5 rounded bg-green-500/10">
                          MP
                        </span>
                      )}
                    </button>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}