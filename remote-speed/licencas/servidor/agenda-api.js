// Agenda de backup preventivo (por loja = dono da licença).
// - A loja agenda no painel: computador, data/hora, repetição, pastas, observação.
// - O programa do computador do cliente pergunta a cada poucos minutos se há backup na hora;
//   mostra o aviso pedindo autorização e devolve a resposta.
// - Recusou / não respondeu / falhou: tenta de novo no dia seguinte, no mesmo horário.
// - A loja recebe e-mail a cada resultado.
'use strict';
const DIA = 24 * 60 * 60 * 1000;
const SEM_RESPOSTA_MS = 30 * 60 * 1000;  // aviso exibido e sem resposta em 30 min = adiado
const MAX_PASTAS = 12;

module.exports = function criarAgenda({ db, q, R, acoes, sessaoDe, semSessao }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agenda (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, computador TEXT NOT NULL,
      nome TEXT, quando INTEGER NOT NULL, repetir TEXT NOT NULL DEFAULT 'nao', pastas TEXT NOT NULL, nota TEXT,
      proxima INTEGER NOT NULL, estado TEXT NOT NULL DEFAULT 'agendado', exibido_em INTEGER, tentativas INTEGER DEFAULT 0,
      ultimo TEXT, criado_em INTEGER);
    CREATE INDEX IF NOT EXISTS agenda_pc ON agenda (computador, proxima);
    CREATE TABLE IF NOT EXISTS agenda_hist (agenda_id INTEGER, quando INTEGER, resultado TEXT, detalhe TEXT);
  `);
  const a = {
    criar: db.prepare(`INSERT INTO agenda (email,computador,nome,quando,repetir,pastas,nota,proxima,criado_em) VALUES (?,?,?,?,?,?,?,?,?)`),
    doEmail: db.prepare(`SELECT * FROM agenda WHERE email=? AND estado!='removido' ORDER BY proxima`),
    um: db.prepare('SELECT * FROM agenda WHERE id=?'),
    remover: db.prepare(`UPDATE agenda SET estado='removido' WHERE id=? AND email=?`),
    pendente: db.prepare(`SELECT * FROM agenda WHERE computador=? AND estado IN ('agendado','adiado') AND proxima<=? ORDER BY proxima LIMIT 1`),
    exibir: db.prepare('UPDATE agenda SET exibido_em=? WHERE id=?'),
    atualizar: db.prepare('UPDATE agenda SET proxima=?, estado=?, exibido_em=NULL, tentativas=?, ultimo=? WHERE id=?'),
    hist: db.prepare('INSERT INTO agenda_hist (agenda_id,quando,resultado,detalhe) VALUES (?,?,?,?)'),
    histDe: db.prepare('SELECT * FROM agenda_hist WHERE agenda_id=? ORDER BY quando DESC LIMIT 10'),
    expirados: db.prepare(`SELECT * FROM agenda WHERE exibido_em IS NOT NULL AND exibido_em<? AND estado IN ('agendado','adiado')`),
  };

  const limpa = (t, n) => String(t || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  function proximaRepeticao(quando, repetir, agora) {
    let p = quando;
    const avancar = (x) => { if (repetir === 'semanal') return x + 7 * DIA; const d = new Date(x); d.setMonth(d.getMonth() + 1); return d.getTime(); };
    while (p <= agora) p = avancar(p);
    return p;
  }
  function amanhaMesmaHora(item, agora) {
    const base = new Date(item.quando);
    const p = new Date(agora + DIA);
    p.setUTCHours(base.getUTCHours(), base.getUTCMinutes(), 0, 0);
    if (p.getTime() <= agora) return p.getTime() + DIA;
    return p.getTime();
  }
  function avisarLoja(item, assunto, texto) {
    if (!acoes._enviarEmail) return;
    acoes._enviarEmail(item.email, assunto, texto + '\n\nRemote Speed · painel da sua licença').catch(() => {});
  }
  const fmt = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const nomePc = (i) => (i.nome ? `${i.nome} (${i.computador})` : i.computador);

  function registrar(item, resultado, detalhe, agora) {
    a.hist.run(item.id, agora, resultado, limpa(detalhe, 300));
    if (resultado === 'feito') {
      const prox = item.repetir === 'nao' ? item.proxima : proximaRepeticao(item.quando, item.repetir, agora);
      a.atualizar.run(prox, item.repetir === 'nao' ? 'feito' : 'agendado', 0, 'feito', item.id);
      avisarLoja(item, `Backup feito: ${nomePc(item)}`, `O backup preventivo do computador ${nomePc(item)} foi feito em ${fmt(agora)}.${detalhe ? '\n' + limpa(detalhe, 300) : ''}`);
    } else if (resultado === 'autorizado') {
      a.atualizar.run(item.proxima, 'autorizado', item.tentativas || 0, 'autorizado', item.id);
      avisarLoja(item, `Cliente autorizou o backup: ${nomePc(item)}`, `O cliente autorizou agora (${fmt(agora)}) o backup preventivo do computador ${nomePc(item)}.\nPastas: ${JSON.parse(item.pastas).join(', ')}`);
    } else { // recusado, sem_resposta, falhou
      const prox = amanhaMesmaHora(item, agora);
      a.atualizar.run(prox, 'adiado', (item.tentativas || 0) + 1, resultado, item.id);
      const motivo = { recusado: 'o cliente não autorizou agora', sem_resposta: 'ninguém respondeu o aviso', falhou: 'o backup falhou' }[resultado] || resultado;
      avisarLoja(item, `Backup adiado para amanhã: ${nomePc(item)}`, `O backup preventivo do computador ${nomePc(item)} foi adiado porque ${motivo}.\nNova tentativa: ${fmt(prox)}.${detalhe ? '\nDetalhe: ' + limpa(detalhe, 300) : ''}`);
    }
  }

  // aviso exibido há mais de 30 min sem resposta: adia para amanhã
  setInterval(() => {
    const agora = Date.now();
    for (const it of a.expirados.all(agora - SEM_RESPOSTA_MS)) registrar(it, 'sem_resposta', '', agora);
  }, 60 * 1000).unref();

  // ---------- painel da loja
  function computadorDaLoja(email, id) {
    const m = q.maquina.get(String(id || ''));
    const lic = m && q.licenca.get(m.licenca_hash);
    return lic && lic.email === email ? m : null;
  }
  acoes['painel/agenda-listar'] = (c, ctx) => {
    const s = sessaoDe(ctx, !c.auto); if (!s) return semSessao;
    const itens = a.doEmail.all(s.email).map((i) => ({
      id: i.id, computador: i.computador, nome: i.nome, quando: i.quando, repetir: i.repetir, pastas: JSON.parse(i.pastas),
      nota: i.nota, proxima: i.proxima, estado: i.estado, tentativas: i.tentativas, ultimo: i.ultimo,
      historico: a.histDe.all(i.id).map((h) => ({ quando: h.quando, resultado: h.resultado, detalhe: h.detalhe })),
    }));
    return [200, { ok: true, itens }];
  };
  acoes['painel/agenda-criar'] = ({ computador, quando, repetir, pastas, nota }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    const m = computadorDaLoja(s.email, String(computador || '').replace(/\s/g, ''));
    if (!m) return [400, { ok: false, motivo: 'Escolha um computador que está nas suas vagas.' }];
    const t = Number(quando);
    if (!Number.isFinite(t) || t < ctx.agora - 5 * 60000 || t > ctx.agora + 400 * DIA) return [400, { ok: false, motivo: 'Data e hora inválidas.' }];
    const rep = ['nao', 'semanal', 'mensal'].includes(repetir) ? repetir : 'nao';
    const ps = (Array.isArray(pastas) ? pastas : []).map((p) => limpa(p, 120)).filter(Boolean).slice(0, MAX_PASTAS);
    if (!ps.length) return [400, { ok: false, motivo: 'Escolha pelo menos uma pasta.' }];
    const r = a.criar.run(s.email, m.id, m.nome || '', t, rep, JSON.stringify(ps), limpa(nota, 300), t, ctx.agora);
    q.log.run(ctx.agora, ctx.ip, 'agenda-criada', `${s.email} ${m.id}`);
    return [200, { ok: true, id: Number(r.lastInsertRowid) }];
  };
  acoes['painel/agenda-apagar'] = ({ id }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    const r = a.remover.run(Number(id), s.email);
    return [200, { ok: true, removido: r.changes > 0 }];
  };

  // ---------- programa do computador do cliente
  // marcar=false: o programa só confirma (backup/exibindo) depois que o aviso estiver mesmo na tela.
  acoes['backup/pendente'] = ({ id, marcar }, ctx) => {
    if (!R.idValido(id)) return [400, { ok: false }];
    const it = a.pendente.get(String(id), ctx.agora);
    if (!it) return [200, { ok: true, pendente: false }];
    if (it.exibido_em && ctx.agora - it.exibido_em < SEM_RESPOSTA_MS) return [200, { ok: true, pendente: false }]; // já está na tela
    if (marcar !== false) a.exibir.run(ctx.agora, it.id);
    const lic = q.licencaDaMaquina.get(it.computador);
    return [200, { ok: true, pendente: true, agenda: it.id, pastas: JSON.parse(it.pastas), nota: it.nota || '', loja: lic ? lic.email : '', tentativa: (it.tentativas || 0) + 1 }];
  };
  // Só consulta (não marca como exibido): usado pelo ícone da bandeja para abrir a janela do programa.
  acoes['backup/consultar'] = ({ id }, ctx) => {
    if (!R.idValido(id)) return [400, { ok: false }];
    const it = a.pendente.get(String(id), ctx.agora);
    const naTela = it && it.exibido_em && ctx.agora - it.exibido_em < SEM_RESPOSTA_MS;
    return [200, { ok: true, pendente: !!it && !naTela }];
  };
  acoes['backup/exibindo'] = ({ id, agenda, detalhe }, ctx) => {
    if (!R.idValido(id)) return [400, { ok: false }];
    const it = a.um.get(Number(agenda));
    if (!it || it.computador !== String(id) || !['agendado', 'adiado'].includes(it.estado)) return [404, { ok: false }];
    if (it.exibido_em && ctx.agora - it.exibido_em < SEM_RESPOSTA_MS) return [409, { ok: false }]; // outra janela já mostrou
    a.exibir.run(ctx.agora, it.id);
    a.hist.run(it.id, ctx.agora, 'aviso na tela', limpa(detalhe, 200));
    return [200, { ok: true }];
  };
  acoes['backup/resultado'] = ({ id, agenda, resultado, detalhe }, ctx) => {
    if (!R.idValido(id)) return [400, { ok: false }];
    const it = a.um.get(Number(agenda));
    if (!it || it.computador !== String(id)) return [404, { ok: false }];
    if (resultado === 'info') { a.hist.run(it.id, ctx.agora, 'info', limpa(detalhe, 200)); return [200, { ok: true }]; }
    if (!['autorizado', 'recusado', 'feito', 'falhou'].includes(resultado)) return [400, { ok: false }];
    if (resultado !== 'feito' && resultado !== 'falhou' && !['agendado', 'adiado'].includes(it.estado)) return [200, { ok: true }];
    registrar(it, resultado, detalhe, ctx.agora);
    return [200, { ok: true }];
  };
};
