// test-audit.mjs
// Teste rápido da auditoria semanal via Supabase JS Client
// Uso: node test-audit.mjs

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL || 'https://xxx.supabase.co';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!serviceKey) {
  console.error('❌ SUPABASE_SERVICE_ROLE_KEY não definido no .env');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey);

async function runTest() {
  console.log('🔍 Testando Auditoria Semanal...\n');

  // 1. Testar run_weekly_audit via RPC
  console.log('1️⃣  Executando run_weekly_audit()...');
  const { data: reportId, error: rpcError } = await supabase.rpc('run_weekly_audit');
  
  if (rpcError) {
    console.error('❌ Erro RPC:', rpcError);
    return;
  }
  
  console.log(`   ✅ Report ID: ${reportId}\n`);

  // 2. Buscar relatório criado
  console.log('2️⃣  Buscando relatório...');
  const { data: report, error: selectError } = await supabase
    .from('audit_reports')
    .select('*')
    .eq('id', reportId)
    .single();

  if (selectError) {
    console.error('❌ Erro ao buscar:', selectError);
    return;
  }

  console.log(`   ✅ Tipo: ${report.report_type}`);
  console.log(`   ✅ Email enviado: ${report.emailed}`);
  console.log(`   ✅ Criado em: ${report.created_at}`);
  console.log(`   ✅ Período: ${report.period_start} → ${report.period_end}\n`);

  // 3. Mostrar métricas principais
  const { business, db, gargalos } = report.report_data;
  console.log('3️⃣  Métricas de Negócio:');
  console.log(`   📦 OS Criadas: ${business.os_created}`);
  console.log(`   ✅ OS Concluídas: ${business.os_completed}`);
  console.log(`   📈 Taxa Conversão: ${business.conversion_rate}%`);
  console.log(`   💰 Comissão 7d: R$ ${business.revenue_7d.toLocaleString('pt-BR')}`);
  console.log(`   👥 Parceiros Ativos: ${business.partners?.active_partners || 0}\n`);

  console.log('4️⃣  Banco de Dados:');
  console.log(`   🗄️ Tamanho: ${db.size.database_size}`);
  console.log(`   🔗 Conexões: ${db.connections.active_connections}/${db.connections.max_connections}`);
  console.log(`   🐌 Queries lentas: ${db.slow_queries.length}`);
  console.log(`   📊 Top tabelas: ${db.top_tables.length}`);
  console.log(`   🗑️ Índices não usados: ${db.unused_indexes.length}`);
  console.log(`   ⚠️ Deadlocks (7d): ${db.errors.deadlocks_7d}\n`);

  console.log('5️⃣  Gargalos Detectados:');
  if (gargalos.length === 0) {
    console.log('   ✅ Nenhum gargalo crítico\n');
  } else {
    gargalos.forEach((g, i) => {
      const icon = g.severity === 'high' ? '🔴' : g.severity === 'medium' ? '🟡' : '🟢';
      console.log(`   ${icon} [${g.severity.toUpperCase()}] ${g.gargalo}`);
    });
    console.log('');
  }

  // 6. Testar summary
  console.log('6️⃣  Testando get_audit_summary()...');
  const { data: summary } = await supabase.rpc('get_audit_summary', { p_report_id: reportId });
  console.log('   ✅ Summary:', JSON.stringify(summary, null, 2));

  // 7. Testar send_pending_audit_emails
  console.log('\n7️⃣  Testando send_pending_audit_emails()...');
  const { data: sentCount, error: sendError } = await supabase.rpc('send_pending_audit_emails');
  if (sendError) {
    console.error('❌ Erro ao enviar:', sendError);
  } else {
    console.log(`   ✅ Relatórios na fila de envio: ${sentCount}`);
  }

  console.log('\n✅ Teste completo! Verifique se o email chegou.');

  // 8. Dica para testar Edge Function
  console.log('\n📧 Para testar envio de email (Edge Function send-pending-audits):');
  console.log(`   curl -X POST '${supabaseUrl}/functions/v1/send-pending-audits' \\`);
  console.log(`     -H 'Authorization: Bearer ${serviceKey}' \\`);
  console.log(`     -H 'Content-Type: application/json' \\`);
  console.log(`     -d '{}'`);
}

runTest().catch(console.error);