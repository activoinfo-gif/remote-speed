// Testes do painel do cliente e do painel central: node teste-painel.js (chave de TESTE)
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-painel-'));
for (const f of ['regras.js', 'servidor.js', 'painel-api.js', 'agenda-api.js', 'totp.js', 'qr.js', 'smtp.js']) fs.copyFileSync(path.join(__dirname, f), path.join(tmp, f));
fs.mkdirSync(path.join(tmp, 'painel'));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(path.join(tmp, 'chave-publica.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
process.env.DADOS = path.join(tmp, 'dados');
process.env.API_DB = path.join(tmp, 'nao-existe.db');
process.env.ADMIN_EMAILS = 'dono@x.com';
const { acoes } = require(path.join(tmp, 'servidor.js'));
const T = require(path.join(tmp, 'totp.js'));
const enviados = [];
acoes._enviarEmail = async (para, assunto, texto) => { enviados.push({ para, assunto, texto }); return { aceito: true }; };

const emitir = (campos) => { const p = Buffer.from(campos.join('|')).toString('base64url'); return `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`; };
const chave = emitir(['RS1', 'loja@x.com', '2', '2027-06-01', '2026-12-09']);
const chave2 = emitir(['RS1', 'loja@x.com', '3', '2027-09-01', '2026-12-09']);
let agora = Date.now();
let cookie = '';
const ctx = (ip = '9.9.9.9') => ({ agora, ip, req: { headers: { cookie } } });
const chamar = (a, c, ip) => { const r = acoes[a](c, ctx(ip)); if (r[2] && r[2]['Set-Cookie']) cookie = r[2]['Set-Cookie'].split(';')[0]; return r[1]; };
const entrarCompleto = (segredo, senha = 'Senha1234') => { const r = chamar('painel/entrar', { email: 'loja@x.com', senha }); assert.equal(r.etapa, 'codigo'); agora += 31000; return chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(segredo, T.passoAtual(agora)) }); };

