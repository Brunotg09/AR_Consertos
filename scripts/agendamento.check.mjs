import assert from "node:assert/strict";

const { dataAgendamento, diasAte, estaOcultoDoGeral, kindDoLembrete,
        situacaoDoSelo, dataParaISO, dataSP } = await import("../lib/agendamento.ts");

const hoje = new Date(2026, 9, 25); // 25/10/2026

// dataAgendamento: menor data entre os itens, ignorando null
assert.equal(dataAgendamento([{ scheduled_date: "2026-12-01" }, { scheduled_date: "2026-11-10" }]), "2026-11-10");
assert.equal(dataAgendamento([{ scheduled_date: null }]), null);
assert.equal(dataAgendamento([]), null);

// diasAte: diferença em dias de calendário
assert.equal(diasAte("2026-11-01", hoje), 7);
assert.equal(diasAte("2026-10-25", hoje), 0);
assert.equal(diasAte("2026-10-20", hoje), -5);
assert.equal(diasAte(null, hoje), null);

// estaOcultoDoGeral: > 30 dias esconde do Geral; 30 exatos NÃO esconde
assert.equal(estaOcultoDoGeral("2026-12-06", hoje), true);   // 42 dias
assert.equal(estaOcultoDoGeral("2026-11-24", hoje), false);  // 30 dias
assert.equal(estaOcultoDoGeral(null, hoje), false);

// kindDoLembrete: janelas mutuamente exclusivas
assert.equal(kindDoLembrete("2026-10-20", hoje), "atrasado");
assert.equal(kindDoLembrete("2026-10-25", hoje), "hoje");
assert.equal(kindDoLembrete("2026-11-01", hoje), "proxima_semana"); // 7 dias
assert.equal(kindDoLembrete("2026-11-03", hoje), null);            // 9 dias
assert.equal(kindDoLembrete(null, hoje), null);

// situacaoDoSelo
assert.equal(situacaoDoSelo("2026-10-20", hoje), "atrasado");
assert.equal(situacaoDoSelo("2026-10-25", hoje), "hoje");
assert.equal(situacaoDoSelo("2026-11-01", hoje), "atencao");
assert.equal(situacaoDoSelo("2026-11-10", hoje), "normal");
assert.equal(situacaoDoSelo(null, hoje), null);

// dataParaISO: meio-dia fixo em São Paulo (-03:00), independente do fuso da máquina
assert.equal(dataParaISO("2026-11-01"), "2026-11-01T12:00:00-03:00");

// dataSP: dia em America/Sao_Paulo; date-only é devolvido como está
assert.equal(dataSP("2026-11-01"), "2026-11-01");
assert.equal(dataSP(dataParaISO("2026-11-01")), "2026-11-01");
assert.equal(dataSP("2026-11-01T15:00:00.000Z"), "2026-11-01"); // = meio-dia de SP

// Consistência de fuso: date-only e o ISO gerado por dataParaISO caem no mesmo dia
assert.equal(diasAte("2026-11-01", hoje), diasAte(dataParaISO("2026-11-01"), hoje));

console.log("agendamento: OK");
