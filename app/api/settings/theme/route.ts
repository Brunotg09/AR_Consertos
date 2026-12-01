import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createServerSupabase } from "@/lib/supabase-server";

export async function POST(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    // Verificar se é admin
    const { data: isAdmin } = await supabase.rpc("is_admin");
    if (!isAdmin) {
      return NextResponse.json({ error: "Acesso não autorizado" }, { status: 403 });
    }

    const body = await req.json();
    const {
      active_theme,
      banner_enabled,
      banner_text,
      banner_bg_color,
      discount_badge_text,
      holiday_notice,
      primary_color,
      accent_color,
      logo_url,
      banner_image_url,
      background_color,
      header_background,
      header_text,
      footer_background,
      footer_text,
      card_background,
      card_text,
      card_border,
      button_background,
      button_text,
      text_primary,
      text_muted,
      icon_color,
      services_color,
      inverter_color,
    } = body;

    const { data, error } = await supabase
      .from("site_settings")
      .upsert(
        {
          id: 1,
          active_theme: active_theme || "default",
          banner_enabled: Boolean(banner_enabled),
          banner_text: banner_text || "",
          banner_bg_color: banner_bg_color || "#9333ea",
          discount_badge_text: discount_badge_text || "",
          holiday_notice: holiday_notice || "",
          primary_color: primary_color || "#C9A84C",
          accent_color: accent_color || "#E30613",
          logo_url: logo_url || null,
          banner_image_url: banner_image_url || null,
          background_color: background_color || "#0a0a0a",
          header_background: header_background || "#111111",
          header_text: header_text || "#ffffff",
          footer_background: footer_background || "#111111",
          footer_text: footer_text || "#ffffff",
          card_background: card_background || "#161616",
          card_text: card_text || "#ffffff",
          card_border: card_border || "#2a2a2a",
          button_background: button_background || "#E30613",
          button_text: button_text || "#ffffff",
          text_primary: text_primary || "#ffffff",
          text_muted: text_muted || "#999999",
          icon_color: icon_color || "#E30613",
          services_color: services_color || "#E30613",
          inverter_color: inverter_color || "#8B5CF6",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      )
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Revalidar rotas públicas para atualizar o cache
    try {
      revalidatePath("/");
      revalidatePath("/servicos");
      revalidatePath("/inverter");
    } catch {
      // Ignora se revalidatePath falhar em tempo de execução
    }

    return NextResponse.json({ success: true, settings: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro interno do servidor";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
