// Código de 6 dígitos de aplicativo autenticador (TOTP, RFC 6238) — Google Authenticator, Microsoft Authenticator, Authy etc.
// Só usa o módulo "crypto" do Node. Nada sai do servidor.
const crypto = require('crypto');

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASSO = 30; // segundos

function base32(buf) {
  let bits = 0, valor = 0, out = '';
  for (const b of buf) { valor = (valor << 8) | b; bits += 8; while (bits >= 5) { out += ALFABETO[(valor >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += ALFABETO[(valor << (5 - bits)) & 31];
  return out;
}
function desbase32(txt) {
  const limpo = String(txt || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, valor = 0; const out = [];
  for (const c of limpo) { valor = (valor << 5) | ALFABETO.indexOf(c); bits += 5; if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const novoSegredo = () => base32(crypto.randomBytes(20));

function codigoDoPasso(segredo, passo) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac('sha1', desbase32(segredo)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
}
const passoAtual = (agora = Date.now()) => Math.floor(agora / 1000 / PASSO);

// devolve o passo aceito (ou null). Aceita 1 passo antes/depois (relógio do celular) e NUNCA um passo já usado (anti-repetição).
function verificar(segredo, codigo, ultimoPasso = -1, agora = Date.now()) {
  const c = String(codigo || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const atual = passoAtual(agora);
  for (const d of [0, -1, 1]) {
    const p = atual + d;
    if (p <= ultimoPasso) continue;
    const esperado = Buffer.from(codigoDoPasso(segredo, p)); const dado = Buffer.from(c);
    if (crypto.timingSafeEqual(esperado, dado)) return p;
  }
  return null;
}

const uriOtp = (segredo, conta, emissor = 'TechAssist') =>
  `otpauth://totp/${encodeURIComponent(emissor)}:${encodeURIComponent(conta)}?secret=${segredo}&issuer=${encodeURIComponent(emissor)}&algorithm=SHA1&digits=6&period=${PASSO}`;

// códigos de reserva (uso único) — sem letras/números que se confundem
const ALFA_RESERVA = 'abcdefghjkmnpqrstuvwxyz23456789';
function novosReservas(qtd = 8) {
  const l = [];
  for (let i = 0; i < qtd; i++) { let s = ''; const r = crypto.randomBytes(10); for (const b of r) s += ALFA_RESERVA[b % ALFA_RESERVA.length]; l.push(s.slice(0, 5) + '-' + s.slice(5)); }
  return l;
}
const normalizarReserva = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hashReserva = (c) => crypto.createHash('sha256').update('reserva2fa|' + normalizarReserva(c)).digest('hex');
const pareceReserva = (c) => normalizarReserva(c).length === 10;

module.exports = { base32, desbase32, novoSegredo, codigoDoPasso, passoAtual, verificar, uriOtp, novosReservas, hashReserva, pareceReserva, PASSO };
