// Testes: node teste.js  (usa um par de chaves de TESTE, nunca a chave real)
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-lic-'));
for (const f of ['regras.js', 'servidor.js', 'painel-api.js', 'agenda-api.js', 'totp.js', 'qr.js', 'smtp.js']) fs.copyFileSync(path.join(__dirname, f), path.join(tmp, f));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(path.join(tmp, 'chave-publica.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
process.env.DADOS = path.join(tmp, 'dados');
const { acoes } = require(path.join(tmp, 'servidor.js'));
const R = require(path.join(tmp, 'regras.js'));

const emitir = (campos, priv = privateKey) => {
  const p = Buffer.from(campos.join('|'), 'utf8').toString('base64url');
  return `${p}.${crypto.sign(null, Buffer.from(p), priv).toString('base64url')}`;
};
const MIN = 60000;
let agora = Date.UTC(2026, 11, 10, 15, 0, 0);
const ctx = () => ({ agora, ip: '1.2.3.4' });
const chamar = (a, c) => acoes[a](c, ctx())[1];

// --- chave
const chave3 = emitir(['RS1', 'loja@x.com', '3', '2027-03-10', '2026-12-10']);
assert.equal(R.lerChave(chave3, publicKey, agora).ok, true);
assert.equal(R.lerChave(emitir(['RN1', 'loja@x.com', 'T', '2027-03-10', '2026-12-10']), publicKey, agora).ok, false, 'chave Tech Assist não vale');
assert.equal(R.lerChave(emitir(['RS1', 'loja@x.com', '3', '2026-12-01', '2026-09-01']), publicKey, agora).expirada, true);
const outro = crypto.generateKeyPairSync('ed25519').privateKey;
assert.equal(R.lerChave(emitir(['RS1', 'a@b.com', '3', '2027-03-10', '2026-12-10'], outro), publicKey, agora).ok, false, 'assinatura falsa');
const adulterada = chave3.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
assert.equal(R.lerChave(adulterada, publicKey, agora).ok, false);

// --- vagas
assert.equal(chamar('ativar', { chave: chave3, id: '111111111', nome: 'Tec 1' }).ok, true);
assert.equal(chamar('ativar', { chave: chave3, id: '111111111' }).jaAtivado, true);
assert.equal(chamar('ativar', { chave: chave3, id: '222222222' }).ok, true);
assert.equal(chamar('ativar', { chave: chave3, id: '333333333', ceder: true }).ok, true);
assert.equal(chamar('ativar', { chave: chave3, id: '444444444' }).ok, false, '4ª máquina não cabe');
assert.equal(chamar('licenca', { chave: chave3 }).computadores.length, 3);
assert.equal(chamar('desativar', { chave: chave3, id: '333333333' }).ok, false, 'antes de 30 dias não libera');
agora += 30 * 24 * 60 * MIN;
assert.equal(chamar('desativar', { chave: chave3, id: '333333333' }).removido, true, 'após 30 dias libera');
assert.equal(chamar('ativar', { chave: chave3, id: '444444444', ceder: true }).ok, true, 'vaga liberada foi cedida');
assert.equal(chamar('status', { id: '111111111' }).licenciado, true);
assert.equal(chamar('status', { id: '999999999' }).licenciado, false);

// --- dois lados licenciados: sem limite, e os dois lados recebem a mesma sessão
let s1 = chamar('sessao/iniciar', { tecnico: '111111111', acessado: '444444444' });
let s2 = chamar('sessao/iniciar', { tecnico: '111111111', acessado: '444444444' });
assert.equal(s1.ilimitado, true); assert.equal(s1.sid, s2.sid);
chamar('sessao/encerrar', { sid: s1.sid });

// --- técnico pago -> cliente sem licença: 10 min, espera fixa de 20
const CLI = '555555555';
for (let i = 0; i < 3; i++) {
  const s = chamar('sessao/iniciar', { tecnico: '111111111', acessado: CLI });
  assert.equal(s.permitido, true, `sessão ${i + 1} com cliente grátis`); assert.equal(s.segundos, 600);
  agora += 10 * MIN;
  assert.equal(chamar('sessao/iniciar', { tecnico: '111111111', acessado: CLI }).permitido, false, 'na espera');
  agora += 20 * MIN; // espera sempre 20
}

// --- técnico grátis: 20, 40, 80 e zera após 24h
const TEC = '777777777';
const inicioCiclo = agora;
const esperas = [20, 40, 80];
for (let i = 0; i < 3; i++) {
  const s = chamar('sessao/iniciar', { tecnico: TEC, acessado: '444444444' });
  assert.equal(s.permitido, true, `técnico grátis sessão ${i + 1}`);
  agora += 10 * MIN + (esperas[i] - 1) * MIN;
  assert.equal(chamar('sessao/iniciar', { tecnico: TEC, acessado: '444444444' }).permitido, false, `espera ${esperas[i]} ainda correndo`);
  agora += 1 * MIN;
}
assert.equal(R.esperaTecnicoMin(4), 160);
agora = inicioCiclo + 24 * 60 * MIN + 1;
const z = chamar('sessao/iniciar', { tecnico: TEC, acessado: '444444444' });
assert.equal(z.permitido, true);
agora += 10 * MIN + 20 * MIN; // após zerar, volta a 20
assert.equal(chamar('sessao/iniciar', { tecnico: TEC, acessado: '444444444' }).permitido, true, 'ciclo zerado: espera voltou a 20');

// --- encerrar cedo: espera conta do fim real
const TEC2 = '888888888';
const e1 = chamar('sessao/iniciar', { tecnico: TEC2, acessado: '444444444' });
agora += 2 * MIN; chamar('sessao/encerrar', { sid: e1.sid });
agora += 20 * MIN;
assert.equal(chamar('sessao/iniciar', { tecnico: TEC2, acessado: '444444444' }).permitido, true, 'espera de 20 após fim real');

// --- licença vencida deixa de valer
agora = Date.UTC(2026, 11, 10, 15);
const venc = emitir(['RS1', 'v@x.com', '1', '2026-12-11', '2026-11-11']);
assert.equal(chamar('ativar', { chave: venc, id: '121212121' }).ok, true);
agora = Date.UTC(2026, 11, 12, 15);
assert.equal(chamar('status', { id: '121212121' }).licenciado, false);

console.log('TODOS OS TESTES PASSARAM');
