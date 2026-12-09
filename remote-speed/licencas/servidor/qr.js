// Gerador de QR Code (do Tech Assist, src/utils/qr.ts), convertido para JS.
'use strict';
// Gerador de QR Code (modo bytes, correção de erro nível M, versões 1 a 10 = até 213 caracteres).
// Usado só para mostrar o QR do aplicativo autenticador; roda no próprio navegador e nada é enviado a ninguém.

// [dados por bloco, nº de blocos] do grupo 1 e do grupo 2, e bytes de correção por bloco (nível M)
const TAB = {
  1: { ec: 10, g: [[16, 1]] }, 2: { ec: 16, g: [[28, 1]] }, 3: { ec: 26, g: [[44, 1]] }, 4: { ec: 18, g: [[32, 2]] },
  5: { ec: 24, g: [[43, 2]] }, 6: { ec: 16, g: [[27, 4]] }, 7: { ec: 18, g: [[31, 4]] }, 8: { ec: 22, g: [[38, 2], [39, 2]] },
  9: { ec: 22, g: [[36, 3], [37, 2]] }, 10: { ec: 26, g: [[43, 4], [44, 1]] }
};
const ALINHAMENTO = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

const EXP = new Array(512); const LOG = new Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function geradorRS(grau) {
  let r = [1];
  for (let i = 0; i < grau; i++) { const n = new Array(r.length + 1).fill(0); for (let j = 0; j < r.length; j++) { n[j] ^= r[j]; n[j + 1] ^= mul(r[j], EXP[i]); } r = n; }
  return r;
}
function restoRS(dados, grau) {
  const g = geradorRS(grau); const r = new Array(grau).fill(0);
  for (const b of dados) { const f = b ^ r[0]; r.shift(); r.push(0); for (let i = 0; i < grau; i++) r[i] ^= mul(g[i + 1], f); }
  return r;
}

function bytesUtf8(t) { return Array.from(new TextEncoder().encode(t)); }

function codewords(texto) {
  const dados = bytesUtf8(texto);
  for (let v = 1; v <= 10; v++) {
    const t = TAB[v]; const capDados = t.g.reduce((s, [d, n]) => s + d * n, 0);
    const bitsCont = v < 10 ? 8 : 16;
    if (4 + bitsCont + dados.length * 8 > capDados * 8) continue;
    const bits = []; const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(dados.length, bitsCont); dados.forEach((b) => put(b, 8));
    put(0, Math.min(4, capDados * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    const bytes = []; for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; bytes.push(b); }
    for (let p = 0xec; bytes.length < capDados; p ^= 0xec ^ 0x11) bytes.push(p);
    // blocos + correção de erro, intercalados
    const blocos = []; let pos = 0;
    for (const [d, n] of t.g) for (let i = 0; i < n; i++) { blocos.push(bytes.slice(pos, pos + d)); pos += d; }
    const ecs = blocos.map((b) => restoRS(b, t.ec));
    const out = []; const maxD = Math.max(...blocos.map((b) => b.length));
    for (let i = 0; i < maxD; i++) for (const b of blocos) if (i < b.length) out.push(b[i]);
    for (let i = 0; i < t.ec; i++) for (const e of ecs) out.push(e[i]);
    return { versao: v, cw: out };
  }
  throw new Error('Texto grande demais para o QR.');
}

function penalidade(m) {
  const n = m.length; let p = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < n; a++) {
      let corrida = 1; let linha = '';
      for (let b = 0; b < n; b++) {
        const c = pass === 0 ? m[a][b] : m[b][a]; linha += c ? '1' : '0';
        if (b > 0) { const ant = pass === 0 ? m[a][b - 1] : m[b - 1][a]; if (c === ant) { corrida++; if (corrida === 5) p += 3; else if (corrida > 5) p += 1; } else corrida = 1; }
      }
      for (const padrao of ['10111010000', '00001011101']) { let i = -1; while ((i = linha.indexOf(padrao, i + 1)) >= 0) p += 40; }
    }
  }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
  let escuros = 0; for (const l of m) for (const c of l) if (c) escuros++;
  p += Math.floor(Math.abs((escuros * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

function qrMatriz(texto) {
  const { versao, cw } = codewords(texto); const n = versao * 4 + 17;
  const base = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixo = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, v) => { if (x < 0 || y < 0 || x >= n || y >= n) return; base[y][x] = v; fixo[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  const al = ALINHAMENTO[versao];
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const formato = (mascara, alvo, marcarFixo) => {
    const s = (x, y, v) => { alvo[y][x] = v; if (marcarFixo) fixo[y][x] = true; };
    const dados = (0 << 3) | mascara; let r = dados; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const bits = ((dados << 10) | r) ^ 0x5412; const b = (i) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) s(8, i, b(i)); s(8, 7, b(6)); s(8, 8, b(7)); s(7, 8, b(8)); for (let i = 9; i < 15; i++) s(14 - i, 8, b(i));
    for (let i = 0; i < 8; i++) s(n - 1 - i, 8, b(i)); for (let i = 8; i < 15; i++) s(8, n - 15 + i, b(i)); s(8, n - 8, true);
  };
  formato(0, base, true);
  if (versao >= 7) {
    let r = versao; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const bits = (versao << 12) | r;
    for (let i = 0; i < 18; i++) { const v = ((bits >>> i) & 1) === 1; const a = n - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, v); set(b, a, v); }
  }
  // dados em zigue-zague
  const bits = []; for (const b of cw) for (let i = 7; i >= 0; i--) bits.push(((b >>> i) & 1) === 1);
  const dadosM = base.map((l) => l.slice()); let k = 0;
  for (let direita = n - 1; direita >= 1; direita -= 2) {
    if (direita === 6) direita = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const x = direita - j; const sobe = ((direita + 1) & 2) === 0; const y = sobe ? n - 1 - vert : vert;
      if (!fixo[y][x] && k < bits.length) { dadosM[y][x] = bits[k]; k++; }
    }
  }
  const MASCARAS = [(x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  let melhor = null; let melhorP = Infinity;
  for (let mk = 0; mk < 8; mk++) {
    const m = dadosM.map((l) => l.slice());
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixo[y][x] && MASCARAS[mk](x, y)) m[y][x] = !m[y][x];
    formato(mk, m, false);
    const p = penalidade(m); if (p < melhorP) { melhorP = p; melhor = m; }
  }
  return melhor;
}

// caminho SVG (um quadradinho por módulo escuro) com margem de 4 módulos
function qrSvgCaminho(texto) {
  const m = qrMatriz(texto); const margem = 4; let d = '';
  for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) if (m[y][x]) d += `M${x + margem},${y + margem}h1v1h-1z`;
  return { d, tamanho: m.length + margem * 2 };
}

module.exports = { qrMatriz, qrSvgCaminho };
