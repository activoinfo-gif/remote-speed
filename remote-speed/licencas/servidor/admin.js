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
  const contas = db.prepare('SELECT licenca_hash FROM contas WHERE email=?').all(em);
  for (const c of contas) {
    db.prepare('DELETE FROM sessoes_painel WHERE licenca_hash=?').run(c.licenca_hash);
    db.prepare('DELETE FROM contas WHERE licenca_hash=?').run(c.licenca_hash);
  }
  console.log(contas.length
    ? `2 FATORES ZERADOS para ${em} (${contas.length} licença(s)). Na próxima entrada no painel o cliente lê um QR Code novo.`
    : `Nenhuma conta de painel encontrada para ${em}.`);
} else if (cmd === 'licencas') {
  const ls = db.prepare('SELECT codigo, maquinas, validade FROM licencas WHERE email=?').all(em);
  if (!ls.length) console.log(`Nenhuma licença usada ainda para ${em}.`);
  for (const l of ls) {
    const n = db.prepare('SELECT COUNT(*) n FROM maquinas m JOIN licencas x ON x.hash=m.licenca_hash WHERE x.codigo=?').get(l.codigo).n;
    console.log(`${l.codigo}  ${n}/${l.maquinas} vagas  válida até ${l.validade}`);
  }
} else {
  console.log('Comandos: resetar-2fa <email> | licencas <email>');
}
