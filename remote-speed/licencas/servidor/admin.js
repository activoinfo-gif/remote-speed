// Ferramenta do administrador (roda no servidor):
//   docker exec licencas-remote-speed node /app/admin.js resetar-2fa email@cliente.com
//   docker exec licencas-remote-speed node /app/admin.js licencas email@cliente.com
'use strict';
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(path.join(process.env.DADOS || '/dados', 'licencas.db'));
const [cmd, email] = process.argv.slice(2);
const em = String(email || '').trim().toLowerCase();
if (!/^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(em)) { console.log('Informe o e-mail do cliente.'); process.exit(1); }

if (cmd === 'resetar-2fa') {
  const n = db.prepare('DELETE FROM contas_email WHERE email=?').run(em).changes;
  db.prepare('DELETE FROM sessoes_web WHERE email=?').run(em);
  console.log(n
    ? `2 FATORES ZERADOS para ${em}. Na próxima entrada no painel o cliente usa a chave e lê um QR Code novo.`
    : `Nenhuma conta de painel encontrada para ${em}.`);
} else if (cmd === 'licencas') {
  const ls = db.prepare('SELECT codigo, maquinas, validade FROM licencas WHERE email=?').all(em);
  if (!ls.length) console.log(`Nenhuma licença usada ainda para ${em}.`);
  for (const l of ls) {
    const n = db.prepare('SELECT COUNT(*) n FROM maquinas m JOIN licencas x ON x.hash=m.licenca_hash WHERE x.codigo=?').get(l.codigo).n;
    console.log(`${l.codigo}  ${n}/${l.maquinas} vagas  válida até ${l.validade}`);
  }
} else if (cmd === 'testar-email') {
  const fs = require('fs');
  const { enviarEmail } = require('./smtp');
  const cfg = JSON.parse(fs.readFileSync(path.join(process.env.DADOS || '/dados', 'smtp.json'), 'utf8'));
  enviarEmail(cfg, { de: cfg.de || cfg.usuario, nomeDe: cfg.nomeDe || 'Remote Speed', para: em, assunto: 'Teste do e-mail do Remote Speed',
    texto: 'Funcionou! O servidor do Remote Speed já consegue mandar os e-mails de recuperação de acesso.' })
    .then(() => console.log('EMAIL_OK: mensagem de teste enviada para ' + em))
    .catch((e) => { console.log('EMAIL_FALHOU: ' + e.message); process.exit(1); });
} else {
  console.log('Comandos: resetar-2fa <email> | licencas <email> | testar-email <email>');
}
