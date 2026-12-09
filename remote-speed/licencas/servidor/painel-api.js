// Painel do cliente e painel central (administrador) do Remote Speed.
// - Conta por E-MAIL (um cliente pode ter várias licenças).
// - 1ª entrada: e-mail + chave da compra; depois: e-mail + código do app autenticador (2 fatores).
// - Recuperação AUTOMÁTICA por e-mail: link de uso único (30 min) que refaz o app autenticador
//   e reenvia as chaves do cliente. Ninguém precisa do administrador.
// - Sessão fecha após 10 minutos sem uso.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const T = require('./totp');
const { qrSvgCaminho } = require('./qr');
const { enviarEmail } = require('./smtp');

const OCIOSO_MS = 10 * 60 * 1000;
const SESSAO_MAX_MS = 8 * 60 * 60 * 1000;
const DESAFIO_MS = 5 * 60 * 1000;
const RECUPERA_MS = 30 * 60 * 1000;
const BLOQUEIO_ERROS = 5;
const BLOQUEIO_MS = 15 * 60 * 1000;
const ONLINE_SEG = 60;
const COOKIE = 'rs_painel';
const API_DB = process.env.API_DB || '/api/rustdeskapi.db';
const SITE = process.env.SITE || 'https://remoto.rninfocell.com.br';
const ADMINS = String(process.env.ADMIN_EMAILS || 'activoinfo@gmail.com').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

