import { Bell, Building2, MessageCircle, Package, ShoppingBag, Users } from "lucide-react";
import type { OwnerStats } from "@/lib/owner-dashboard";

export function OwnerOverviewCards({ stats }: { stats: OwnerStats }) {
  const cards = [
    { label: "Usuários", value: stats.totalUsers, icon: Users, color: "text-blue-400", bg: "bg-blue-400/10" },
    { label: "Pedidos", value: stats.totalOrders, icon: ShoppingBag, color: "text-green-400", bg: "bg-green-400/10" },
    { label: "Parceiros", value: stats.totalPartners, icon: Building2, color: "text-amber-400", bg: "bg-amber-400/10" },
    { label: "Produtos", value: stats.totalProducts, icon: Package, color: "text-purple-400", bg: "bg-purple-400/10" },
    { label: "Chats", value: stats.totalChats, icon: MessageCircle, color: "text-cyan-400", bg: "bg-cyan-400/10" },
    { label: "Chats Pendentes", value: stats.pendingChats, icon: Bell, color: "text-red-400", bg: "bg-red-400/10" },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => {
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
  );
}
