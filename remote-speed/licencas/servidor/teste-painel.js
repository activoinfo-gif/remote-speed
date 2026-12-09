// Testes do painel do cliente: node teste-painel.js (chave de TESTE)
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-painel-'));
for (const f of ['regras.js', 'servidor.js', 'painel-api.js', 'totp.js', 'qr.js']) fs.copyFileSync(path.join(__dirname, f), path.join(tmp, f));
fs.mkdirSync(path.join(tmp, 'painel'));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(path.join(tmp, 'chave-publica.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
process.env.DADOS = path.join(tmp, 'dados');
process.env.API_DB = path.join(tmp, 'nao-existe.db');
const { acoes } = require(path.join(tmp, 'servidor.js'));
const T = require(path.join(tmp, 'totp.js'));

const emitir = (campos) => { const p = Buffer.from(campos.join('|')).toString('base64url'); return `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`; };
const chave = emitir(['RS1', 'loja@x.com', '2', '2027-06-01', '2026-12-09']);
let agora = Date.now();
let cookie = '';
const ctx = (ip = '9.9.9.9') => ({ agora, ip, req: { headers: { cookie } } });
const chamar = (a, c, ip) => { const r = acoes[a](c, ctx(ip)); if (r[2] && r[2]['Set-Cookie']) cookie = r[2]['Set-Cookie'].split(';')[0]; return r[1]; };

// e-mail errado / chave falsa
assert.equal(chamar('painel/entrar', { email: 'outro@x.com', chave }).ok, false);
assert.equal(chamar('painel/entrar', { email: 'loja@x.com', chave: 'a.b' }).ok, false);
// primeira entrada: configurar 2FA
let r = chamar('painel/entrar', { email: 'LOJA@x.com ', chave });
assert.equal(r.etapa, 'configurar'); assert.ok(r.qr.d.length > 100);
assert.equal(chamar('painel/codigo', { desafio: r.desafio, codigo: '000000' }).ok, false, 'código errado');
const passo = T.passoAtual(agora);
r = chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(r.segredo, passo) });
assert.equal(r.ok, true); assert.ok(cookie.startsWith('rs_painel='));
// dados
r = chamar('painel/dados', {});
assert.equal(r.ok, true); assert.equal(r.licenca.maquinas, 2); assert.equal(r.usadas, 0);
// atribuir 2 vagas, 3ª não cabe
assert.equal(chamar('painel/atribuir', { id: '111 222 333', nome: 'Caixa' }).ok, true);
assert.equal(chamar('painel/atribuir', { id: '444555666' }).ok, true);
assert.equal(chamar('painel/atribuir', { id: '777888999' }).ok, false);
assert.equal(chamar('painel/atribuir', { id: '<script>' }).ok, false, 'ID inválido');
r = chamar('painel/dados', {});
assert.equal(r.usadas, 2); assert.equal(r.computadores[0].podeLiberar, false);
assert.equal(chamar('painel/liberar', { id: '111222333' }).ok, false, '30 dias');
// fica parado 11 minutos (atualizações automáticas não contam como uso)
agora += 5 * 60000; assert.equal(chamar('painel/dados', { auto: true }).ok, true);
agora += 6 * 60000; assert.equal(chamar('painel/dados', {}).sair, true, 'saiu após 10 min parado');
// segunda entrada: só o código; o mesmo código não vale duas vezes
const segredoSalvo = (() => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(tmp, 'dados', 'licencas.db')); return d.prepare('SELECT totp FROM contas').get().totp; })();
r = chamar('painel/entrar', { email: 'loja@x.com', chave });
assert.equal(r.etapa, 'codigo');
assert.equal(chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(segredoSalvo, passo) }).ok, false, 'código já usado não vale');
agora += 30000;
assert.equal(chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(segredoSalvo, T.passoAtual(agora)) }).ok, true);
// 30 dias depois pode liberar
agora += 30 * 24 * 3600 * 1000 + 1000;
r = chamar('painel/entrar', { email: 'loja@x.com', chave });
chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(segredoSalvo, T.passoAtual(agora)) });
assert.equal(chamar('painel/liberar', { id: '111222333' }).removido, true);
// relatório: sessão de um computador da licença aparece; de fora, não
chamar('sessao/iniciar', { tecnico: '444555666', acessado: '123123123' });
chamar('sessao/iniciar', { tecnico: '999000999', acessado: '888000888' });
r = chamar('painel/relatorio', { dias: 30 });
assert.equal(r.ok, true); assert.equal(r.linhas.length, 1); assert.equal(r.linhas[0].tecnico, '444555666');
// sair
chamar('painel/sair', {}); assert.equal(chamar('painel/dados', {}).sair, true);
// força bruta: 5 erros bloqueiam o IP/e-mail por 15 min
cookie = '';
for (let i = 0; i < 5; i++) chamar('painel/entrar', { email: 'loja@x.com', chave: 'x.y' }, '6.6.6.6');
assert.match(chamar('painel/entrar', { email: 'loja@x.com', chave }, '6.6.6.6').motivo, /Muitas tentativas/);
// rotas internas não são públicas via HTTP (prefixo _): conferido no servidor (startsWith('_'))
console.log('TODOS OS TESTES DO PAINEL PASSARAM');
