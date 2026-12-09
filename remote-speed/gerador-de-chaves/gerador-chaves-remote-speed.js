// GERADOR DE CHAVES DO REMOTE SPEED — USO EXCLUSIVO DO DESENVOLVEDOR
// Usa a MESMA chave privada do gerador do Tech Assist (sistema\BACKUP\gerador-de-chaves\chave-privada.pem),
// mas gera chaves com o prefixo RS1: uma chave do Remote Speed não ativa o Tech Assist e vice-versa.
// NUNCA envie este programa nem o chave-privada.pem para clientes ou para o servidor.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline/promises');

const PREFIXO = 'RS1';
const ARQ_PRIVADA = process.env.CHAVE_PRIVADA_ARQ ||
  path.join(os.homedir(), 'sistema', 'BACKUP', 'gerador-de-chaves', 'chave-privada.pem');
const ARQ_LOG = path.join(path.dirname(ARQ_PRIVADA), 'chaves-geradas-remote-speed.txt');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const perguntar = async (t) => (await rl.question(t)).trim();
const hojeBrasil = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
function somarMeses(iso, meses) {
  const [a, m, d] = iso.split('-').map(Number);
  let dt = new Date(Date.UTC(a, m - 1 + meses, d));
  if (dt.getUTCDate() !== d) dt = new Date(Date.UTC(a, m + meses, 0));
  return dt.toISOString().slice(0, 10);
}
const dataBR = (iso) => iso.split('-').reverse().join('/');

async function gerar() {
  if (!fs.existsSync(ARQ_PRIVADA)) {
    console.log(`\nNão achei a chave privada em:\n  ${ARQ_PRIVADA}\n`);
    return;
  }
  const privada = crypto.createPrivateKey(fs.readFileSync(ARQ_PRIVADA));
  const email = (await perguntar('\nE-mail do cliente: ')).toLowerCase();
  if (!/^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(email)) return console.log('E-mail inválido.\n');

  const maq = await perguntar('Quantidade de máquinas (3, 5, 10 ou outro número): ');
  if (!/^\d{1,4}$/.test(maq) || Number(maq) < 1) return console.log('Quantidade inválida.\n');

  const v = await perguntar('Validade em MESES (3, 6, 12) ou até a DATA (AAAA-MM-DD): ');
  let validade;
  if (/^\d{1,3}$/.test(v) && Number(v) > 0) validade = somarMeses(hojeBrasil(), Number(v));
  else if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && v >= hojeBrasil()) validade = v;
  else return console.log('Validade inválida.\n');

  const emitida = hojeBrasil();
  const payload = Buffer.from([PREFIXO, email, String(Number(maq)), validade, emitida].join('|'), 'utf8').toString('base64url');
  const chave = `${payload}.${crypto.sign(null, Buffer.from(payload), privada).toString('base64url')}`;
  const desc = `${Number(maq)} máquina(s), válida até ${dataBR(validade)}`;

  console.log('\n================ CHAVE DO REMOTE SPEED ================');
  console.log(`E-mail : ${email}`);
  console.log(`Licença: ${desc}`);
  console.log('\nChave (copie tudo, em uma linha só):\n');
  console.log(chave);
  console.log('\n=======================================================\n');
  fs.appendFileSync(ARQ_LOG, `${emitida} | ${email} | ${desc}\n${chave}\n\n`);
  console.log(`Registro salvo em ${ARQ_LOG}\n`);
}

(async () => {
  console.log('\n=== GERADOR DE CHAVES DO REMOTE SPEED ===');
  for (;;) {
    const op = await perguntar('1) Gerar chave   2) Sair\nEscolha: ');
    if (op === '1') await gerar();
    else if (op === '2') break;
  }
  rl.close();
})();
