"use client";

import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";

const ChatWidget = dynamic(
  () => import("@/components/ChatWidget").then((mod) => mod.ChatWidget),
  { ssr: false }
);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // Don't show chat widget on private admin pages OR partner pages
  // Partner has its own chat system at /parceiro/chat
  const isPrivatePage = pathname?.startsWith("/private");
  const isPartnerPage = pathname?.startsWith("/parceiro");

  return (
    <>
      {children}
      {!isPrivatePage && !isPartnerPage && <ChatWidget />}
    </>
  );
}
