// Painel do cliente (dono da licença): entrada com e-mail + chave + app autenticador (2 fatores),
// sessão que expira com 10 minutos sem uso, vagas do plano, computadores online/offline.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const T = require('./totp');
const { qrSvgCaminho } = require('./qr');

const OCIOSO_MS = 10 * 60 * 1000;          // sai sozinho após 10 min sem uso
const SESSAO_MAX_MS = 8 * 60 * 60 * 1000;  // e no máximo 8 h
const DESAFIO_MS = 5 * 60 * 1000;          // tempo para digitar o código do app
const BLOQUEIO_ERROS = 5;
const BLOQUEIO_MS = 15 * 60 * 1000;
const ONLINE_SEG = 60;
const COOKIE = 'rs_painel';
const API_DB = process.env.API_DB || '/api/rustdeskapi.db'; // banco do painel principal (só leitura)

module.exports = function criarPainel({ db, q, R, acoes, chavePublica }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contas (licenca_hash TEXT PRIMARY KEY, email TEXT, totp TEXT, ultimo_passo INTEGER DEFAULT -1,
      criada_em INTEGER);
    CREATE TABLE IF NOT EXISTS sessoes_painel (token_hash TEXT PRIMARY KEY, licenca_hash TEXT, criada_em INTEGER, ultimo_uso INTEGER);
  `);
  const p = {
    conta: db.prepare('SELECT * FROM contas WHERE licenca_hash=?'),
    criarConta: db.prepare('INSERT INTO contas (licenca_hash,email,totp,ultimo_passo,criada_em) VALUES (?,?,?,?,?)'),
    passo: db.prepare('UPDATE contas SET ultimo_passo=? WHERE licenca_hash=?'),
    novaSessao: db.prepare('INSERT INTO sessoes_painel (token_hash,licenca_hash,criada_em,ultimo_uso) VALUES (?,?,?,?)'),
    sessao: db.prepare('SELECT * FROM sessoes_painel WHERE token_hash=?'),
    usar: db.prepare('UPDATE sessoes_painel SET ultimo_uso=? WHERE token_hash=?'),
    apagar: db.prepare('DELETE FROM sessoes_painel WHERE token_hash=?'),
    limpar: db.prepare('DELETE FROM sessoes_painel WHERE ultimo_uso<? OR criada_em<?'),
  };

  const desafios = new Map(); // token -> { hash, email, segredo?, expira }
  const erros = new Map();    // chave de bloqueio -> { n, ate }
  const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

  function bloqueado(chaves, agora) {
    for (const k of chaves) { const e = erros.get(k); if (e && e.ate > agora) return e.ate; }
    return 0;
  }
  function errou(chaves, agora) {
    for (const k of chaves) {
      const e = erros.get(k) || { n: 0, ate: 0 };
      e.n += 1; if (e.n >= BLOQUEIO_ERROS) { e.ate = agora + BLOQUEIO_MS; e.n = 0; }
      erros.set(k, e);
    }
  }
  setInterval(() => {
    const agora = Date.now();
    for (const [k, d] of desafios) if (d.expira < agora) desafios.delete(k);
    for (const [k, e] of erros) if (e.ate < agora && e.n === 0) erros.delete(k);
    p.limpar.run(agora - OCIOSO_MS, agora - SESSAO_MAX_MS);
  }, 60 * 1000).unref();

  const msgBloq = (ate) => `Muitas tentativas erradas. Tente de novo às ${new Date(ate).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}.`;

  function lerCookie(req) {
    const c = String(req.headers.cookie || '');
    const m = c.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]{20,})'));
    return m ? m[1] : null;
  }
  const cookie = (valor, idadeSeg) =>
    `${COOKIE}=${valor}; Path=/licenca/; HttpOnly; Secure; SameSite=Strict; Max-Age=${idadeSeg}`;

  // Sessão válida? renova o tempo de uso
  function sessaoDe(ctx, renovar = true) {
    const tok = lerCookie(ctx.req);
    if (!tok) return null;
    const th = sha(tok);
    const s = p.sessao.get(th);
    if (!s) return null;
    if (ctx.agora - s.ultimo_uso > OCIOSO_MS || ctx.agora - s.criada_em > SESSAO_MAX_MS) { p.apagar.run(th); return null; }
    if (renovar) p.usar.run(ctx.agora, th);
    const lic = q.licenca.get(s.licenca_hash);
    return lic ? { th, lic } : null;
  }
  const semSessao = [401, { ok: false, sair: true, motivo: 'Sua sessão terminou. Entre de novo.' }];

  // ---------- entrada: e-mail + chave
  acoes['painel/entrar'] = ({ email, chave }, ctx) => {
    const em = String(email || '').trim().toLowerCase();
    const bl = bloqueado(['ip:' + ctx.ip, 'em:' + em], ctx.agora);
    if (bl) return [429, { ok: false, motivo: msgBloq(bl) }];
    const lic = R.lerChave(chave, chavePublica, ctx.agora);
    if (!lic.ok && !lic.expirada) { errou(['ip:' + ctx.ip, 'em:' + em], ctx.agora); return [400, { ok: false, motivo: 'E-mail ou chave não conferem.' }]; }
    if (lic.email !== em) { errou(['ip:' + ctx.ip, 'em:' + em], ctx.agora); return [400, { ok: false, motivo: 'E-mail ou chave não conferem.' }]; }
    q.salvarLicenca.run(lic.hash, lic.codigo, lic.email, lic.maquinas, lic.validade, ctx.agora);
    const conta = p.conta.get(lic.hash);
    const token = crypto.randomBytes(24).toString('base64url');
    if (conta) {
      desafios.set(token, { hash: lic.hash, email: em, expira: ctx.agora + DESAFIO_MS });
      return [200, { ok: true, etapa: 'codigo', desafio: token }];
    }
    // primeira vez: cria o segredo do app autenticador e mostra o QR Code
    const segredo = T.novoSegredo();
    desafios.set(token, { hash: lic.hash, email: em, segredo, expira: ctx.agora + DESAFIO_MS });
    const uri = T.uriOtp(segredo, em, 'Remote Speed');
    const qr = qrSvgCaminho(uri);
    return [200, { ok: true, etapa: 'configurar', desafio: token, segredo, qr }];
  };

  // ---------- código do app autenticador
  acoes['painel/codigo'] = ({ desafio, codigo }, ctx) => {
    const d = desafios.get(String(desafio || ''));
    if (!d || d.expira < ctx.agora) return [400, { ok: false, reiniciar: true, motivo: 'O tempo para digitar o código acabou. Entre de novo.' }];
    const bl = bloqueado(['ip:' + ctx.ip, 'em:' + d.email], ctx.agora);
    if (bl) return [429, { ok: false, motivo: msgBloq(bl) }];
    let conta = p.conta.get(d.hash);
    const segredo = d.segredo || (conta && conta.totp);
    if (!segredo) return [400, { ok: false, reiniciar: true, motivo: 'Entre de novo.' }];
    const passo = T.verificar(segredo, codigo, conta ? conta.ultimo_passo : -1, ctx.agora);
    if (passo === null) { errou(['ip:' + ctx.ip, 'em:' + d.email], ctx.agora); return [400, { ok: false, motivo: 'Código errado. Confira o código no app e tente de novo.' }]; }
    if (!conta) { p.criarConta.run(d.hash, d.email, segredo, passo, ctx.agora); }
    else p.passo.run(passo, d.hash);
    desafios.delete(String(desafio));
    erros.delete('em:' + d.email);
    const tok = crypto.randomBytes(32).toString('base64url');
    p.novaSessao.run(sha(tok), d.hash, ctx.agora, ctx.agora);
    q.log.run(ctx.agora, ctx.ip, 'painel-entrou', d.email);
    return [200, { ok: true }, { 'Set-Cookie': cookie(tok, SESSAO_MAX_MS / 1000) }];
  };

  acoes['painel/sair'] = (_c, ctx) => {
    const tok = lerCookie(ctx.req);
    if (tok) p.apagar.run(sha(tok));
    return [200, { ok: true }, { 'Set-Cookie': cookie('x'.repeat(20), 0) }];
  };

  // ---------- dados do painel
  function online(ids) {
    const r = {};
    if (!ids.length || !fs.existsSync(API_DB)) return r;
    let apiDb;
    try {
      apiDb = new DatabaseSync(API_DB, { readOnly: true });
      const st = apiDb.prepare(`SELECT id, last_online_time FROM peers WHERE id IN (${ids.map(() => '?').join(',')})`);
      const agoraSeg = Math.floor(Date.now() / 1000);
      for (const l of st.all(...ids)) r[l.id] = { online: agoraSeg - Number(l.last_online_time || 0) < ONLINE_SEG, visto: Number(l.last_online_time || 0) * 1000 };
    } catch (e) {
      console.error('status online indisponível:', e.message);
    } finally { try { apiDb && apiDb.close(); } catch (e) { /* */ } }
    return r;
  }

  // atualização automática (a cada 30 s) não conta como uso: o painel fecha após 10 min parado
  acoes['painel/dados'] = (c, ctx) => {
    const s = sessaoDe(ctx, !c.auto); if (!s) return semSessao;
    const maquinas = q.maquinasDa.all(s.lic.hash);
    const st = online(maquinas.map((m) => m.id));
    return [200, {
      ok: true,
      licenca: { email: s.lic.email, codigo: s.lic.codigo, maquinas: s.lic.maquinas, validade: s.lic.validade, vencida: s.lic.validade < R.hojeBrasil(ctx.agora) },
      usadas: maquinas.length,
      computadores: maquinas.map((m) => ({ ...m, podeLiberar: ctx.agora >= m.libera_em, ...(st[m.id] || { online: false, visto: 0 }) })),
      ociosoMin: OCIOSO_MS / 60000,
    }];
  };

  // Para atribuir/liberar, o painel usa as mesmas regras do serviço (vagas e 30 dias),
  // validando a sessão e trabalhando com a licença dela (sem precisar da chave no navegador).
  acoes['painel/atribuir'] = ({ id, nome }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    const idLimpo = String(id || '').replace(/\s/g, '');
    if (!R.idValido(idLimpo)) return [400, { ok: false, motivo: 'ID do computador inválido. Copie o ID que aparece no Remote Speed do computador.' }];
    if (s.lic.validade < R.hojeBrasil(ctx.agora)) return [400, { ok: false, motivo: 'Licença vencida. Renove para atribuir vagas.' }];
    return acoes._atribuirPorHash(s.lic, idLimpo, nome, ctx);
  };
  acoes['painel/liberar'] = ({ id }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    return acoes._liberarPorHash(s.lic, String(id || ''), ctx);
  };


  // ---------- relatórios: acessos que envolveram computadores desta licença
  const qRel = db.prepare(`SELECT s.inicio, s.fim, s.fim_max, s.ilimitado, s.encerrada, s.tecnico, s.acessado,
      mt.nome AS nome_tecnico, ma.nome AS nome_acessado
    FROM sessoes s
    LEFT JOIN maquinas mt ON mt.id = s.tecnico AND mt.licenca_hash = ?
    LEFT JOIN maquinas ma ON ma.id = s.acessado AND ma.licenca_hash = ?
    WHERE s.inicio >= ? AND (mt.id IS NOT NULL OR ma.id IS NOT NULL)
    ORDER BY s.inicio DESC LIMIT 1000`);
  acoes['painel/relatorio'] = ({ dias, auto }, ctx) => {
    const s = sessaoDe(ctx, !auto); if (!s) return semSessao;
    const d = [7, 30, 90, 180].includes(Number(dias)) ? Number(dias) : 30;
    const linhas = qRel.all(s.lic.hash, s.lic.hash, ctx.agora - d * 86400000).map((l) => {
      const fim = l.fim || (l.ilimitado ? null : Math.min(l.fim_max, ctx.agora));
      return {
        inicio: l.inicio, fim, minutos: fim ? Math.max(0, Math.round((fim - l.inicio) / 60000)) : null,
        tecnico: l.tecnico, nomeTecnico: l.nome_tecnico || '', acessado: l.acessado, nomeAcessado: l.nome_acessado || '',
        tipo: l.ilimitado ? 'Sem limite' : 'Grátis (10 min)', emAndamento: !l.encerrada && (l.ilimitado || l.fim_max > ctx.agora),
      };
    });
    const total = linhas.reduce((t, l) => t + (l.minutos || 0), 0);
    return [200, { ok: true, dias: d, linhas, resumo: { acessos: linhas.length, minutos: total } }];
  };

  // ---------- arquivos da página
  const DIR = path.join(__dirname, 'painel');
  const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon' };
  const ARQS = { 'painel': 'index.html', 'painel/': 'index.html', 'painel/app.js': 'app.js', 'painel/estilo.css': 'estilo.css', 'painel/logo.png': 'logo.png', 'painel/icone.ico': 'icone.ico' };
  return function servirArquivo(rota, res) {
    const nome = ARQS[rota];
    if (!nome) return false;
    let corpo;
    try { corpo = fs.readFileSync(path.join(DIR, nome)); } catch (e) { return false; }
    res.writeHead(200, {
      'Content-Type': TIPOS[path.extname(nome)] || 'application/octet-stream',
      'Cache-Control': nome === 'index.html' ? 'no-store' : 'public, max-age=300',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(corpo);
    return true;
  };
};