module.exports = function criarPainel({ db, q, R, acoes, chavePublica, DADOS }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contas_email (email TEXT PRIMARY KEY, totp TEXT, ultimo_passo INTEGER DEFAULT -1,
      criada_em INTEGER, ultimo_acesso INTEGER);
    CREATE TABLE IF NOT EXISTS sessoes_web (token_hash TEXT PRIMARY KEY, email TEXT, criada_em INTEGER, ultimo_uso INTEGER);
    CREATE TABLE IF NOT EXISTS recuperacoes (token_hash TEXT PRIMARY KEY, email TEXT, expira INTEGER, usado INTEGER DEFAULT 0, criada_em INTEGER);
  `);
  try { db.exec('ALTER TABLE licencas ADD COLUMN chave_cifrada TEXT'); } catch (e) { /* já existe */ }
  try { db.exec('ALTER TABLE contas_email ADD COLUMN senha_hash TEXT'); } catch (e) { /* já existe */ }
  // versão anterior guardava o app autenticador por licença: migra para a conta do e-mail
  try {
    db.exec(`INSERT OR IGNORE INTO contas_email (email,totp,ultimo_passo,criada_em)
      SELECT email,totp,ultimo_passo,criada_em FROM contas WHERE totp IS NOT NULL`);
  } catch (e) { /* tabela antiga não existe */ }

  // ---------- chaves guardadas cifradas (para reenviar por e-mail na recuperação)
  const ARQ_SEGREDO = path.join(DADOS, 'segredo-chaves.bin');
  if (!fs.existsSync(ARQ_SEGREDO)) fs.writeFileSync(ARQ_SEGREDO, crypto.randomBytes(32), { mode: 0o600 });
  const SEGREDO = fs.readFileSync(ARQ_SEGREDO);
  const cifrar = (t) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', SEGREDO, iv); const x = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), x]).toString('base64'); };
  const decifrar = (b) => { try { const z = Buffer.from(b, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', SEGREDO, z.subarray(0, 12)); d.setAuthTag(z.subarray(12, 28)); return Buffer.concat([d.update(z.subarray(28)), d.final()]).toString('utf8'); } catch (e) { return null; } };
  const qGuardar = db.prepare('UPDATE licencas SET chave_cifrada=? WHERE hash=? AND chave_cifrada IS NULL');
  acoes._guardarChave = (lic, chave) => { try { qGuardar.run(cifrar(String(chave).trim()), lic.hash); } catch (e) { /* */ } };

  const p = {
    conta: db.prepare('SELECT * FROM contas_email WHERE email=?'),
    criarConta: db.prepare('INSERT INTO contas_email (email,totp,ultimo_passo,criada_em,ultimo_acesso,senha_hash) VALUES (?,?,?,?,?,?)'),
    entrou: db.prepare('UPDATE contas_email SET ultimo_passo=?, ultimo_acesso=? WHERE email=?'),
    apagarConta: db.prepare('DELETE FROM contas_email WHERE email=?'),
    novaSessao: db.prepare('INSERT INTO sessoes_web (token_hash,email,criada_em,ultimo_uso) VALUES (?,?,?,?)'),
    sessao: db.prepare('SELECT * FROM sessoes_web WHERE token_hash=?'),
    usar: db.prepare('UPDATE sessoes_web SET ultimo_uso=? WHERE token_hash=?'),
    apagar: db.prepare('DELETE FROM sessoes_web WHERE token_hash=?'),
    apagarSessoesDe: db.prepare('DELETE FROM sessoes_web WHERE email=?'),
    limpar: db.prepare('DELETE FROM sessoes_web WHERE ultimo_uso<? OR criada_em<?'),
    licencasDe: db.prepare('SELECT * FROM licencas WHERE email=? ORDER BY criada_em'),
    maquinasDoEmail: db.prepare(`SELECT m.id,m.nome,m.papel,m.ativada_em,m.ativada_em + 2592000000 AS libera_em,l.codigo,l.hash
      FROM maquinas m JOIN licencas l ON l.hash=m.licenca_hash WHERE l.email=? ORDER BY m.ativada_em`),
    novaRecup: db.prepare('INSERT INTO recuperacoes (token_hash,email,expira,criada_em) VALUES (?,?,?,?)'),
    recup: db.prepare('SELECT * FROM recuperacoes WHERE token_hash=?'),
    usarRecup: db.prepare('UPDATE recuperacoes SET usado=1 WHERE token_hash=? AND usado=0'),
    contarRecup: db.prepare('SELECT COUNT(*) n FROM recuperacoes WHERE email=? AND criada_em>?'),
    limparRecup: db.prepare('DELETE FROM recuperacoes WHERE expira<?'),
  };

  const desafios = new Map();
  const erros = new Map();
  const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
  const normEmail = (e) => String(e || '').trim().toLowerCase();
  const emailOk = (e) => /^[^\s@|<>"',;]+@[^\s@|<>"',;]+\.[^\s@|<>"',;]+$/.test(e);
  const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  const bloqueado = (ks, agora) => { for (const k of ks) { const e = erros.get(k); if (e && e.ate > agora) return e.ate; } return 0; };
  const errou = (ks, agora) => { for (const k of ks) { const e = erros.get(k) || { n: 0, ate: 0 }; e.n += 1; if (e.n >= BLOQUEIO_ERROS) { e.ate = agora + BLOQUEIO_MS; e.n = 0; } erros.set(k, e); } };
  const msgBloq = (ate) => `Muitas tentativas erradas. Tente de novo às ${hora(ate)}.`;
  setInterval(() => {
    const agora = Date.now();
    for (const [k, d] of desafios) if (d.expira < agora) desafios.delete(k);
    for (const [k, e] of erros) if (e.ate < agora && e.n === 0) erros.delete(k);
    p.limpar.run(agora - OCIOSO_MS, agora - SESSAO_MAX_MS);
    p.limparRecup.run(agora - 24 * 3600 * 1000);
  }, 60 * 1000).unref();

  function lerCookie(req) {
    const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]{20,})'));
    return m ? m[1] : null;
  }
  const cookie = (valor, idadeSeg) => `${COOKIE}=${valor}; Path=/licenca/; HttpOnly; Secure; SameSite=Strict; Max-Age=${idadeSeg}`;

  function sessaoDe(ctx, renovar = true) {
    const tok = lerCookie(ctx.req); if (!tok) return null;
    const th = sha(tok); const s = p.sessao.get(th); if (!s) return null;
    if (ctx.agora - s.ultimo_uso > OCIOSO_MS || ctx.agora - s.criada_em > SESSAO_MAX_MS) { p.apagar.run(th); return null; }
    if (renovar) p.usar.run(ctx.agora, th);
    return { th, email: s.email, admin: ADMINS.includes(s.email) };
  }
  // senha do painel: scrypt com sal aleatório
  const SENHA_MIN = 8;
  const hashSenha = (senha) => { const sal = crypto.randomBytes(16); const h = crypto.scryptSync(String(senha), sal, 32, { N: 16384, r: 8, p: 1 }); return 's1$' + sal.toString('base64') + '$' + h.toString('base64'); };
  const confereSenha = (senha, guardado) => {
    try { const [, sal, h] = String(guardado || '').split('$'); const a = Buffer.from(h, 'base64'); const b = crypto.scryptSync(String(senha || ''), Buffer.from(sal, 'base64'), 32, { N: 16384, r: 8, p: 1 }); return a.length === b.length && crypto.timingSafeEqual(a, b); } catch (e) { return false; }
  };
  const senhaFraca = (s) => { s = String(s || ''); if (s.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`; if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Use letras e números na senha.'; return null; };
  const semSessao = [401, { ok: false, sair: true, motivo: 'Sua sessão terminou. Entre de novo.' }];

  function desafioConfigurar(email, ctx) {
    const segredo = T.novoSegredo();
    const token = crypto.randomBytes(24).toString('base64url');
    desafios.set(token, { email, segredo, expira: ctx.agora + DESAFIO_MS });
    return { ok: true, etapa: 'configurar', desafio: token, segredo, qr: qrSvgCaminho(T.uriOtp(segredo, email, 'Remote Speed')) };
  }

  // ---------- 1) e-mail (+ chave na primeira vez)
  acoes['painel/entrar'] = ({ email, senha, chave }, ctx) => {
    const em = normEmail(email);
    const ks = ['ip:' + ctx.ip, 'em:' + em];
    const bl = bloqueado(ks, ctx.agora); if (bl) return [429, { ok: false, motivo: msgBloq(bl) }];
    if (!emailOk(em)) return [400, { ok: false, motivo: 'Digite um e-mail válido.' }];
    const temChave = String(chave || '').trim().length > 0;
    if (temChave) {
      const lic = R.lerChave(chave, chavePublica, ctx.agora);
      if ((!lic.ok && !lic.expirada) || lic.email !== em) { errou(ks, ctx.agora); return [400, { ok: false, motivo: 'E-mail ou chave não conferem.' }]; }
      q.salvarLicenca.run(lic.hash, lic.codigo, lic.email, lic.maquinas, lic.validade, ctx.agora);
      acoes._guardarChave(lic, chave);
    }
    const conta = p.conta.get(em);
    if (conta && conta.senha_hash && !temChave) {
      // login normal: e-mail + senha, depois o código do app
      if (!confereSenha(senha, conta.senha_hash)) { errou(ks, ctx.agora); return [400, { ok: false, motivo: 'E-mail ou senha não conferem.' }]; }
      const token = crypto.randomBytes(24).toString('base64url');
      desafios.set(token, { email: em, expira: ctx.agora + DESAFIO_MS });
      return [200, { ok: true, etapa: 'codigo', desafio: token }];
    }
    if (!temChave) {
      if (conta) { errou(ks, ctx.agora); return [400, { ok: false, motivo: 'E-mail ou senha não conferem.' }]; }
      return [200, { ok: true, etapa: 'chave', motivo: 'Primeira entrada: cole a chave de ativação que você recebeu por e-mail.' }];
    }
    // primeira entrada (ou refazer o acesso com a chave): cria senha + app autenticador
    return [200, desafioConfigurar(em, ctx)];
  };

  // ---------- 2) código do app
  acoes['painel/codigo'] = ({ desafio, codigo, senha }, ctx) => {
    const d = desafios.get(String(desafio || ''));
    if (!d || d.expira < ctx.agora) return [400, { ok: false, reiniciar: true, motivo: 'O tempo para digitar o código acabou. Entre de novo.' }];
    const ks = ['ip:' + ctx.ip, 'em:' + d.email];
    const bl = bloqueado(ks, ctx.agora); if (bl) return [429, { ok: false, motivo: msgBloq(bl) }];
    if (d.segredo) { const fr = senhaFraca(senha); if (fr) return [400, { ok: false, motivo: fr }]; }
    const conta = p.conta.get(d.email);
    const segredo = d.segredo || (conta && conta.totp);
    if (!segredo) return [400, { ok: false, reiniciar: true, motivo: 'Entre de novo.' }];
    const passo = T.verificar(segredo, codigo, conta && !d.segredo ? conta.ultimo_passo : -1, ctx.agora);
    if (passo === null) { errou(ks, ctx.agora); return [400, { ok: false, motivo: 'Código errado. Confira o código no app e tente de novo.' }]; }
    if (d.segredo) { p.apagarConta.run(d.email); p.apagarSessoesDe.run(d.email); p.criarConta.run(d.email, segredo, passo, ctx.agora, ctx.agora, hashSenha(senha)); }
    else p.entrou.run(passo, ctx.agora, d.email);
    desafios.delete(String(desafio)); erros.delete('em:' + d.email);
    const tok = crypto.randomBytes(32).toString('base64url');
    p.novaSessao.run(sha(tok), d.email, ctx.agora, ctx.agora);
    q.log.run(ctx.agora, ctx.ip, 'painel-entrou', d.email);
    return [200, { ok: true }, { 'Set-Cookie': cookie(tok, SESSAO_MAX_MS / 1000) }];
  };

  acoes['painel/sair'] = (_c, ctx) => {
    const tok = lerCookie(ctx.req); if (tok) p.apagar.run(sha(tok));
    return [200, { ok: true }, { 'Set-Cookie': cookie('x'.repeat(20), 0) }];
  };

  // ---------- recuperação automática por e-mail
  function configSmtp() {
    try { return JSON.parse(fs.readFileSync(path.join(DADOS, 'smtp.json'), 'utf8')); } catch (e) { return null; }
  }
  acoes._enviarEmail = async (para, assunto, texto) => {
    const c = configSmtp(); if (!c) throw new Error('E-mail do servidor não configurado.');
    return enviarEmail(c, { de: c.de || c.usuario, nomeDe: c.nomeDe || 'Remote Speed', para, assunto, texto });
  };
  const respostaNeutra = [200, { ok: true, motivo: 'Se este e-mail tiver uma licença do Remote Speed, você vai receber em alguns minutos um e-mail com o link para criar uma senha nova (e as suas chaves). Confira também a caixa de spam.' }];
  acoes['painel/recuperar-pedir'] = ({ email }, ctx) => {
    const em = normEmail(email);
    const bl = bloqueado(['recip:' + ctx.ip], ctx.agora); if (bl) return [429, { ok: false, motivo: msgBloq(bl) }];
    if (!emailOk(em)) return [400, { ok: false, motivo: 'Digite um e-mail válido.' }];
    errou(['recip:' + ctx.ip], ctx.agora); // até 5 pedidos por IP a cada 15 min (evita disparo em massa)
    if (!configSmtp()) return [503, { ok: false, motivo: 'A recuperação por e-mail ainda não foi ligada neste servidor. Fale com o suporte.' }];
    const lics = p.licencasDe.all(em);
    if (!lics.length) return respostaNeutra;
    if (p.contarRecup.get(em, ctx.agora - 3600 * 1000).n >= 3) return respostaNeutra; // no máximo 3 por hora
    const tok = crypto.randomBytes(32).toString('base64url');
    p.novaRecup.run(sha(tok), em, ctx.agora + RECUPERA_MS, ctx.agora);
    const chaves = lics.map((l) => { const k = l.chave_cifrada ? decifrar(l.chave_cifrada) : null; return `• Licença ${l.codigo} (${l.maquinas} máquina(s), válida até ${l.validade.split('-').reverse().join('/')})` + (k ? `\n  Chave: ${k}` : ''); }).join('\n\n');
    const texto = [
      'Olá!', '',
      'Recebemos um pedido para recuperar o acesso ao painel do Remote Speed deste e-mail.', '',
      'Para criar uma senha nova e refazer o app autenticador, abra este link em até 30 minutos:',
      `${SITE}/licenca/painel#recuperar=${tok}`, '',
      'Suas licenças:', chaves, '',
      'Se não foi você, ignore esta mensagem: nada muda sem abrir o link.', '',
      'Remote Speed · RN InfoCell',
    ].join('\n');
    acoes._enviarEmail(em, 'Recuperar acesso ao painel do Remote Speed', texto)
      .then(() => q.log.run(Date.now(), ctx.ip, 'recuperacao-enviada', em))
      .catch((e) => { console.error('recuperação: falha ao enviar e-mail:', e.message); q.log.run(Date.now(), ctx.ip, 'recuperacao-falhou', em); });
    return respostaNeutra;
  };
  acoes['painel/recuperar-usar'] = ({ token }, ctx) => {
    const bl = bloqueado(['ip:' + ctx.ip], ctx.agora); if (bl) return [429, { ok: false, motivo: msgBloq(bl) }];
    const th = sha(String(token || ''));
    const r = p.recup.get(th);
    if (!r || r.usado || r.expira < ctx.agora || p.usarRecup.run(th).changes !== 1) {
      errou(['ip:' + ctx.ip], ctx.agora);
      return [400, { ok: false, motivo: 'Este link de recuperação já foi usado ou venceu. Peça um novo.' }];
    }
    p.apagarSessoesDe.run(r.email);
    q.log.run(ctx.agora, ctx.ip, 'recuperacao-usada', r.email);
    return [200, desafioConfigurar(r.email, ctx)];
  };

  // ---------- status online (banco do painel principal, só leitura)
  function online(ids) {
    const r = {};
    if (!ids.length || !fs.existsSync(API_DB)) return r;
    let apiDb;
    try {
      apiDb = new DatabaseSync(API_DB, { readOnly: true });
      const agoraSeg = Math.floor(Date.now() / 1000);
      for (let i = 0; i < ids.length; i += 500) {
        const parte = ids.slice(i, i + 500);
        const st = apiDb.prepare(`SELECT id, last_online_time FROM peers WHERE id IN (${parte.map(() => '?').join(',')})`);
        for (const l of st.all(...parte)) r[l.id] = { online: agoraSeg - Number(l.last_online_time || 0) < ONLINE_SEG, visto: Number(l.last_online_time || 0) * 1000 };
      }
    } catch (e) { console.error('status online indisponível:', e.message); } finally { try { apiDb && apiDb.close(); } catch (e) { /* */ } }
    return r;
  }

  // ---------- dados do cliente
  acoes['painel/dados'] = (c, ctx) => {
    const s = sessaoDe(ctx, !c.auto); if (!s) return semSessao;
    const hoje = R.hojeBrasil(ctx.agora);
    const lics = p.licencasDe.all(s.email);
    const maqs = p.maquinasDoEmail.all(s.email);
    const st = online(maqs.map((m) => m.id));
    const usadasPor = {}; for (const m of maqs) usadasPor[m.hash] = (usadasPor[m.hash] || 0) + 1;
    return [200, {
      ok: true, email: s.email, admin: s.admin,
      licencas: lics.map((l) => ({ codigo: l.codigo, maquinas: l.maquinas, validade: l.validade, vencida: l.validade < hoje, usadas: usadasPor[l.hash] || 0 })),
      computadores: maqs.map((m) => ({ id: m.id, nome: m.nome, papel: m.papel, ativada_em: m.ativada_em, libera_em: m.libera_em, codigo: m.codigo, podeLiberar: ctx.agora >= m.libera_em, ...(st[m.id] || { online: false, visto: 0 }) })),
    }];
  };

  acoes['painel/atribuir'] = ({ id, nome, codigo }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    const idLimpo = String(id || '').replace(/\s/g, '');
    if (!R.idValido(idLimpo)) return [400, { ok: false, motivo: 'ID do computador inválido. Copie o ID que aparece no Remote Speed do computador.' }];
    const hoje = R.hojeBrasil(ctx.agora);
    const lics = p.licencasDe.all(s.email).filter((l) => l.validade >= hoje && (!codigo || l.codigo === codigo));
    if (!lics.length) return [400, { ok: false, motivo: 'Nenhuma licença válida. Renove para dar vagas.' }];
    const livre = lics.find((l) => q.contar.get(l.hash).n < l.maquinas) || lics[0];
    return acoes._atribuirPorHash(livre, idLimpo, nome, ctx);
  };
  acoes['painel/liberar'] = ({ id }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    const m = q.maquina.get(String(id || ''));
    const lic = m && q.licenca.get(m.licenca_hash);
    if (!lic || lic.email !== s.email) return [404, { ok: false, motivo: 'Computador não encontrado nas suas licenças.' }];
    return acoes._liberarPorHash(lic, m.id, ctx);
  };

  // ---------- relatórios
  function relatorio(email, desde, agora) {
    const juntaEmail = email ? 'AND lt.email = $e' : '';
    const juntaEmailA = email ? 'AND la.email = $e' : '';
    const st = db.prepare(`SELECT s.inicio, s.fim, s.fim_max, s.ilimitado, s.encerrada, s.tecnico, s.acessado,
        mt.nome AS nome_tecnico, ma.nome AS nome_acessado, lt.email AS email_tecnico, la.email AS email_acessado
      FROM sessoes s
      LEFT JOIN maquinas mt ON mt.id = s.tecnico LEFT JOIN licencas lt ON lt.hash = mt.licenca_hash ${juntaEmail}
      LEFT JOIN maquinas ma ON ma.id = s.acessado LEFT JOIN licencas la ON la.hash = ma.licenca_hash ${juntaEmailA}
      WHERE s.inicio >= $d ${email ? 'AND (lt.email IS NOT NULL OR la.email IS NOT NULL)' : ''}
      ORDER BY s.inicio DESC LIMIT 2000`);
    const linhas = st.all(email ? { $e: email, $d: desde } : { $d: desde }).map((l) => {
      const fim = l.fim || (l.ilimitado ? null : Math.min(l.fim_max, agora));
      return {
        inicio: l.inicio, fim, minutos: fim ? Math.max(0, Math.round((fim - l.inicio) / 60000)) : null,
        tecnico: l.tecnico, nomeTecnico: (email ? (l.email_tecnico && l.nome_tecnico) : l.nome_tecnico) || '',
        acessado: l.acessado, nomeAcessado: (email ? (l.email_acessado && l.nome_acessado) : l.nome_acessado) || '',
        cliente: email ? undefined : (l.email_tecnico || l.email_acessado || 'grátis'),
        tipo: l.ilimitado ? 'Sem limite' : 'Grátis (10 min)', emAndamento: !l.encerrada && (l.ilimitado || l.fim_max > agora),
      };
    });
    return { linhas, resumo: { acessos: linhas.length, minutos: linhas.reduce((t, l) => t + (l.minutos || 0), 0) } };
  }
  acoes['painel/relatorio'] = ({ dias, auto, todos }, ctx) => {
    const s = sessaoDe(ctx, !auto); if (!s) return semSessao;
    const d = [7, 30, 90, 180].includes(Number(dias)) ? Number(dias) : 30;
    const geral = !!todos && s.admin;
    return [200, { ok: true, dias: d, geral, ...relatorio(geral ? null : s.email, ctx.agora - d * 86400000, ctx.agora) }];
  };

  // ---------- painel central (só administradores)
  const qTodas = db.prepare(`SELECT l.email, l.codigo, l.maquinas, l.validade, l.criada_em,
      (SELECT COUNT(*) FROM maquinas m WHERE m.licenca_hash=l.hash) AS usadas,
      c.ultimo_acesso, (c.totp IS NOT NULL) AS tem2fa
    FROM licencas l LEFT JOIN contas_email c ON c.email = l.email ORDER BY l.criada_em DESC`);
  acoes['painel/admin'] = (c, ctx) => {
    const s = sessaoDe(ctx, !c.auto); if (!s) return semSessao;
    if (!s.admin) return [403, { ok: false, motivo: 'Somente o administrador.' }];
    const hoje = R.hojeBrasil(ctx.agora);
    const lic = qTodas.all().map((l) => ({ ...l, tem2fa: !!l.tem2fa, vencida: l.validade < hoje }));
    const clientes = new Set(lic.map((l) => l.email)).size;
    return [200, { ok: true, licencas: lic, resumo: { clientes, licencas: lic.length, vagas: lic.reduce((t, l) => t + l.maquinas, 0), usadas: lic.reduce((t, l) => t + l.usadas, 0) } }];
  };
  acoes['painel/admin-zerar2fa'] = ({ email }, ctx) => {
    const s = sessaoDe(ctx); if (!s) return semSessao;
    if (!s.admin) return [403, { ok: false, motivo: 'Somente o administrador.' }];
    const em = normEmail(email);
    p.apagarConta.run(em); p.apagarSessoesDe.run(em);
    q.log.run(ctx.agora, ctx.ip, 'admin-zerou-2fa', em);
    return [200, { ok: true }];
  };

  // ---------- agenda de backup preventivo
  require('./agenda-api')({ db, q, R, acoes, sessaoDe, semSessao });

  // ---------- arquivos da página
  const DIR = path.join(__dirname, 'painel');
  const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon' };
  const ARQS = { 'painel': 'index.html', 'painel/': 'index.html', 'painel/app.js': 'app.js', 'painel/estilo.css': 'estilo.css', 'painel/logo.png': 'logo.png', 'painel/icone.ico': 'icone.ico', 'painel/embutido.js': 'embutido.js' };
  return function servirArquivo(rota, res) {
    const nome = ARQS[rota]; if (!nome) return false;
    let corpo; try { corpo = fs.readFileSync(path.join(DIR, nome)); } catch (e) { return false; }
    res.writeHead(200, {
      'Content-Type': TIPOS[path.extname(nome)] || 'application/octet-stream',
      'Cache-Control': /\.(png|ico)$/.test(nome) ? 'public, max-age=3600' : 'no-cache',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    res.end(corpo);
    return true;
  };
};
