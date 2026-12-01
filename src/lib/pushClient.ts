"use client";

import { withCategoryMeta, type PushPayload } from "./push-templates";

/**
 * Dispara Web Push para usuários alvo (fire-and-forget).
 * O server envia via web-push; falhas são silenciosas (best-effort).
 *
 * Aceita payload completo (icon, tag, actions, priority, category).
 */
export async function sendPush(
  opts: Partial<PushPayload> & { title: string; message: string; userIds?: string[] }
) {
  try {
    // Enriquece com metadados de categoria no client também
    const enriched = withCategoryMeta({
      title: opts.title,
      message: opts.message,
      url: opts.url,
      icon: opts.icon,
      badge: opts.badge,
      image: opts.image,
      tag: opts.tag,
      category: opts.category,
      priority: opts.priority,
      actions: opts.actions,
      data: opts.data,
    });

    const { userIds, ...payload } = { ...enriched, userIds: opts.userIds };

    await fetch("/api/notifications/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, userIds }),
    });
  } catch {
    /* best-effort */
  }
}
