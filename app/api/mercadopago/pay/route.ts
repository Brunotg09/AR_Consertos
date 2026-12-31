import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { createServerSupabase } from "@/lib/supabase-server";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";
import {
  createPaymentWithSplitFallback,
  effectiveProductPrice,
  getAuthoritativeProductTotals,
  resolveMercadoPagoPayerEmail,
} from "@/lib/mercadopago-payment";
import {
  createClientIntentId,
  shouldReuseIntent,
} from "@/lib/payment-intent";
import { resolveMercadoPagoNotificationUrl } from "@/lib/mercadopago-notification";

/**
 * POST /api/mercadopago/pay
 * Body (serviço): { serviceOrderId, paymentMethod, amount, installments?, cardToken?, cardPaymentMethodId? }
 * Body (produto): { orderId, paymentMethod, amount, installments?, cardToken?, cardPaymentMethodId? }
 *
 * Cria pagamento no Mercado Pago. Serviços usam split (application_fee = comissão
 * da empresa). Produtos são vendidos pela empresa (sem split).
 */
export async function POST(req: Request) {
  try {
    // Autenticação: client anon com os cookies do usuário
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    // Dados: SOMENTE service_role.
    // Antes havia fallback para o client anon: as RPCs de crédito exigem
    // service_role/admin, então a cobrança era criada no MP e a baixa
    // local falhava em silêncio. Melhor falhar antes de cobrar.
    const admin = createAdminSupabase();
    if (!admin) {
      console.error("[MP/pay] SUPABASE_SERVICE_ROLE_KEY ausente");
      return NextResponse.json(
        { error: "Serviço de pagamento indisponível no momento" },
        { status: 503 }
      );
    }
    const db = admin;

    const body = await req.json();
    const serviceOrderId: string | undefined = body?.serviceOrderId;
    const orderId: string | undefined = body?.orderId;
    // Item de pedido específico (cobrança real sem OS — admin): number ou string numérica
    const rawOrderItemId = body?.orderItemId;
    const orderItemId: number | undefined =
      rawOrderItemId === undefined || rawOrderItemId === null || rawOrderItemId === ""
        ? undefined
        : Number(rawOrderItemId);
    const paymentMethod: string = body?.paymentMethod;
    const amount: number = Number(body?.amount);
    const installments: number = Number(body?.installments || 1);
    const cardToken: string | undefined = body?.cardToken;
    const cardPaymentMethodId: string | undefined = body?.cardPaymentMethodId;
    const payerCpf: string =
      typeof body?.payerCpf === "string" ? body.payerCpf.replace(/\D/g, "") : "";

    // Intenção de cobrança enviada pelo cliente (persistida na aba).
    // Clientes antigos, sem o campo, recebem uma nova — mantêm o
    // comportamento anterior, sem idempotência entre tentativas.
    const rawClientIntentId = body?.clientIntentId;
    const clientIntentId =
      typeof rawClientIntentId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        rawClientIntentId
      )
        ? rawClientIntentId
        : createClientIntentId();

    // Dados de debug: apenas em desenvolvimento (LGPD — não logar dados pessoais em produção)
    if (process.env.NODE_ENV !== "production") {
      console.log("[MP/pay] request:", {
        authUserId: user.id,
        usingServiceRole: !!admin,
        serviceOrderId,
        orderId,
        orderItemId,
        paymentMethod,
        amount,
        installments,
        hasCardToken: !!cardToken,
        cardPaymentMethodId,
      });
    }

    if (orderItemId !== undefined && !Number.isInteger(orderItemId)) {
      return NextResponse.json({ error: "Item inválido" }, { status: 400 });
    }
    const targetCount = [!!serviceOrderId, !!orderId, orderItemId !== undefined].filter(
      Boolean
    ).length;
    if (targetCount === 0 || !amount || amount <= 0) {
      return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
    }
    if (targetCount > 1) {
      return NextResponse.json(
        { error: "Informe apenas um pedido, item ou serviço" },
        { status: 400 }
      );
    }
    if (!["pix", "debit_card", "credit_card"].includes(paymentMethod)) {
      return NextResponse.json({ error: "Método inválido" }, { status: 400 });
    }
    // Cartão exige token + payment_method_id (tokenização feita no front, dados do cartão nunca passam por aqui)
    if (paymentMethod !== "pix" && (!cardToken || !cardPaymentMethodId)) {
      return NextResponse.json(
        { error: "cardToken e cardPaymentMethodId obrigatórios para cartão" },
        { status: 400 }
      );
    }
    // O Mercado Pago exige identificação do pagador em cartão no Brasil.
    if (paymentMethod !== "pix" && payerCpf.length !== 11) {
      return NextResponse.json(
        { error: "CPF do titular obrigatório para pagamento com cartão" },
        { status: 400 }
      );
    }

    const accessToken = process.env.MP_ACCESS_TOKEN;
    if (!accessToken) {
      return NextResponse.json(
        { error: "Mercado Pago não configurado (MP_ACCESS_TOKEN)" },
        { status: 500 }
      );
    }

    // Rate limit básico por usuário (10 req/min) — evita abuso/enumeração
    // Nota: em produção usar Upstash/Redis; aqui fallback em memória (não persiste entre instâncias)
    const rateLimitKey = `mp_pay:${user.id}`;
    const now = Date.now();
    const windowMs = 60_000;
    const maxReq = 10;
    // @ts-expect-error - globalThis extension for in-memory rate limit (dev only)
    if (!globalThis.__mpRateLimit) globalThis.__mpRateLimit = new Map<string, number[]>();
    // @ts-expect-error - globalThis extension
    const userRequests = globalThis.__mpRateLimit.get(rateLimitKey) ?? [];
    const recent = userRequests.filter((t: number) => now - t < windowMs);
    if (recent.length >= maxReq) {
      return NextResponse.json({ error: "Muitas tentativas. Aguarde um minuto." }, { status: 429 });
    }
    recent.push(now);
    // @ts-expect-error - globalThis extension
    globalThis.__mpRateLimit.set(rateLimitKey, recent);

    // notification_url: MP exige HTTPS válido. Em produção/Vercel usamos o
    // domínio público (env ou headers da Vercel); em localhost sem túnel o
    // campo é omitido para NÃO bloquear a geração do PIX.
    const notificationUrl = resolveMercadoPagoNotificationUrl({
      configured: process.env.MP_WEBHOOK_URL,
      vercelProductionUrl: process.env.VERCEL_PROJECT_PRODUCTION_URL,
      vercelUrl: process.env.VERCEL_URL,
      vercelEnv: process.env.VERCEL_ENV,
      forwardedProto: req.headers.get("x-forwarded-proto"),
      forwardedHost:
        req.headers.get("x-forwarded-host") ?? req.headers.get("host"),
      requestUrl: req.url,
    });

    const paymentPayload: Record<string, unknown> = {
      transaction_amount: amount,
      statement_descriptor: "A.R CONSERTOS",
    };
    if (notificationUrl) {
      paymentPayload.notification_url = notificationUrl;
    } else if (process.env.NODE_ENV !== "production") {
      console.warn(
        "[MP/pay] notification_url HTTPS ausente (ambiente local?); pagamento será criado sem notification_url"
      );
    }

    // DEBUG: log para diagnosticar notification_url
    if (process.env.NODE_ENV !== "production") {
      console.log("[MP/pay] notification_url:", {
        reqUrl: req.url,
        notificationUrl: notificationUrl ?? null,
      });
    }

    let externalRef: string;

    if (orderItemId !== undefined) {
      // ===== ITEM DE PEDIDO (cobrança real sem OS — admin) =====
      const { data: item, error: itemError } = await db
        .from("order_items")
        .select("id, order_id, item_type, item_name, price, quantity, amount_paid, payment_status")
        .eq("id", orderItemId)
        .maybeSingle();

      if (process.env.NODE_ENV !== "production") {
        console.log("[MP/pay] order_item lookup:", {
          orderItemId,
          found: !!item,
          error: itemError?.message || null,
        });
      }

      if (!item) {
        return NextResponse.json({ error: "Item não encontrado" }, { status: 404 });
      }

      // Autorização (fecha IDOR): somente admin pode cobrar um item diretamente.
      // O cliente paga pelos fluxos próprios (pedido / OS / histórico).
      const { data: isAdmin } = await supabase.rpc("is_admin");
      if (isAdmin !== true) {
        return NextResponse.json({ error: "Não autorizado" }, { status: 403 });
      }

      if (item.payment_status === "cancelado") {
        return NextResponse.json({ error: "Item cancelado" }, { status: 400 });
      }

      const itemTotal = Number(item.price || 0) * Number(item.quantity || 1);
      const itemRemaining =
        Math.round((itemTotal - Number(item.amount_paid || 0)) * 100) / 100;

      if (process.env.NODE_ENV !== "production") {
        console.log("[MP/pay] order_item totals:", {
          orderItemId,
          itemTotal,
          amountPaid: Number(item.amount_paid || 0),
          itemRemaining,
          amount,
        });
      }

      if (itemRemaining <= 0) {
        return NextResponse.json({ error: "Item já pago" }, { status: 400 });
      }
      if (amount > itemRemaining + 0.01) {
        return NextResponse.json(
          { error: "Valor maior que o restante do item" },
          { status: 400 }
        );
      }
      // Mesma regra do pedido de produto: pagamento de produto é integral.
      if (item.item_type === "produto" && Math.abs(amount - itemRemaining) > 0.01) {
        return NextResponse.json(
          { error: "Produtos devem ser pagos no valor integral" },
          { status: 400 }
        );
      }
      // Cartão de crédito: integral (mesma regra do fluxo de OS)
      if (paymentMethod === "credit_card" && amount < itemRemaining) {
        return NextResponse.json(
          { error: "Cartão de crédito exige o valor integral" },
          { status: 400 }
        );
      }

      paymentPayload.description = `A.R Consertos - ${String(item.item_name || "Item").slice(0, 120)}`;
      paymentPayload.external_reference = `oi:${orderItemId}`;
      paymentPayload.metadata = {
        type: "order_item",
        order_item_id: orderItemId,
        order_id: item.order_id,
      };
      externalRef = `oi:${orderItemId}`;
      // Sem split: item cobrado pelo admin (sem vínculo de comissão com parceiro).
    } else if (orderId) {
      // ===== PEDIDO DE PRODUTO =====
      // Fonte de verdade do pagamento de produto é order_items.payment_status.
      // A tabela orders NÃO tem coluna payment_status (só mp_payment_id).
      const { data: order, error: orderError } = await db
        .from("orders")
        .select("id, user_id")
        .eq("id", orderId)
        .maybeSingle();

      if (process.env.NODE_ENV !== "production") {
        console.log("[MP/pay] order lookup:", {
          orderId,
          authUserId: user.id,
          found: !!order,
          owner: order?.user_id ?? null,
          error: orderError?.message || null,
        });
      }

      if (!order) {
        return NextResponse.json(
          { error: "Pedido não encontrado" },
          { status: 404 }
        );
      }
      if (order.user_id !== user.id) {
        return NextResponse.json({ error: "Não autorizado" }, { status: 403 });
      }

      const { data: items, error: itemsError } = await db
        .from("order_items")
        .select("item_id, quantity, payment_status, amount_paid")
        .eq("order_id", orderId)
        .eq("item_type", "produto");

      if (itemsError) {
        console.log("[MP/pay] order_items error:", itemsError.message);
      }

      // Preço AUTORITATIVO: recalcula a partir de products.price. Não confia em
      // order_items.price (escrito pelo cliente) — sem isso, alguém poderia gravar
      // preço 0,01 e pagar centavos por um pedido de valor real.
      const productIds = Array.from(
        new Set(
          (items || [])
            .map((it) => Number(it.item_id))
            .filter((n) => Number.isFinite(n))
        )
      );
      const { data: products } = await db
        .from("products")
        .select("id, price, discount_percentage")
        .in("id", productIds);
      // Preço AUTORITATIVO com desconto aplicado — o mesmo exibido na vitrine
      // (sem isso, produto com desconto era cobrado a mais).
      const priceById = new Map(
        (products || []).map((p) => [
          Number(p.id),
          effectiveProductPrice(Number(p.price || 0), p.discount_percentage),
        ])
      );
      // O pago vem de amount_paid, não de payment_status = 'pago':
      // um item pago_parcial já tem parte quitada e não pode ser
      // cobrado integralmente de novo (cobrança em duplicidade).
      const {
        total: productTotal,
        paid: paidTotal,
        remaining,
      } = getAuthoritativeProductTotals(items || [], priceById);

      if (process.env.NODE_ENV !== "production") {
        console.log("[MP/pay] product totals:", {
          orderId,
          productTotal,
          paidTotal,
          remaining,
          itemsCount: items?.length ?? 0,
        });
      }

      if (productTotal <= 0) {
        return NextResponse.json({ error: "Pedido sem produtos" }, { status: 400 });
      }
      if (remaining <= 0) {
        return NextResponse.json({ error: "Pedido já pago" }, { status: 400 });
      }
      if (amount > remaining + 0.01) {
        return NextResponse.json(
          { error: "Valor maior que o restante a pagar" },
          { status: 400 }
        );
      }
      // Produtos são pagos de uma vez (evita pagamento parcial ser tratado como
      // pago integral pelo webhook).
      if (Math.abs(amount - remaining) > 0.01) {
        return NextResponse.json(
          { error: "Produtos devem ser pagos no valor integral" },
          { status: 400 }
        );
      }

      paymentPayload.description = `A.R Consertos - Pedido ${orderId.slice(0, 8)}`;
      paymentPayload.external_reference = orderId;
      paymentPayload.metadata = { order_id: orderId, type: "order" };
      externalRef = orderId;
      // Produtos: sem split (vendidos pela empresa)
    } else {
      // ===== SERVIÇO =====
      const { data: so, error: soError } = await db
        .from("service_orders")
        .select(
          "id, total, amount_paid, remaining_amount, commission_percentage, accepted_by, partner_id, order_id"
        )
        .eq("id", serviceOrderId!)
        .maybeSingle();

      if (process.env.NODE_ENV !== "production") {
        console.log("[MP/pay] service lookup:", {
          serviceOrderId,
          found: !!so,
          error: soError?.message || null,
        });
      }

      if (!so) {
        return NextResponse.json(
          { error: "Serviço não encontrado" },
          { status: 404 }
        );
      }

      // Autorização (fecha IDOR): só o DONO do pedido vinculado, o parceiro
      // responsável ou um admin pode gerar pagamento desta OS.
      let authorized = false;
      if (so.order_id) {
        const { data: ownerOrder } = await db
          .from("orders")
          .select("user_id")
          .eq("id", so.order_id)
          .maybeSingle();
        if (ownerOrder?.user_id === user.id) authorized = true;
      }
      if (!authorized) {
        const partnerId = so.accepted_by || so.partner_id;
        if (partnerId) {
          const { data: partner } = await db
            .from("partners")
            .select("user_id")
            .eq("id", partnerId)
            .maybeSingle();
          if (partner?.user_id === user.id) authorized = true;
        }
      }
      if (!authorized) {
        const { data: isAdmin } = await supabase.rpc("is_admin");
        if (isAdmin === true) authorized = true;
      }
      if (!authorized) {
        return NextResponse.json({ error: "Não autorizado" }, { status: 403 });
      }

      const remaining = Number(so.remaining_amount ?? (so.total || 0) - (so.amount_paid || 0));

      // Crédito: pagamento integral
      if (paymentMethod === "credit_card" && amount < remaining) {
        return NextResponse.json(
          { error: "Cartão de crédito exige pagamento integral" },
          { status: 400 }
        );
      }
      // PIX/Débito: parcial permitido até o restante
      if (amount > remaining) {
        return NextResponse.json(
          { error: "Valor maior que o restante" },
          { status: 400 }
        );
      }

      let commissionPct = Number(so.commission_percentage || 0);

      // Se não há comissão pré-fixada (serviço próprio criado pelo parceiro):
      // Aplica a comissão da plataforma conforme o plano do parceiro:
      // - Plano Básico: 10.0%
      // - Plano Premium / Cortesia: 4.49%
      const partnerId = so.accepted_by || so.partner_id;
      if (commissionPct <= 0 && partnerId) {
        try {
          const effective = await getEffectivePartnerPlan(db, partnerId);
          commissionPct = effective.platformFeePct || 10.0;
        } catch (e) {
          console.warn("[MP/pay] erro ao buscar plano do parceiro, aplicando fallback 10%:", e);
          commissionPct = 10.0;
        }
      }

      // Validar comissão > 0 para split — evita application_fee = 0
      if (commissionPct <= 0) {
        commissionPct = 10.0; // fallback seguro para serviço
      }

      // Trabalhar em centavos para evitar imprecisão de float
      const amountCents = Math.round(amount * 100);
      const applicationFee = Math.round(amountCents * (commissionPct / 100)) / 100;

      paymentPayload.description = `A.R Consertos - OS ${serviceOrderId!.slice(0, 8)}`;
      paymentPayload.external_reference = serviceOrderId;
      paymentPayload.metadata = {
        service_order_id: serviceOrderId,
        partner_id: so.accepted_by || so.partner_id,
      };
      externalRef = serviceOrderId!;

      // Split (exige conta de recebedor conectada via OAuth)
      //
      // Fluxo escolhido: pagamento criado com o TOKEN DA PLATAFORMA +
      // `application_fee` (comissão) + `collector_id` (id do vendedor, obtido
      // via OAuth). Assim o webhook continua funcionando (ele busca o
      // pagamento com MP_ACCESS_TOKEN). O access_token do parceiro fica salvo
      // em partner_mp_tokens p/ consultas/reembolso futuros, mas NÃO é usado
      // como Bearer aqui — usá-lo criaria o pagamento na conta do vendedor e a
      // plataforma não conseguiria verificá-lo.
      if (so.accepted_by || so.partner_id) {
        const partnerId = so.accepted_by || so.partner_id;
        const { data: partner } = await db
          .from("partners")
          .select("mp_account_id")
          .eq("id", partnerId)
          .maybeSingle();

        if (partner?.mp_account_id && applicationFee > 0) {
          paymentPayload.application_fee = applicationFee;
          // collector_id: conta que recebe o valor líquido (vendedor)
          const collectorId = Number(partner.mp_account_id);
          if (Number.isInteger(collectorId) && collectorId > 0) {
            paymentPayload.collector_id = collectorId;
          } else {
            console.warn("[MP/pay] mp_account_id não é numérico válido:", partner.mp_account_id);
          }
        }
      }

      // ---- SPLIT: membros da equipe (exceto dono) ----
      // Tenta adicionar split se houver membros com mp_account_id válido
      // application_fee continua sendo a comissão; split distribui entre membros
      let teamSplit: Array<{ receiver_id: string; amount: number }> | null = null;
      try {
        const { data: team } = await db
          .from("service_team_members")
          .select("partner_id, value, partner:partners!inner(mp_account_id)")
          .eq("service_order_id", serviceOrderId)
          .eq("role", "member");

        if (team && team.length > 0) {
          const membersWithMp = team
            .map((m: any) => ({
              mp_account_id: m.partner?.mp_account_id,
              value: Number(m.value || 0),
            }))
            .filter((m) => m.mp_account_id && Number(m.mp_account_id) > 0 && m.value > 0);

          if (membersWithMp.length > 0) {
            const amountCents = Math.round(amount * 100);
            teamSplit = membersWithMp.map((m) => ({
              receiver_id: String(m.mp_account_id),
              amount: Math.round(m.value * 100),
            }));

            // Validação: soma do split não pode passar do valor total - comissão
            const splitSum = teamSplit.reduce((s, m) => s + m.amount, 0);
            const maxSplitCents = amountCents - Math.round(applicationFee * 100);
            if (splitSum <= maxSplitCents) {
              paymentPayload.split = teamSplit;
            } else {
              console.warn("[MP/pay] Soma do split excede líquido disponível, split omitido");
              teamSplit = null;
            }
          }
        }
      } catch (splitErr) {
        console.warn("[MP/pay] Erro ao montar split da equipe:", splitErr);
      }
    }

    // Payer é obrigatório na API de Payments (sem ele o MP retorna payer_cannot_be_nil).
    // Usa o e-mail real do usuário logado tanto em TEST quanto em produção:
    // o MP (conta real + credencial TEST-) recusa pagador @testuser.com com
    // erro 2034 "Invalid users involved" — ver resolveMercadoPagoPayerEmail.
    const userMeta = (user.user_metadata || {}) as Record<string, string>;
    const fullName = (userMeta.full_name || userMeta.name || "").trim();
    const nameParts = fullName.split(/\s+/).filter(Boolean);
    const payer: Record<string, unknown> = {
      email: resolveMercadoPagoPayerEmail(user.email),
      first_name: nameParts[0] || "Cliente",
      last_name: nameParts.slice(1).join(" ") || "Consertos",
    };
    if (payerCpf.length === 11) {
      payer.identification = { type: "CPF", number: payerCpf };
    }
    paymentPayload.payer = payer;

    // ===== Método de pagamento (comum) =====
    if (paymentMethod === "pix") {
      paymentPayload.payment_method_id = "pix";
    } else if (paymentMethod === "debit_card") {
      paymentPayload.payment_method_id = cardPaymentMethodId || "master";
      paymentPayload.token = cardToken;
    } else {
      paymentPayload.payment_method_id = cardPaymentMethodId || "visa";
      paymentPayload.token = cardToken;
      paymentPayload.installments = installments;
    }

    if (process.env.NODE_ENV !== "production") {
      console.log("[MP/pay] calling Mercado Pago:", {
        externalRef,
        paymentMethod,
        amount: paymentPayload.transaction_amount,
        payerEmail: (paymentPayload.payer as Record<string, unknown>)?.email,
      });
    }

    // ===== Intenção de pagamento (idempotência real) =====
    const targetType =
      orderItemId !== undefined ? "order_item" : orderId ? "order" : "service_order";
    const targetId =
      orderItemId !== undefined ? String(orderItemId) : orderId ?? serviceOrderId!;

    // A intenção é do USUÁRIO: a RPC usa auth.uid() para gravar user_id
    // e escopar a leitura. Sob service_role auth.uid() é nulo e ela
    // aborta com "Não autenticado" (quebrava 100% do checkout).
    // É SECURITY DEFINER, então o INSERT ignora RLS e funciona com o
    // client da sessão. As RPCs de crédito abaixo continuam em `db`.
    const { data: intent, error: intentError } = await supabase.rpc(
      "acquire_payment_intent",
      {
        p_client_intent_id: clientIntentId,
        p_target_type: targetType,
        p_target_id: targetId,
        p_amount: amount,
      }
    );

    if (intentError || !intent) {
      console.error("[MP/pay] acquire_payment_intent:", intentError);
      return NextResponse.json(
        { error: "Não foi possível iniciar o pagamento" },
        { status: 500 }
      );
    }

    // Intenção já aprovada: NUNCA cobrar de novo (duplo clique, retry,
    // recarregamento da página). Devolve a cobrança já existente.
    if (shouldReuseIntent(intent)) {
      return NextResponse.json({
        ok: true,
        paymentId: intent.mp_payment_id,
        status: "approved",
        reused: true,
      });
    }

    const idempotencyKey = intent.mp_idempotency_key as string;

    const createImpl = async (
      payload: Record<string, unknown>,
      key: string
    ) => {
      const r = await fetch("https://api.mercadopago.com/v1/payments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          "X-Idempotency-Key": key,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      const parsed = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, body: parsed };
    };

    let currentKey = idempotencyKey;
    const createPayment = (key: string) =>
      createPaymentWithSplitFallback({
        payload: paymentPayload,
        idempotencyKey: key,
        createImpl,
      });

    let result = await createPayment(currentKey);
    let payment = result.payment;

    // A mesma X-Idempotency-Key devolve a cobrança original. Se ela for um
    // PIX já expirado/cancelado (QR antigo abandonado), rotaciona a chave
    // (finish 'failed') e tenta UMA vez com chave nova para gerar QR válido.
    if (
      result.ok &&
      paymentMethod === "pix" &&
      (payment?.status === "expired" || payment?.status === "cancelled")
    ) {
      const { data: rotated } = await db.rpc("finish_payment_intent", {
        p_intent_id: intent.id,
        p_status: "failed",
        p_mp_payment_id: payment?.id ? String(payment.id) : null,
        p_error: `PIX ${payment.status}`,
      });
      const nextKey = (rotated as { mp_idempotency_key?: string } | null)
        ?.mp_idempotency_key;
      if (nextKey && nextKey !== currentKey) {
        currentKey = nextKey;
        result = await createPayment(currentKey);
        payment = result.payment;
      }
    }

    if (process.env.NODE_ENV !== "production") {
      console.log("[MP/pay] MP response:", {
        httpStatus: result.status,
        usedFallback: result.usedFallback,
        paymentId: payment?.id ?? null,
        status: payment?.status ?? null,
        retriedWithNewKey: currentKey !== idempotencyKey,
      });
    }

    if (!result.ok || !payment?.id || payment?.status === "rejected") {
      if (process.env.NODE_ENV !== "production") {
        // Loga o motivo completo do MP (ex.: 2034 "Invalid users involved")
        // para diagnóstico — sem isso só via "Pagamento recusado" genérico.
        const cause = Array.isArray(payment?.cause) ? payment.cause[0] : null;
        console.log("[MP/pay] MP recusou:", {
          httpStatus: result.status,
          message: payment?.message ?? null,
          error: payment?.error ?? null,
          causeCode: cause?.code ?? null,
          causeDescription: cause?.description ?? null,
        });
      }
      // Recusado: a intenção ganha nova chave para a próxima tentativa.
      await db.rpc("finish_payment_intent", {
        p_intent_id: intent.id,
        p_status: "rejected",
        p_mp_payment_id: payment?.id ? String(payment.id) : null,
        p_error: payment?.message ?? "Pagamento recusado",
      });
      return NextResponse.json(
        { error: payment?.message || "Pagamento recusado" },
        { status: 400 }
      );
    }

    // PIX: retorna QR Code; a confirmação chega via webhook.
    // PIX aprovado de forma síncrona (raro) cai no bloco de crédito abaixo.
    if (paymentMethod === "pix" && payment?.status !== "approved") {
      const tx = payment?.point_of_interaction?.transaction_data;
      const unusable =
        payment?.status === "expired" || payment?.status === "cancelled";
      if (unusable || !tx?.qr_code) {
        await db.rpc("finish_payment_intent", {
          p_intent_id: intent.id,
          p_status: "failed",
          p_mp_payment_id: payment?.id ? String(payment.id) : null,
          p_error: unusable
            ? `PIX ${payment.status}`
            : `PIX sem QR Code (${payment?.status_detail || payment?.status || "sem status"})`,
        });
        return NextResponse.json(
          {
            error: unusable
              ? "O PIX expirou ou foi cancelado. Tente gerar um novo."
              : "Mercado Pago não retornou o QR Code PIX. Tente novamente.",
          },
          { status: unusable ? 400 : 502 }
        );
      }
      await db.rpc("finish_payment_intent", {
        p_intent_id: intent.id,
        p_status: "processing",
        p_mp_payment_id: String(payment.id),
      });
      return NextResponse.json({
        ok: true,
        paymentId: payment.id,
        status: payment.status,
        qrCode: tx.qr_code,
        qrCodeBase64: tx.qr_code_base64,
        ticketUrl: tx.ticket_url,
      });
    }

    const creditErrors: string[] = [];

    // Débito/crédito aprovado: aplica direto (webhook também cobre)
    if (payment.status === "approved") {
      if (orderItemId !== undefined) {
        const itemMethod = paymentMethod === "pix" ? "pix" : "cartao";
        const { error: creditErr } = await db.rpc("credit_order_item_payment", {
          p_order_item_id: orderItemId,
          p_amount: amount,
          p_method: itemMethod,
          p_mp_payment_id: String(payment.id),
          p_note: "Mercado Pago",
        });
        if (creditErr) creditErrors.push(creditErr.message);
      } else if (orderId) {
        // Só grava mp_payment_id (a orders não tem payment_status).
        const syncedMethod = paymentMethod === "pix" ? "pix" : "cartao";
        const { error: updErr } = await db
          .from("orders")
          .update({ mp_payment_id: String(payment.id), payment_method: syncedMethod })
          .eq("id", orderId);
        if (updErr) creditErrors.push(updErr.message);

        const { data: prodItems } = await db
          .from("order_items")
          .select("id, payment_status")
          .eq("order_id", orderId)
          .eq("item_type", "produto")
          .neq("payment_status", "pago");

        for (const it of prodItems || []) {
          const { error } = await db.rpc("credit_order_item_payment", {
            p_order_item_id: it.id,
            p_amount: amount,
            p_method: syncedMethod,
            p_mp_payment_id: String(payment.id),
            p_note: "Mercado Pago",
          });
          if (error) creditErrors.push(error.message);
        }
      } else {
        const { error: applyErr } = await db.rpc("apply_so_payment", {
          p_service_order_id: serviceOrderId,
          p_amount: amount,
          p_payment_method: paymentMethod,
          p_mp_payment_id: String(payment.id),
        });
        if (applyErr) creditErrors.push(applyErr.message);

        // Notificação é best-effort: não entra como erro de crédito.
        await db.rpc("notify_payment_received", {
          p_service_order_id: serviceOrderId,
        });
      }
    }

    // A cobrança EXISTE no MP: a intenção fica aprovada mesmo se a baixa
    // local falhou. Assim um retry NÃO cobra de novo — e o webhook
    // concilia o crédito.
    await db.rpc("finish_payment_intent", {
      p_intent_id: intent.id,
      p_status: payment.status === "approved" ? "approved" : "processing",
      p_mp_payment_id: String(payment.id),
      p_error: creditErrors.length ? creditErrors.join("; ") : null,
    });

    if (creditErrors.length) {
      console.error("[MP/pay] cobrança criada mas crédito local falhou:", creditErrors);
      return NextResponse.json(
        {
          ok: false,
          paymentId: payment.id,
          status: payment.status,
          error:
            "Pagamento registrado no Mercado Pago, mas a baixa local está pendente. A conciliação é automática.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      paymentId: payment.id,
      status: payment.status,
    });
  } catch (e) {
    console.error("[MP/pay] unexpected error:", e);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
