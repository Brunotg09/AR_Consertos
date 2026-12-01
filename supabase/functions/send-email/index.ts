import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6";
import {
  buildOrderConfirmationEmail,
  buildOrderToAdminEmail,
  buildStatusUpdateEmail,
  buildAuditReportEmail,
} from "./templates.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function getTransporter() {
  const host = Deno.env.get("SMTP_HOST");
  const port = Number(Deno.env.get("SMTP_PORT")) || 587;
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");

  if (!host || !user || !pass) {
    console.error("SMTP config missing:", { host: !!host, user: !!user, pass: !!pass });
    throw new Error("SMTP configuration missing. Set SMTP_HOST, SMTP_USER, SMTP_PASS in Edge Function env vars.");
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: false,
    auth: { user, pass },
  });
}

function getFromAddress() {
  const name = Deno.env.get("SMTP_SENDER_NAME") || "AR Consertos";
  const email = Deno.env.get("SMTP_FROM") || Deno.env.get("SMTP_USER") || "noreply@arconsertos.com.br";
  return `${name} <${email}>`;
}

function formatBRL(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function formatNumber(num: number): string {
  return new Intl.NumberFormat("pt-BR").format(num);
}

function generateAuditHTML(report: any): string {
  const rd = report.report_data || {};
  const db = rd.db || {};
  const business = rd.business || {};
  const partners = business.partners || {};
  const gargalos = rd.gargalos || [];
  const today = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  const highGargalos = gargalos.filter((g: any) => g.severity === "high").length;
  const medGargalos = gargalos.filter((g: any) => g.severity === "medium").length;
  const lowGargalos = gargalos.filter((g: any) => g.severity === "low").length;
  const hasHighSeverity = highGargalos > 0;
  const hasAnyGargalo = gargalos.length > 0;
  const slowQueries = (db.slow_queries || []).slice(0, 5);
  const unusedIndexes = db.unused_indexes || [];
  const topTables = (db.top_tables || []).slice(0, 5);
  const vacuumStatus = db.vacuum_status || [];
  const cacheHit = db.performance?.cache_hit_ratio || 0;

  const severityColor = (s: string) => s === "high" ? "#DC2626" : s === "medium" ? "#D97706" : "#16A34A";
  const severityBg = (s: string) => s === "high" ? "#FEF2F2" : s === "medium" ? "#FFFBEB" : "#F0FDF4";
  const severityLabel = (s: string) => s === "high" ? "CRÍTICO" : s === "medium" ? "MÉDIO" : "BAIXO";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F1F5F9;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;width:100%;background:#FFFFFF;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">

        <!-- HEADER -->
        <tr>
          <td style="background:linear-gradient(135deg,#1E293B 0%,#334155 100%);padding:36px 32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td>
                  <div style="font-size:11px;font-weight:600;color:#94A3B8;text-transform:uppercase;letter-spacing:2px;margin-bottom:8px;">AR-Conserto</div>
                  <div style="font-size:26px;font-weight:700;color:#FFFFFF;line-height:1.2;">Relatório de Auditoria Semanal</div>
                  <div style="font-size:13px;color:#94A3B8;margin-top:6px;">${today}</div>
                </td>
                <td align="right" style="vertical-align:top;">
                  <div style="display:inline-block;padding:6px 14px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;
                    ${hasHighSeverity ? "background:#7F1D1D;color:#FCA5A5;" : hasAnyGargalo ? "background:#78350F;color:#FCD34D;" : "background:#14532D;color:#86EFAC;"}">
                    ${hasHighSeverity ? `⚠ ${highGargalos} crítico(s)` : hasAnyGargalo ? `⚡ ${gargalos.length} alerta(s)` : "✓ Saudável"}
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- KPIs PRINCIPAIS (7 dias) -->
        <tr>
          <td style="padding:28px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:4px;">Últimos 7 Dias</div>
            <div style="font-size:11px;color:#94A3B8;margin-bottom:16px;">Atividade da semana</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="25%" style="padding-right:8px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:16px 12px;text-align:center;">
                    <div style="font-size:24px;font-weight:700;color:#0F172A;">${formatNumber(business.os_created_7d || 0)}</div>
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-top:4px;">OS Criadas</div>
                  </div>
                </td>
                <td width="25%" style="padding-right:8px;">
                  <div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:16px 12px;text-align:center;">
                    <div style="font-size:24px;font-weight:700;color:#166534;">${formatNumber(business.os_completed_7d || 0)}</div>
                    <div style="font-size:10px;color:#166534;text-transform:uppercase;letter-spacing:0.5px;margin-top:4px;">Concluídas</div>
                  </div>
                </td>
                <td width="25%" style="padding-right:8px;">
                  <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:16px 12px;text-align:center;">
                    <div style="font-size:24px;font-weight:700;color:#92400E;">${formatNumber(business.os_in_progress || 0)}</div>
                    <div style="font-size:10px;color:#92400E;text-transform:uppercase;letter-spacing:0.5px;margin-top:4px;">Em Andamento</div>
                  </div>
                </td>
                <td width="25%">
                  <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:16px 12px;text-align:center;">
                    <div style="font-size:24px;font-weight:700;color:#991B1B;">${formatNumber(business.os_cancelled_7d || 0)}</div>
                    <div style="font-size:10px;color:#991B1B;text-transform:uppercase;letter-spacing:0.5px;margin-top:4px;">Canceladas</div>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- KPIs SECUNDÁRIOS (7 dias) -->
        <tr>
          <td style="padding:12px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="33%" style="padding-right:6px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;text-align:center;">
                    <div style="font-size:22px;font-weight:700;color:#C9A84C;">${business.conversion_rate_7d || 0}%</div>
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Conversão (7d)</div>
                  </div>
                </td>
                <td width="33%" style="padding:0 6px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;text-align:center;">
                    <div style="font-size:22px;font-weight:700;color:#0F172A;">${formatBRL(business.revenue_7d || 0)}</div>
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Comissão (7d)</div>
                  </div>
                </td>
                <td width="33%" style="padding-left:6px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;text-align:center;">
                    <div style="font-size:22px;font-weight:700;color:#0F172A;">${formatNumber(business.avg_acceptance_hours || 0)}h</div>
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Tempo Médio Aceite</div>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- TOTAIS GERAIS -->
        <tr>
          <td style="padding:20px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:4px;">Totais Gerais</div>
            <div style="font-size:11px;color:#94A3B8;margin-bottom:12px;">Desde o início</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="20%" style="padding-right:6px;">
                  <div style="background:#F1F5F9;border:1px solid #E2E8F0;border-radius:8px;padding:12px 8px;text-align:center;">
                    <div style="font-size:20px;font-weight:700;color:#0F172A;">${formatNumber(business.total_os_all || 0)}</div>
                    <div style="font-size:9px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Total OS</div>
                  </div>
                </td>
                <td width="20%" style="padding-right:6px;">
                  <div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:8px;padding:12px 8px;text-align:center;">
                    <div style="font-size:20px;font-weight:700;color:#166534;">${formatNumber(business.total_completed || 0)}</div>
                    <div style="font-size:9px;color:#166534;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Concluídas</div>
                  </div>
                </td>
                <td width="20%" style="padding-right:6px;">
                  <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px 8px;text-align:center;">
                    <div style="font-size:20px;font-weight:700;color:#991B1B;">${formatNumber(business.total_cancelled || 0)}</div>
                    <div style="font-size:9px;color:#991B1B;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Canceladas</div>
                  </div>
                </td>
                <td width="20%" style="padding-right:6px;">
                  <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:12px 8px;text-align:center;">
                    <div style="font-size:20px;font-weight:700;color:#92400E;">${formatNumber(business.total_expired || 0)}</div>
                    <div style="font-size:9px;color:#92400E;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Expiradas</div>
                  </div>
                </td>
                <td width="20%">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 8px;text-align:center;">
                    <div style="font-size:20px;font-weight:700;color:#C9A84C;">${formatBRL(business.total_revenue_all || 0)}</div>
                    <div style="font-size:9px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;">Receita Total</div>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- OFERTAS + PARCEIROS + RATING -->
        <tr>
          <td style="padding:16px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="33%" style="padding-right:6px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;">
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Ofertas</div>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Criadas (7d)</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#0F172A;">${formatNumber(business.offers_created_7d || 0)}</td>
                      </tr>
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Aceitas (7d)</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#16A34A;">${formatNumber(business.offers_accepted_7d || 0)}</td>
                      </tr>
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Total aceitas</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#0F172A;">${formatNumber(business.total_offers_accepted || 0)}</td>
                      </tr>
                    </table>
                  </div>
                </td>
                <td width="33%" style="padding:0 6px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;">
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Parceiros</div>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Ativos</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#16A34A;">${formatNumber(partners.active_partners || 0)}</td>
                      </tr>
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Total</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#0F172A;">${formatNumber(partners.total_partners || 0)}</td>
                      </tr>
                    </table>
                  </div>
                </td>
                <td width="33%" style="padding-left:6px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:14px;">
                    <div style="font-size:10px;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Avaliações</div>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Nota média</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#C9A84C;">${business.avg_rating || 0} ⭐</td>
                      </tr>
                      <tr>
                        <td style="font-size:12px;color:#475569;padding:2px 0;">Total reviews</td>
                        <td align="right" style="font-size:12px;font-weight:600;color:#0F172A;">${formatNumber(business.total_ratings || 0)}</td>
                      </tr>
                    </table>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- BANCO DE DADOS -->
        <tr>
          <td style="padding:28px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:14px;">Banco de Dados</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="20%" style="padding-right:5px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 6px;text-align:center;">
                    <div style="font-size:15px;font-weight:700;color:#0F172A;">${db.size?.database_size || "N/A"}</div>
                    <div style="font-size:9px;color:#94A3B8;text-transform:uppercase;letter-spacing:0.5px;margin-top:3px;">Tamanho</div>
                  </div>
                </td>
                <td width="20%" style="padding-right:5px;">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 6px;text-align:center;">
                    <div style="font-size:15px;font-weight:700;color:#0F172A;">${formatNumber(db.connections?.active_connections || 0)}/${formatNumber(db.connections?.max_connections || 0)}</div>
                    <div style="font-size:9px;color:#94A3B8;text-transform:uppercase;letter-spacing:0.5px;margin-top:3px;">Conexões</div>
                  </div>
                </td>
                <td width="20%" style="padding-right:5px;">
                  <div style="background:${cacheHit >= 95 ? "#F0FDF4" : cacheHit >= 85 ? "#FFFBEB" : "#FEF2F2"};border:1px solid ${cacheHit >= 95 ? "#BBF7D0" : cacheHit >= 85 ? "#FDE68A" : "#FECACA"};border-radius:8px;padding:12px 6px;text-align:center;">
                    <div style="font-size:15px;font-weight:700;color:${cacheHit >= 95 ? "#166534" : cacheHit >= 85 ? "#92400E" : "#DC2626"};">${cacheHit}%</div>
                    <div style="font-size:9px;color:#94A3B8;text-transform:uppercase;letter-spacing:0.5px;margin-top:3px;">Cache Hit</div>
                  </div>
                </td>
                <td width="20%" style="padding-right:5px;">
                  <div style="background:${(db.errors?.deadlocks_7d || 0) > 0 ? "#FEF2F2" : "#F0FDF4"};border:1px solid ${(db.errors?.deadlocks_7d || 0) > 0 ? "#FECACA" : "#BBF7D0"};border-radius:8px;padding:12px 6px;text-align:center;">
                    <div style="font-size:15px;font-weight:700;color:${(db.errors?.deadlocks_7d || 0) > 0 ? "#DC2626" : "#166534"};">${formatNumber(db.errors?.deadlocks_7d || 0)}</div>
                    <div style="font-size:9px;color:#94A3B8;text-transform:uppercase;letter-spacing:0.5px;margin-top:3px;">Deadlocks</div>
                  </div>
                </td>
                <td width="20%">
                  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 6px;text-align:center;">
                    <div style="font-size:15px;font-weight:700;color:#0F172A;">${unusedIndexes.length}</div>
                    <div style="font-size:9px;color:#94A3B8;text-transform:uppercase;letter-spacing:0.5px;margin-top:3px;">Índices Ociosos</div>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- QUERIES LENTAS -->
        ${slowQueries.length > 0 ? `
        <tr>
          <td style="padding:24px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:12px;">Queries Mais Lentas</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
              <tr style="background:#F8FAFC;">
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Query</th>
                <th style="padding:10px 8px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Média</th>
                <th style="padding:10px 8px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Total</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Calls</th>
              </tr>
              ${slowQueries.map((q: any, i: number) => `
              <tr style="${i % 2 === 1 ? "background:#FAFAFA;" : ""}border-bottom:1px solid #F1F5F9;">
                <td style="padding:8px 12px;font-size:11px;font-family:'SF Mono',Monaco,Consolas,monospace;color:#334155;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${q.query}</td>
                <td style="padding:8px;text-align:right;font-size:12px;font-weight:600;color:${q.mean_ms > 1000 ? "#DC2626" : q.mean_ms > 500 ? "#D97706" : "#0F172A"};">${formatNumber(Math.round(q.mean_ms))}ms</td>
                <td style="padding:8px;text-align:right;font-size:12px;color:#64748B;">${formatNumber(Math.round(q.total_ms))}ms</td>
                <td style="padding:8px 12px;text-align:right;font-size:12px;color:#64748B;">${formatNumber(q.calls)}</td>
              </tr>`).join("")}
            </table>
          </td>
        </tr>` : ""}

        <!-- TOP TABELAS -->
        ${topTables.length > 0 ? `
        <tr>
          <td style="padding:24px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:12px;">Maiores Tabelas</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
              <tr style="background:#F8FAFC;">
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Tabela</th>
                <th style="padding:10px 8px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Linhas</th>
                <th style="padding:10px 8px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Dead</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Seq Scan</th>
              </tr>
              ${topTables.map((t: any, i: number) => `
              <tr style="${i % 2 === 1 ? "background:#FAFAFA;" : ""}border-bottom:1px solid #F1F5F9;">
                <td style="padding:8px 12px;font-size:12px;font-weight:500;color:#0F172A;">${t.table}</td>
                <td style="padding:8px;text-align:right;font-size:12px;color:#334155;">${formatNumber(t.live_rows || 0)}</td>
                <td style="padding:8px;text-align:right;font-size:12px;color:${(t.dead_rows || 0) > 1000 ? "#DC2626" : "#94A3B8"};">${formatNumber(t.dead_rows || 0)}</td>
                <td style="padding:8px 12px;text-align:right;font-size:12px;color:#64748B;">${formatNumber(t.seq_scan || 0)}</td>
              </tr>`).join("")}
            </table>
          </td>
        </tr>` : ""}

        <!-- GARGALOS -->
        ${hasAnyGargalo ? `
        <tr>
          <td style="padding:24px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:12px;">
              Gargalos Detectados
              <span style="margin-left:8px;font-weight:400;text-transform:none;letter-spacing:0;">
                ${highGargalos > 0 ? `<span style="color:#DC2626;">${highGargalos} crítico(s)</span>` : ""}
                ${medGargalos > 0 ? `<span style="color:#D97706;">${medGargalos > 0 && highGargalos > 0 ? " • " : ""}${medGargalos} médio(s)</span>` : ""}
                ${lowGargalos > 0 ? `<span style="color:#16A34A;">${lowGargalos > 0 && (highGargalos > 0 || medGargalos > 0) ? " • " : ""}${lowGargalos} baixo(s)</span>` : ""}
              </span>
            </div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              ${gargalos.map((g: any) => `
              <tr>
                <td style="padding:6px 0;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${severityBg(g.severity)};border:1px solid ${g.severity === "high" ? "#FECACA" : g.severity === "medium" ? "#FDE68A" : "#BBF7D0"};border-radius:8px;">
                    <tr>
                      <td style="padding:10px 14px;">
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                          <tr>
                            <td style="font-size:12px;color:#334155;line-height:1.4;">${g.gargalo}</td>
                            <td align="right" style="width:70px;vertical-align:top;">
                              <span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:9px;font-weight:700;letter-spacing:0.5px;
                                background:${severityColor(g.severity)};color:#FFFFFF;">${severityLabel(g.severity)}</span>
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>`).join("")}
            </table>
          </td>
        </tr>` : ""}

        <!-- ÍNDICES OCIOSOS -->
        ${unusedIndexes.length > 0 ? `
        <tr>
          <td style="padding:24px 32px 0;">
            <div style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:12px;">Índices Não Utilizados</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
              <tr style="background:#F8FAFC;">
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Índice</th>
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Tabela</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #E2E8F0;">Tamanho</th>
              </tr>
              ${unusedIndexes.slice(0, 8).map((idx: any, i: number) => `
              <tr style="${i % 2 === 1 ? "background:#FAFAFA;" : ""}border-bottom:1px solid #F1F5F9;">
                <td style="padding:8px 12px;font-size:11px;font-family:'SF Mono',Monaco,Consolas,monospace;color:#334155;">${idx.index}</td>
                <td style="padding:8px 12px;font-size:12px;color:#64748B;">${idx.table}</td>
                <td style="padding:8px 12px;text-align:right;font-size:12px;font-weight:500;color:#0F172A;">${idx.size || "N/A"}</td>
              </tr>`).join("")}
            </table>
          </td>
        </tr>` : ""}

        <!-- FOOTER -->
        <tr>
          <td style="padding:32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #E2E8F0;padding-top:20px;">
              <tr>
                <td>
                  <div style="font-size:11px;color:#94A3B8;">Gerado automaticamente pelo sistema de auditoria AR-Conserto</div>
                  <div style="font-size:11px;color:#94A3B8;margin-top:3px;">${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</div>
                </td>
                <td align="right">
                  <div style="font-size:11px;color:#94A3B8;">Anexo: planilha CSV com dados completos</div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
}

function generateCSV(report: any): string {
  const rd = report.report_data || {};
  const db = rd.db || {};
  const business = rd.business || {};
  const partners = business.partners || {};
  const gargalos = rd.gargalos || [];
  const lines: string[] = [];

  // BOM UTF-8 para Excel reconhecer acentos
  const BOM = "\uFEFF";

  // === CABEÇALHO ===
  lines.push("RELATÓRIO DE AUDITORIA SEMANAL - AR-CONSERTO");
  lines.push(`Período;${new Date().toLocaleDateString("pt-BR")} - ${new Date(Date.now() + 7 * 86400000).toLocaleDateString("pt-BR")}`);
  lines.push(`Gerado em;${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`);
  lines.push("");

  // === MÉTRICAS DE NEGÓCIO (7 DIAS) ===
  lines.push("[ MÉTRICAS - ÚLTIMOS 7 DIAS ]");
  lines.push("Métrica;Valor");
  lines.push(`OS Criadas;${business.os_created_7d || 0}`);
  lines.push(`OS Concluídas;${business.os_completed_7d || 0}`);
  lines.push(`OS Canceladas;${business.os_cancelled_7d || 0}`);
  lines.push(`OS Expiradas;${business.os_expired_7d || 0}`);
  lines.push(`Ofertas Criadas;${business.offers_created_7d || 0}`);
  lines.push(`Ofertas Aceitas;${business.offers_accepted_7d || 0}`);
  lines.push(`Taxa de Conversão;${business.conversion_rate_7d || 0}%`);
  lines.push(`Tempo Médio Aceite (h);${business.avg_acceptance_hours || 0}`);
  lines.push(`Comissão 7 dias (R$);${(business.revenue_7d || 0).toFixed(2)}`);
  lines.push("");

  // === TOTAIS GERAIS ===
  lines.push("[ TOTAIS GERAIS ]");
  lines.push("Métrica;Valor");
  lines.push(`Total OS;${business.total_os_all || 0}`);
  lines.push(`Total Concluídas;${business.total_completed || 0}`);
  lines.push(`Total Canceladas;${business.total_cancelled || 0}`);
  lines.push(`Total Expiradas;${business.total_expired || 0}`);
  lines.push(`Total Ofertas Aceitas;${business.total_offers_accepted || 0}`);
  lines.push(`Receita Total (R$);${(business.total_revenue_all || 0).toFixed(2)}`);
  lines.push(`Nota Média;${business.avg_rating || 0}`);
  lines.push(`Total Avaliações;${business.total_ratings || 0}`);
  lines.push(`OS Em Andamento;${business.os_in_progress || 0}`);
  lines.push(`OS Pendentes;${business.os_pending || 0}`);
  lines.push("");

  // === PARCEIROS ===
  lines.push("[ PARCEIROS ]");
  lines.push("Métrica;Valor");
  lines.push(`Parceiros Ativos;${partners.active_partners || 0}`);
  lines.push(`Total de Parceiros;${partners.total_partners || 0}`);
  lines.push("");

  // === BANCO DE DADOS ===
  lines.push("[ BANCO DE DADOS ]");
  lines.push("Métrica;Valor");
  lines.push(`Tamanho do Banco;${db.size?.database_size || "N/A"}`);
  lines.push(`Conexões Ativas;${db.connections?.active_connections || 0}`);
  lines.push(`Conexões Idle;${db.connections?.idle_connections || 0}`);
  lines.push(`Conexões Total;${db.connections?.total_connections || 0}`);
  lines.push(`Conexões Máximo;${db.connections?.max_connections || 0}`);
  lines.push(`Cache Hit Ratio;${db.performance?.cache_hit_ratio || 0}%`);
  lines.push(`Deadlocks 7 dias;${db.errors?.deadlocks_7d || 0}`);
  lines.push(`Conflitos 7 dias;${db.errors?.conflicts_7d || 0}`);
  lines.push(`Índices Não Usados;${(db.unused_indexes || []).length}`);
  lines.push("");

  // === QUERIES LENTAS ===
  const slowQueries = db.slow_queries || [];
  if (slowQueries.length > 0) {
    lines.push("[ QUERIES MAIS LENTAS ]");
    lines.push("Query;Chamadas;Média (ms);Total (ms)");
    slowQueries.forEach((q: any) => {
      const query = String(q.query || "").replace(/"/g, '""').replace(/\n/g, " ").substring(0, 150);
      lines.push(`"${query}";${q.calls || 0};${(q.mean_ms || 0).toFixed(2)};${(q.total_ms || 0).toFixed(2)}`);
    });
    lines.push("");
  }

  // === TOP TABELAS ===
  const topTables = db.top_tables || [];
  if (topTables.length > 0) {
    lines.push("[ TOP TABELAS ]");
    lines.push("Tabela;Linhas Vivas;Dead Rows;Seq Scan;Idx Scan;Último Vacuum");
    topTables.forEach((t: any) => {
      lines.push(`${t.table};${t.live_rows || 0};${t.dead_rows || 0};${t.seq_scan || 0};${t.idx_scan || 0};${t.last_vacuum || "N/A"}`);
    });
    lines.push("");
  }

  // === ÍNDICES NÃO USADOS ===
  const unusedIndexes = db.unused_indexes || [];
  if (unusedIndexes.length > 0) {
    lines.push("[ ÍNDICES NÃO UTILIZADOS ]");
    lines.push("Índice;Tabela;Tamanho");
    unusedIndexes.forEach((idx: any) => {
      lines.push(`${idx.index};${idx.table};${idx.size || "N/A"}`);
    });
    lines.push("");
  }

  // === VACUUM PENDENTE ===
  const vacuumStatus = db.vacuum_status || [];
  if (vacuumStatus.length > 0) {
    lines.push("[ TABELAS PRECISANDO DE VACUUM ]");
    lines.push("Tabela;Linhas Vivas;Dead Rows;% Dead;Último Vacuum");
    vacuumStatus.forEach((v: any) => {
      lines.push(`${v.table};${v.live_rows || 0};${v.dead_rows || 0};${v.dead_pct || 0}%;${v.last_autovacuum || "Nunca"}`);
    });
    lines.push("");
  }

  // === GARGALOS ===
  if (gargalos.length > 0) {
    lines.push("[ GARGALOS DETECTADOS ]");
    lines.push("Gargalo;Severidade");
    gargalos.forEach((g: any) => {
      const desc = String(g.gargalo || "").replace(/"/g, '""');
      const sev = g.severity === "high" ? "CRÍTICO" : g.severity === "medium" ? "MÉDIO" : "BAIXO";
      lines.push(`"${desc}";${sev}`);
    });
  }

  return BOM + lines.join("\r\n");
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body: any = await req.json();
    const { type } = body;

    if (!type) {
      return new Response(
        JSON.stringify({ error: "type is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const transporter = getTransporter();
    const from = getFromAddress();

    // =============================================
    // TIPO: send_pending_audits
    // Busca relatórios pendentes, gera HTML/CSV e envia via SMTP
    // =============================================
    if (type === "send_pending_audits") {
      const { data: reports, error: fetchError } = await supabase
        .from("audit_reports")
        .select("id, report_type, report_data")
        .eq("emailed", false)
        .gt("created_at", new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
        .order("created_at", { ascending: true })
        .limit(10);

      if (fetchError) {
        throw new Error(`Erro ao buscar relatórios: ${fetchError.message}`);
      }

      if (!reports || reports.length === 0) {
        return new Response(
          JSON.stringify({ success: true, message: "Nenhum relatório pendente para envio", sent: 0 }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const emailTo = Deno.env.get("AUDIT_EMAIL_TO");
      if (!emailTo) {
        throw new Error("AUDIT_EMAIL_TO não configurado nos secrets da Edge Function");
      }
      const recipients = emailTo.split(",").map((e) => e.trim()).filter(Boolean);

      let sentCount = 0;
      const errors: string[] = [];

      for (const report of reports) {
        try {
          const rd = report.report_data || {};
          const highGargalos = rd.gargalos?.filter((g: any) => g.severity === "high").length || 0;

          const subject =
            highGargalos > 0
              ? `[ALERTA] Auditoria ${report.report_type} — ${highGargalos} gargalos críticos`
              : `[AUDITORIA ${report.report_type.toUpperCase()}] ${rd.business?.os_created || 0} OSs • ${rd.business?.conversion_rate || 0}% conversão • ${rd.db?.size?.database_size || "N/A"}`;

          const html = generateAuditHTML(report);
          const csv = generateCSV(report);

          await transporter.sendMail({
            from,
            to: recipients.join(", "),
            subject,
            html,
            attachments: [
              {
                filename: `auditoria-${report.report_type}-${new Date().toISOString().split("T")[0]}.csv`,
                content: csv,
                contentType: "text/csv; charset=utf-8",
              },
            ],
          });

          const { error: updateError } = await supabase
            .from("audit_reports")
            .update({ emailed: true, emailed_at: new Date().toISOString() })
            .eq("id", report.id);

          if (updateError) {
            console.warn("Erro ao atualizar audit_reports:", updateError);
          }

          sentCount++;
          await new Promise((r) => setTimeout(r, 500));
        } catch (err) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          errors.push(`${report.id}: ${errorMsg}`);

          await supabase
            .from("audit_reports")
            .update({ emailed: false, email_error: errorMsg })
            .eq("id", report.id);
        }
      }

      return new Response(
        JSON.stringify({ success: true, sent: sentCount, total: reports.length, errors: errors.length > 0 ? errors : undefined }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =============================================
    // TIPO: audit_report — envia relatório genérico (HTML + anexos)
    // =============================================
    if (type === "audit_report") {
      if (!body.subject || !body.html) {
        return new Response(
          JSON.stringify({ error: "subject and html are required for audit_report" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const to = body.to || Deno.env.get("AUDIT_EMAIL_TO") || "";
      if (!to) {
        return new Response(
          JSON.stringify({ error: "No recipients (to or AUDIT_EMAIL_TO)" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const recipients = (Array.isArray(body.to) ? body.to : String(to).split(",")).map((e: string) => e.trim()).filter(Boolean);
      const subject = body.subject;
      const html = buildAuditReportEmail({ subject: body.subject, html: body.html });

      for (const email of recipients) {
        const mailOptions: any = { from, to: email, subject, html };
        if (body.attachments && body.attachments.length > 0) {
          mailOptions.attachments = body.attachments.map((a: any) => ({
            filename: a.filename,
            content: a.content,
            encoding: "base64",
            contentType: a.contentType,
          }));
        }
        await transporter.sendMail(mailOptions);
      }

      return new Response(
        JSON.stringify({ success: true, sentTo: recipients.length }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =============================================
    // TIPOS EXISTENTES: order_confirmation, order_to_admin, order_status_update
    // =============================================
    const { orderId, customerName, status } = body;

    if (!orderId) {
      return new Response(
        JSON.stringify({ error: "orderId is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("*, user:user_id(full_name), cliente:cliente_id(nome, email)")
      .eq("id", orderId)
      .single();

    if (orderError || !order) {
      return new Response(
        JSON.stringify({ error: "Order not found", details: orderError?.message }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: privateData } = await supabase
      .from("user_private")
      .select("email")
      .eq("id", order.user_id)
      .single();

    const origin = req.headers.get("origin") || "https://ar-consertos.vercel.app";
    const customerEmail = privateData?.email || order.cliente?.email;
    const customerFullName = order.user?.full_name || order.cliente?.nome || customerName || "Cliente";

    const { data: orderItems } = await supabase
      .from("order_items")
      .select("item_name, quantity, price")
      .eq("order_id", orderId);

    const items = (orderItems || []).map((i: any) => ({
      name: i.item_name,
      quantity: i.quantity,
      price: i.price,
    }));

    const total = items.reduce((sum: number, i: any) => sum + i.price * i.quantity, 0);

    let subject = "";
    let html = "";

    switch (type) {
      case "order_confirmation": {
        if (!customerEmail) {
          return new Response(
            JSON.stringify({ error: "Customer email not found" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        subject = `Recebemos seu pedido #${orderId.slice(0, 8).toUpperCase()} — AR Consertos`;
        html = buildOrderConfirmationEmail({
          orderId,
          customerName: customerFullName,
          items,
          total,
          trackingUrl: `${origin}/pedido/${orderId}`,
        });
        break;
      }

      case "order_to_admin": {
        const { data: admins } = await supabase
          .from("user_roles")
          .select("user_id")
          .eq("role", "admin");

        if (!admins || admins.length === 0) {
          return new Response(
            JSON.stringify({ message: "No admins to notify" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const adminEmails: string[] = [];
        for (const admin of admins) {
          const { data: adminPrivate } = await supabase
            .from("user_private")
            .select("email")
            .eq("id", admin.user_id)
            .single();
          if (adminPrivate?.email) adminEmails.push(adminPrivate.email);
        }

        if (adminEmails.length === 0) {
          return new Response(
            JSON.stringify({ message: "No admin emails found" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        subject = `Novo Pedido #${orderId.slice(0, 8).toUpperCase()} — AR Consertos`;
        html = buildOrderToAdminEmail({
          orderId,
          customerName: customerFullName,
          customerEmail: customerEmail || "N/A",
          items,
          total,
          adminUrl: `${origin}/private/pedidos/`,
        });

        for (const email of adminEmails) {
          await transporter.sendMail({ from, to: email, subject, html });
        }

        return new Response(
          JSON.stringify({ success: true, sentTo: adminEmails.length }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      case "order_status_update": {
        if (!customerEmail) {
          return new Response(
            JSON.stringify({ error: "Customer email not found" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        if (!status) {
          return new Response(
            JSON.stringify({ error: "status is required" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        subject = `Seu pedido #${orderId.slice(0, 8).toUpperCase()} — Status: ${status} — AR Consertos`;
        html = buildStatusUpdateEmail({
          orderId,
          customerName: customerFullName,
          status,
          trackingUrl: `${origin}/pedido/${orderId}`,
        });
        break;
      }

      default:
        return new Response(
          JSON.stringify({ error: "Invalid type" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    }

    await transporter.sendMail({ from, to: customerEmail!, subject, html });

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("Email error:", error?.message || error);
    return new Response(
      JSON.stringify({ error: error?.message || "Internal server error", details: String(error) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
