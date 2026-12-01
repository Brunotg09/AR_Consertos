"use client";

import { useEffect, useState } from "react";
import { supabase, getSessionSafe } from "@/lib/supabase";
import { PushTestButton } from "@/components/admin/PushTestButton";
import {
  Bell,
  Building2,
  Database,
  FileText,
  MessageCircle,
  Package,
  Settings,
  Shield,
  ShoppingBag,
  Users,
  Wrench,
} from "lucide-react";

const SUPER_ADMIN_EMAIL = "bruno2004antoniotg@gmail.com";

interface Stats {
  totalUsers: number;
  totalOrders: number;
  totalPartners: number;
  totalProducts: number;
  totalChats: number;
  pendingChats: number;
}

export default function PainelPage() {
  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<Stats>({
    totalUsers: 0,
    totalOrders: 0,
    totalPartners: 0,
    totalProducts: 0,
    totalChats: 0,
    pendingChats: 0,
  });

  useEffect(() => {
    const check = async () => {
      try {
        const { data: { session } } = await getSessionSafe();
        if (session?.user?.email?.toLowerCase() === SUPER_ADMIN_EMAIL) {
          setAuthorized(true);
          loadStats();
        } else {
          setAuthorized(false);
        }
      } catch {
        setAuthorized(false);
      } finally {
        setLoading(false);
      }
    };
    check();
  }, []);

  const loadStats = async () => {
    try {
      const [users, orders, partners, products, chats, pendingChats] = await Promise.all([
        supabase.from("profiles").select("*", { count: "exact", head: true }),
        supabase.from("orders").select("*", { count: "exact", head: true }),
        supabase.from("partners").select("*", { count: "exact", head: true }),
        supabase.from("products").select("*", { count: "exact", head: true }),
        supabase.from("chat_sessions").select("*", { count: "exact", head: true }),
        supabase.from("chat_sessions").select("*", { count: "exact", head: true }).eq("status", "aguardando_admin"),
      ]);

      setStats({
        totalUsers: users.count || 0,
        totalOrders: orders.count || 0,
        totalPartners: partners.count || 0,
        totalProducts: products.count || 0,
        totalChats: chats.count || 0,
        pendingChats: pendingChats.count || 0,
      });
    } catch {
      // stats são best-effort
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#E30613] border-t-transparent" />
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <Shield className="mx-auto mb-4 h-16 w-16 text-[#E30613]/30" />
          <h1 className="font-bebas text-3xl text-white">ACESSO RESTRITO</h1>
          <p className="mt-2 text-sm text-white/50">Esta área é exclusiva do proprietário do sistema.</p>
        </div>
      </div>
    );
  }

  const statCards = [
    { label: "Usuários", value: stats.totalUsers, icon: Users, color: "text-blue-400", bg: "bg-blue-400/10" },
    { label: "Pedidos", value: stats.totalOrders, icon: ShoppingBag, color: "text-green-400", bg: "bg-green-400/10" },
    { label: "Parceiros", value: stats.totalPartners, icon: Building2, color: "text-amber-400", bg: "bg-amber-400/10" },
    { label: "Produtos", value: stats.totalProducts, icon: Package, color: "text-purple-400", bg: "bg-purple-400/10" },
    { label: "Chats", value: stats.totalChats, icon: MessageCircle, color: "text-cyan-400", bg: "bg-cyan-400/10" },
    { label: "Chats Pendentes", value: stats.pendingChats, icon: Bell, color: "text-red-400", bg: "bg-red-400/10" },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center gap-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#E30613]/15">
          <Settings className="h-7 w-7 text-[#E30613]" />
        </div>
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white sm:text-4xl">
            PAINEL DO SISTEMA
          </h1>
          <p className="text-sm text-white/40">Controle total — acesso restrito ao proprietário</p>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5 transition-all hover:border-white/[0.12]"
            >
              <div className={`mb-3 flex h-10 w-10 items-center justify-center rounded-xl ${card.bg}`}>
                <Icon className={`h-5 w-5 ${card.color}`} />
              </div>
              <div className="text-2xl font-bold text-white">{card.value}</div>
              <div className="mt-1 text-xs text-white/40">{card.label}</div>
            </div>
          );
        })}
      </div>

      {/* Push Test Section */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/10">
            <Bell className="h-5 w-5 text-amber-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Teste de Notificações Push</h2>
            <p className="text-xs text-white/40">
              Envia notificação push para todos os dispositivos de admin simultaneamente
            </p>
          </div>
        </div>

        <PushTestButton />

        <div className="mt-4 rounded-xl bg-white/[0.02] p-4 text-xs text-white/40 space-y-1">
          <p>📱 <strong>Como testar:</strong></p>
          <p>1. Abra o painel em pelo menos 2 dispositivos (PC + celular)</p>
          <p>2. Permita notificações em ambos (ícone de cadeado na barra)</p>
          <p>3. Clique no botão de teste — todos devem receber</p>
          <p>4. Funciona em segundo plano (app fechado / aba minimizada)</p>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <QuickAction
          href="/private/dashboard"
          icon={Database}
          label="Dashboard"
          description="Visão geral do sistema"
        />
        <QuickAction
          href="/private/relatorios"
          icon={FileText}
          label="Relatórios"
          description="Auditorias e métricas"
        />
        <QuickAction
          href="/private/parceiros"
          icon={Building2}
          label="Parceiros"
          description="Gestão de parceiros"
        />
        <QuickAction
          href="/private/estoque"
          icon={Package}
          label="Estoque"
          description="Controle de produtos"
        />
      </div>
    </div>
  );
}

function QuickAction({
  href,
  icon: Icon,
  label,
  description,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  description: string;
}) {
  return (
    <a
      href={href}
      className="group rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5 transition-all hover:border-[#E30613]/30 hover:bg-[#E30613]/5"
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.04] transition-colors group-hover:bg-[#E30613]/15">
        <Icon className="h-5 w-5 text-white/60 transition-colors group-hover:text-[#E30613]" />
      </div>
      <div className="font-semibold text-white">{label}</div>
      <div className="mt-1 text-xs text-white/40">{description}</div>
    </a>
  );
}