// primeira vez sem chave: pede a chave
assert.equal(chamar('painel/entrar', { email: 'loja@x.com' }).etapa, 'chave');
assert.equal(chamar('painel/entrar', { email: 'outro@x.com', chave }).ok, false);
let r = chamar('painel/entrar', { email: 'loja@x.com', chave });
assert.equal(r.etapa, 'configurar');
let segredo = r.segredo;
assert.equal(chamar('painel/codigo', { desafio: r.desafio, codigo: '000000', senha: 'Senha1234' }).ok, false);
assert.match(chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(segredo, T.passoAtual(agora)), senha: '123' }).motivo, /pelo menos/, 'senha fraca');
r = chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(segredo, T.passoAtual(agora)), senha: 'Senha1234' });
assert.equal(r.ok, true);
// segunda licença do mesmo e-mail aparece junto
chamar('ativar', { chave: chave2, id: '999888777' });
r = chamar('painel/dados', {});
assert.equal(r.licencas.length, 2); assert.equal(r.admin, false);
assert.equal(chamar('painel/admin', {}).ok, false, 'cliente não vê o painel central');
// vagas: 2 + 3 = 5 no total
for (const id of ['111222333', '444555666', '121212121', '131313131']) assert.equal(chamar('painel/atribuir', { id }).ok, true, id);
assert.equal(chamar('painel/atribuir', { id: '141414141' }).ok, false, '6ª não cabe');
assert.equal(chamar('painel/liberar', { id: '111222333' }).ok, false, '30 dias');
// relatório
chamar('sessao/iniciar', { tecnico: '444555666', acessado: '123123123' });
chamar('sessao/iniciar', { tecnico: '555000555', acessado: '888000888' });
r = chamar('painel/relatorio', { dias: 30 });
assert.equal(r.linhas.length, 1, 'só acessos das máquinas do cliente');
// 10 min parado: sai
agora += 11 * 60000; assert.equal(chamar('painel/dados', {}).sair, true);
// segunda entrada: e-mail + senha + código (sem chave)
assert.equal(chamar('painel/entrar', { email: 'loja@x.com' }, '8.8.8.1').ok, false, 'sem senha não entra');
assert.equal(chamar('painel/entrar', { email: 'loja@x.com', senha: 'errada123' }, '8.8.8.2').ok, false, 'senha errada');
assert.equal(entrarCompleto(segredo).ok, true);
// recuperação automática: perdeu o celular
cookie = '';
assert.equal(chamar('painel/recuperar-pedir', { email: 'loja@x.com' }).ok, false, 'sem e-mail configurado');
fs.writeFileSync(path.join(process.env.DADOS, 'smtp.json'), '{"host":"x"}');
r = chamar('painel/recuperar-pedir', { email: 'loja@x.com' }, '7.7.7.1');
assert.equal(r.ok, true);
assert.equal(chamar('painel/recuperar-pedir', { email: 'naoexiste@x.com' }, '7.7.7.2').motivo, r.motivo, 'mesma resposta (não revela clientes)');
assert.equal(enviados.length, 1); assert.match(enviados[0].texto, /licenca\/painel#recuperar=/); assert.ok(enviados[0].texto.includes(chave), 'reenvia a chave');
const tok = enviados[0].texto.match(/recuperar=([\w-]+)/)[1];
r = chamar('painel/recuperar-usar', { token: tok });
assert.equal(r.etapa, 'configurar');
assert.equal(chamar('painel/recuperar-usar', { token: tok }).ok, false, 'link de uso único');
const novo = r.segredo;
r = chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(novo, T.passoAtual(agora)), senha: 'NovaSenha99' });
assert.equal(r.ok, true, 'nova senha e novo app configurados');
chamar('painel/sair', {});
agora += 31000;
assert.equal(chamar('painel/entrar', { email: 'loja@x.com', senha: 'Senha1234' }, '8.8.8.3').ok, false, 'senha antiga não vale mais');
const rr = chamar('painel/entrar', { email: 'loja@x.com', senha: 'NovaSenha99' });
assert.equal(chamar('painel/codigo', { desafio: rr.desafio, codigo: T.codigoDoPasso(segredo, T.passoAtual(agora)) }).ok, false, 'celular antigo não vale mais');
// painel central do administrador
cookie = '';
const chaveDono = emitir(['RS1', 'dono@x.com', '1000', '2099-12-31', '2026-12-09']);
r = chamar('painel/entrar', { email: 'dono@x.com', chave: chaveDono });
r = chamar('painel/codigo', { desafio: r.desafio, codigo: T.codigoDoPasso(r.segredo, T.passoAtual(agora)), senha: 'DonoSenha1' });
assert.equal(chamar('painel/dados', {}).admin, true);
r = chamar('painel/admin', {});
assert.equal(r.ok, true); assert.equal(r.resumo.clientes, 2); assert.equal(r.licencas.length, 3);
assert.equal(chamar('painel/relatorio', { dias: 30, todos: true }).linhas.length, 2, 'admin vê todos os acessos');
assert.equal(chamar('painel/admin-zerar2fa', { email: 'loja@x.com' }).ok, true);
// força bruta
cookie = '';
for (let i = 0; i < 5; i++) chamar('painel/entrar', { email: 'loja@x.com', chave: 'x.y' }, '6.6.6.6');
assert.match(chamar('painel/entrar', { email: 'loja@x.com', chave }, '6.6.6.6').motivo, /Muitas tentativas/);
// agenda de backup (cliente loja@x.com: entra de novo)
cookie = ''; agora += 16 * 60000; // passa o bloqueio do teste de força bruta
let segLoja; { const rq = chamar('painel/entrar', { email: 'loja@x.com', chave }, '5.5.5.5'); segLoja = rq.segredo; const rc = chamar('painel/codigo', { desafio: rq.desafio, codigo: T.codigoDoPasso(rq.segredo, T.passoAtual(agora)), senha: 'Senha1234' }, '5.5.5.5'); assert.equal(rc.ok, true); }
const reEntrar = () => { agora += 31000; const rq = chamar('painel/entrar', { email: 'loja@x.com', senha: 'Senha1234' }, '5.5.5.6'); assert.equal(chamar('painel/codigo', { desafio: rq.desafio, codigo: T.codigoDoPasso(segLoja, T.passoAtual(agora)) }, '5.5.5.6').ok, true); };
enviados.length = 0;
assert.equal(chamar('painel/agenda-criar', { computador: '000000000', quando: agora + 60000, pastas: ['Documentos'] }).ok, false, 'computador de fora');
assert.equal(chamar('painel/agenda-criar', { computador: '444555666', quando: agora + 60000, pastas: [] }).ok, false, 'sem pastas');
r = chamar('painel/agenda-criar', { computador: '444555666', quando: agora + 60000, repetir: 'semanal', pastas: ['Documentos', 'Área de trabalho'], nota: 'teste' });
assert.equal(r.ok, true); const agId = r.id;
assert.equal(chamar('backup/pendente', { id: '444555666' }).pendente, false, 'ainda não é a hora');
agora += 61000;
assert.equal(chamar('backup/consultar', { id: '444555666' }).pendente, true, 'bandeja vê o pendente');
assert.equal(chamar('backup/consultar', { id: '444555666' }).pendente, true, 'consultar não marca');
r = chamar('backup/pendente', { id: '444555666' });
assert.equal(r.pendente, true); assert.deepEqual(r.pastas, ['Documentos', 'Área de trabalho']);
assert.equal(chamar('backup/consultar', { id: '444555666' }).pendente, false, 'bandeja não reabre o que já está na tela');
assert.equal(chamar('backup/pendente', { id: '444555666' }).pendente, false, 'não mostra duas vezes');
assert.equal(chamar('backup/resultado', { id: '999999999', agenda: agId, resultado: 'recusado' }).ok, false, 'outro computador não responde');
chamar('backup/resultado', { id: '444555666', agenda: agId, resultado: 'recusado' });
let lista = chamar('painel/agenda-listar', {}).itens;
assert.equal(lista[0].estado, 'adiado'); assert.ok(lista[0].proxima > agora + 20 * 3600000, 'amanhã');
assert.match(enviados[enviados.length - 1].assunto, /adiado/);
agora = lista[0].proxima + 1000;
r = chamar('backup/pendente', { id: '444555666' }); assert.equal(r.pendente, true, 'tenta no dia seguinte');
chamar('backup/resultado', { id: '444555666', agenda: agId, resultado: 'feito', detalhe: '12 arquivos' });
reEntrar();
lista = chamar('painel/agenda-listar', {}).itens;
assert.equal(lista[0].estado, 'agendado'); assert.ok(lista[0].proxima > agora + 5 * 86400000, 'semanal: próxima semana');
assert.equal(lista[0].historico.length, 2);
assert.equal(chamar('painel/agenda-apagar', { id: agId }).removido, true);
assert.equal(chamar('painel/agenda-listar', {}).itens.length, 0);
// confirmação em duas etapas: só marca quando o aviso está mesmo na tela
r = chamar('painel/agenda-criar', { computador: '444555666', quando: agora + 60000, pastas: ['Documentos'] });
const ag2 = r.id; agora += 61000;
r = chamar('backup/pendente', { id: '444555666', marcar: false }); assert.equal(r.pendente, true);
assert.equal(chamar('backup/pendente', { id: '444555666', marcar: false }).pendente, true, 'sem confirmar continua pendente');
assert.equal(chamar('backup/resultado', { id: '444555666', agenda: ag2, resultado: 'info', detalhe: 'teste' }).ok, true);
assert.equal(chamar('backup/exibindo', { id: '444555666', agenda: ag2, detalhe: 'pid 1' }).ok, true);
assert.equal(chamar('backup/exibindo', { id: '444555666', agenda: ag2 }).ok, false, 'outra janela não mostra de novo');
assert.equal(chamar('backup/consultar', { id: '444555666' }).pendente, false);
reEntrar();
lista = chamar('painel/agenda-listar', {}).itens;
assert.equal(lista[0].estado, 'agendado'); assert.equal(lista[0].historico.length, 2, 'info + aviso na tela no histórico');
chamar('painel/agenda-apagar', { id: ag2 });
console.log('TODOS OS TESTES DO PAINEL PASSARAM');
