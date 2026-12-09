// Serviço de licenças do Remote Speed.
// Roda atrás do Caddy em https://remoto.rninfocell.com.br/licenca/ (escuta só em 127.0.0.1).
// Sem dependências externas: Node 22+ (http, crypto, node:sqlite).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const R = require('./regras');

const PORTA = Number(process.env.PORTA || 21120);
const DADOS = process.env.DADOS || path.join(__dirname, 'dados');
const URL_COMPRA = process.env.URL_COMPRA || 'https://rn.rninfocell.com.br/';
const DEDUP_MS = 2 * R.MIN; // os dois lados pedem a mesma sessão quase ao mesmo tempo
const PRAZO_LIBERAR_MS = 30 * 24 * 60 * R.MIN; // vaga só pode ser liberada 30 dias após atribuída

fs.mkdirSync(DADOS, { recursive: true });
const chavePublica = crypto.createPublicKey(fs.readFileSync(path.join(__dirname, 'chave-publica.pem')));
const db = new DatabaseSync(path.join(DADOS, 'licencas.db'));
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS licencas (hash TEXT PRIMARY KEY, codigo TEXT, email TEXT, maquinas INTEGER,
    validade TEXT, criada_em INTEGER);
  CREATE TABLE IF NOT EXISTS maquinas (id TEXT PRIMARY KEY, licenca_hash TEXT NOT NULL, nome TEXT,
    papel TEXT NOT NULL, ativada_em INTEGER);
  CREATE TABLE IF NOT EXISTS gratis_tecnico (id TEXT PRIMARY KEY, ciclo_inicio INTEGER, sessoes INTEGER, liberado_em INTEGER);
  CREATE TABLE IF NOT EXISTS gratis_acessado (id TEXT PRIMARY KEY, liberado_em INTEGER);
  CREATE TABLE IF NOT EXISTS sessoes (sid TEXT PRIMARY KEY, tecnico TEXT, acessado TEXT, inicio INTEGER,
    fim_max INTEGER, ilimitado INTEGER, encerrada INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS sessoes_par ON sessoes (tecnico, acessado, inicio);
  CREATE INDEX IF NOT EXISTS sessoes_inicio ON sessoes (inicio);
  CREATE TABLE IF NOT EXISTS registro (quando INTEGER, ip TEXT, acao TEXT, detalhe TEXT);
`);

// coluna nova (bancos já instalados são atualizados sem perder nada)
try { db.exec('ALTER TABLE sessoes ADD COLUMN fim INTEGER'); } catch (e) { /* já existe */ }

const q = {
  licenca: db.prepare('SELECT * FROM licencas WHERE hash=?'),
  salvarLicenca: db.prepare(`INSERT INTO licencas (hash,codigo,email,maquinas,validade,criada_em) VALUES (?,?,?,?,?,?)
    ON CONFLICT(hash) DO NOTHING`),
  maquina: db.prepare('SELECT * FROM maquinas WHERE id=?'),
  maquinasDa: db.prepare('SELECT id,nome,papel,ativada_em, ativada_em + 2592000000 AS libera_em FROM maquinas WHERE licenca_hash=? ORDER BY ativada_em'),
  contar: db.prepare('SELECT COUNT(*) n FROM maquinas WHERE licenca_hash=?'),
  inserirMaquina: db.prepare('INSERT INTO maquinas (id,licenca_hash,nome,papel,ativada_em) VALUES (?,?,?,?,?)'),
  removerMaquina: db.prepare('DELETE FROM maquinas WHERE id=? AND licenca_hash=?'),
  licencaDaMaquina: db.prepare(`SELECT l.* FROM maquinas m JOIN licencas l ON l.hash=m.licenca_hash WHERE m.id=?`),
  tec: db.prepare('SELECT * FROM gratis_tecnico WHERE id=?'),
  salvarTec: db.prepare(`INSERT INTO gratis_tecnico (id,ciclo_inicio,sessoes,liberado_em) VALUES (?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET ciclo_inicio=excluded.ciclo_inicio, sessoes=excluded.sessoes, liberado_em=excluded.liberado_em`),
  ace: db.prepare('SELECT * FROM gratis_acessado WHERE id=?'),
  salvarAce: db.prepare(`INSERT INTO gratis_acessado (id,liberado_em) VALUES (?,?)
    ON CONFLICT(id) DO UPDATE SET liberado_em=excluded.liberado_em`),
  sessaoRecente: db.prepare(`SELECT * FROM sessoes WHERE tecnico=? AND acessado=? AND encerrada=0 AND inicio>? ORDER BY inicio DESC LIMIT 1`),
  sessao: db.prepare('SELECT * FROM sessoes WHERE sid=?'),
  novaSessao: db.prepare('INSERT INTO sessoes (sid,tecnico,acessado,inicio,fim_max,ilimitado) VALUES (?,?,?,?,?,?)'),
  fecharSessao: db.prepare('UPDATE sessoes SET encerrada=1, fim=? WHERE sid=?'),
  log: db.prepare('INSERT INTO registro (quando,ip,acao,detalhe) VALUES (?,?,?,?)'),
  limpar: db.prepare('DELETE FROM sessoes WHERE inicio<?'),
};

const transacao = (fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

function licencaValida(id, agora) {
  const l = q.licencaDaMaquina.get(id);
  return l && l.validade >= R.hojeBrasil(agora) ? l : null;
}

const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

// ------------------------------------------------------------ ações
const acoes = {
  // Ativa este computador na licença (papel "propria") ou o dono cede uma vaga a um computador de cliente ("cedida").
  ativar({ chave, id, nome, ceder }, ctx) {
    if (!R.idValido(id)) return [400, { ok: false, motivo: 'ID do computador inválido.' }];
    const lic = R.lerChave(chave, chavePublica, ctx.agora);
    if (!lic.ok) return [400, { ok: false, motivo: lic.motivo }];
    q.salvarLicenca.run(lic.hash, lic.codigo, lic.email, lic.maquinas, lic.validade, ctx.agora);
    if (acoes._guardarChave) acoes._guardarChave(lic, chave);
    return acoes._atribuirPorHash(lic, id, nome, ctx, !!ceder);
  },

  // Atribui uma vaga da licença a um computador (usado pelo programa e pelo painel).
  _atribuirPorHash(lic, id, nome, ctx, ceder = true) {
    return transacao(() => {
      const atual = q.maquina.get(id);
      if (atual && atual.licenca_hash === lic.hash) return [200, { ok: true, jaAtivado: true, ...resumo(lic) }];
      if (atual) return [409, { ok: false, motivo: 'Este computador já está em outra licença. Desative-o lá primeiro.' }];
      const usadas = q.contar.get(lic.hash).n;
      if (usadas >= lic.maquinas) {
        return [409, { ok: false, motivo: `Todas as ${lic.maquinas} vagas desta licença estão em uso. Libere uma no painel.` }];
      }
      q.inserirMaquina.run(id, lic.hash, String(nome || '').slice(0, 60), ceder ? 'cedida' : 'propria', ctx.agora);
      q.log.run(ctx.agora, ctx.ip, ceder ? 'ceder' : 'ativar', `${lic.codigo} ${id}`);
      return [200, { ok: true, ...resumo(lic), usadas: usadas + 1 }];
    });
  },

  desativar({ chave, id }, ctx) {
    const lic = R.lerChave(chave, chavePublica, ctx.agora);
    if (!lic.ok && !lic.expirada) return [400, { ok: false, motivo: lic.motivo }];
    return acoes._liberarPorHash(lic, String(id || ''), ctx, !!lic.expirada);
  },

  _liberarPorHash(lic, id, ctx, vencida) {
    if (vencida === undefined) vencida = lic.validade < R.hojeBrasil(ctx.agora);
    const m = q.maquina.get(id);
    if (!m || m.licenca_hash !== lic.hash) return [200, { ok: true, removido: false }];
    // Regra: uma vaga só pode ser liberada 30 dias depois de atribuída (evita revezar a licença).
    const liberaEm = m.ativada_em + PRAZO_LIBERAR_MS;
    if (!vencida && ctx.agora < liberaEm) {
      const d = new Date(liberaEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      return [409, { ok: false, motivo: `Esta vaga só pode ser liberada a partir de ${d} (30 dias depois de atribuída).`, liberaEm }];
    }
    const r = q.removerMaquina.run(m.id, lic.hash);
    q.log.run(ctx.agora, ctx.ip, 'desativar', `${lic.codigo} ${id}`);
    return [200, { ok: true, removido: r.changes > 0 }];
  },

  // Para o dono ver a própria licença (base do painel): exige a chave.
  licenca({ chave }, ctx) {
    const lic = R.lerChave(chave, chavePublica, ctx.agora);
    if (!lic.ok && !lic.expirada) return [400, { ok: false, motivo: lic.motivo }];
    return [200, { ok: true, ...resumo(lic), vencida: !!lic.expirada, computadores: q.maquinasDa.all(lic.hash) }];
  },

  // Situação de um computador (o programa mostra na tela de licença).
  status({ id }, ctx) {
    if (!R.idValido(id)) return [400, { ok: false, motivo: 'ID do computador inválido.' }];
    const l = licencaValida(id, ctx.agora);
    if (l) return [200, { ok: true, licenciado: true, validade: l.validade, codigo: l.codigo }];
    const t = q.tec.get(id);
    return [200, { ok: true, licenciado: false, liberadoEm: t && t.liberado_em > ctx.agora ? t.liberado_em : null, comprar: URL_COMPRA }];
  },

  // Os DOIS lados chamam ao conectar. Os dois recebem a mesma sessão.
  'sessao/iniciar'({ tecnico, acessado }, ctx) {
    if (!R.idValido(tecnico) || !R.idValido(acessado)) return [400, { ok: false, motivo: 'ID inválido.' }];
    return transacao(() => {
      const existente = q.sessaoRecente.get(tecnico, acessado, ctx.agora - DEDUP_MS);
      if (existente) return [200, respostaSessao(existente, ctx.agora)];

      const tl = !!licencaValida(tecnico, ctx.agora);
      const al = !!licencaValida(acessado, ctx.agora);
      const d = R.decidirSessao({
        tecnico: { licenciado: tl, estado: tl ? null : q.tec.get(tecnico) },
        acessado: { licenciado: al, estado: al ? null : q.ace.get(acessado) },
      }, ctx.agora);

      if (!d.permitido) {
        const quem = d.quem === 'tecnico' ? 'Este acesso grátis' : 'O computador acessado (sem licença)';
        return [200, {
          ok: true, permitido: false, esperaAte: d.esperaAte, comprar: URL_COMPRA,
          mensagem: `${quem} só pode ser usado de novo às ${hora(d.esperaAte)}. Com uma licença o acesso é sem limite.`,
        }];
      }
      const sid = crypto.randomBytes(12).toString('base64url');
      if (d.novoTecnico) q.salvarTec.run(tecnico, d.novoTecnico.ciclo_inicio, d.novoTecnico.sessoes, d.novoTecnico.liberado_em);
      if (d.novoAcessado) q.salvarAce.run(acessado, d.novoAcessado.liberado_em);
      q.novaSessao.run(sid, tecnico, acessado, ctx.agora, d.ilimitado ? 0 : d.fimMax, d.ilimitado ? 1 : 0);
      q.log.run(ctx.agora, ctx.ip, 'sessao', `${tecnico}>${acessado} ${d.ilimitado ? 'ilimitada' : 'gratis'}`);
      return [200, respostaSessao(q.sessao.get(sid), ctx.agora)];
    });
  },

  'sessao/encerrar'({ sid }, ctx) {
    return transacao(() => {
      const s = q.sessao.get(String(sid || ''));
      if (!s || s.encerrada) return [200, { ok: true }];
      q.fecharSessao.run(ctx.agora, s.sid);
      if (!s.ilimitado && ctx.agora < s.fim_max) {
        const { t, a } = R.encerrarCedo(q.tec.get(s.tecnico), q.ace.get(s.acessado), ctx.agora);
        if (t) q.salvarTec.run(s.tecnico, t.ciclo_inicio, t.sessoes, t.liberado_em);
        if (a) q.salvarAce.run(s.acessado, a.liberado_em);
      }
      return [200, { ok: true }];
    });
  },
};

function resumo(lic) {
  return { email: lic.email, maquinas: lic.maquinas, validade: lic.validade, codigo: lic.codigo };
}

function respostaSessao(s, agora) {
  if (s.ilimitado) return { ok: true, permitido: true, ilimitado: true, sid: s.sid };
  const seg = Math.max(0, Math.round((s.fim_max - agora) / 1000));
  return {
    ok: true, permitido: seg > 0, ilimitado: false, sid: s.sid, segundos: seg, fimMax: s.fim_max, comprar: URL_COMPRA,
    mensagem: `Acesso grátis: esta sessão termina às ${hora(s.fim_max)}. Com uma licença o acesso é sem limite.`,
  };
}

// ------------------------------------------------------------ painel do cliente
const servirArquivo = require('./painel-api')({ db, q, R, acoes, chavePublica, DADOS });

// ------------------------------------------------------------ HTTP
const janelas = new Map(); // limite simples por IP
function excedeu(ip, agora) {
  const j = janelas.get(ip) || { inicio: agora, n: 0 };
  if (agora - j.inicio > R.MIN) { j.inicio = agora; j.n = 0; }
  j.n += 1; janelas.set(ip, j);
  return j.n > 60;
}
setInterval(() => {
  const agora = Date.now();
  for (const [ip, j] of janelas) if (agora - j.inicio > R.MIN) janelas.delete(ip);
  q.limpar.run(agora - 180 * 24 * 60 * R.MIN); // relatórios guardam 6 meses
}, 5 * R.MIN).unref();

function responder(res, status, corpo, extra) {
  const txt = JSON.stringify(corpo);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(txt), ...(extra || {}) });
  res.end(txt);
}

const servidor = http.createServer((req, res) => {
  const agora = Date.now();
  // O Caddy (127.0.0.1) informa o IP real; ninguém de fora fala direto com este serviço.
  const ip = req.socket.remoteAddress === '127.0.0.1' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || '127.0.0.1' : req.socket.remoteAddress;
  const rota = (req.url || '').split('?')[0].replace(/^\/+|\/+$/g, '').replace(/^licenca\//, '');

  if (req.method === 'GET' && (rota === '' || rota === 'saude')) return responder(res, 200, { ok: true, servico: 'licencas-remote-speed' });
  if (req.method === 'GET' && servirArquivo(rota, res)) return;
  if (req.method !== 'POST' || rota.startsWith('_') || !Object.prototype.hasOwnProperty.call(acoes, rota)) return responder(res, 404, { ok: false, motivo: 'Não encontrado.' });
  // painel: só aceita pedidos feitos pela própria página (proteção contra CSRF)
  if (rota.startsWith('painel/') && req.headers['x-rs-painel'] !== '1') return responder(res, 403, { ok: false, motivo: 'Proibido.' });
  if (excedeu(ip, agora)) return responder(res, 429, { ok: false, motivo: 'Muitas tentativas. Aguarde um minuto.' });

  let tam = 0; const pedacos = [];
  req.on('data', (c) => { tam += c.length; if (tam > 8192) { responder(res, 413, { ok: false, motivo: 'Pedido grande demais.' }); req.destroy(); } else pedacos.push(c); });
  req.on('end', () => {
    if (res.writableEnded) return;
    let corpo;
    try { corpo = JSON.parse(Buffer.concat(pedacos).toString('utf8') || '{}'); } catch (e) { return responder(res, 400, { ok: false, motivo: 'JSON inválido.' }); }
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return responder(res, 400, { ok: false, motivo: 'JSON inválido.' });
    try {
      const [st, r, cab] = acoes[rota](corpo, { agora, ip, req });
      responder(res, st, r, cab);
    } catch (e) {
      console.error(new Date().toISOString(), rota, e);
      responder(res, 500, { ok: false, motivo: 'Erro interno.' });
    }
  });
});

if (require.main === module) {
  servidor.listen(PORTA, process.env.ESCUTA || '127.0.0.1', () => console.log(`Licenças Remote Speed na porta ${PORTA}`));
}
module.exports = { servidor, acoes, db };
