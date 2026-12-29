import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import webpush from "npm:web-push"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

webpush.setVapidDetails(
  'mailto:contato@arconsertos.com.br',
  Deno.env.get('VAPID_PUBLIC_KEY') || Deno.env.get('NEXT_PUBLIC_VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!
)

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    })
  }

  try {
    const { user_id, title, body, message, url } = await req.json()
    
    if (!user_id) {
      return new Response(JSON.stringify({ error: 'user_id é obrigatório' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const { data: subData, error } = await supabase
      .from('push_subscriptions')
      .select('id, subscription, token')
      .eq('user_id', user_id)

    if (error || !subData?.length) {
      return new Response(JSON.stringify({ error: 'Inscrição não encontrada' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const payload = JSON.stringify({
      title: title || 'AR Consertos',
      body: body || message || 'Você tem uma nova atualização.',
      message: body || message || 'Você tem uma nova atualização.',
      url: url || '/',
    })

    // Envia para TODOS os dispositivos do usuário (antes usava maybeSingle,
    // que falhava silenciosamente para contas com 2+ subscriptions — a
    // migration multi-device permite várias linhas por user_id)
    const results = await Promise.allSettled(
      subData.map(async (s) => {
        const subObj =
          s.subscription ||
          (typeof s.token === 'string' ? JSON.parse(s.token) : s.token)
        if (!subObj) return null
        return await webpush.sendNotification(subObj, payload)
      })
    )

    // Limpa subscriptions mortas (404/410): app desinstalado, dados limpos
    // ou endpoint expirado no serviço de push
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      const sc = r.status === 'rejected' ? r.reason?.statusCode : undefined
      if (sc === 404 || sc === 410) {
        await supabase.from('push_subscriptions').delete().eq('id', subData[i].id)
      }
    }

    const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length

    return new Response(JSON.stringify({ success: true, sent }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
