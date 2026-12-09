// Regras do licenciamento do Remote Speed (sem acesso a banco: fáceis de testar).
// Especificação: remote-speed/LICENCIAMENTO.md no GitHub.
'use strict';
const crypto = require('crypto');

const PREFIXO = 'RS1';
const MIN = 60 * 1000;
const SESSAO_MAX_MIN = 10;          // duração máxima de uma sessão grátis
const ESPERA_TECNICO_BASE_MIN = 20; // dobra a cada sessão: 20, 40, 80...
const ESPERA_ACESSADO_MIN = 20;     // fixa
const CICLO_MS = 24 * 60 * MIN;     // o ciclo do técnico grátis zera 24h após a 1ª sessão
const ESPERA_MAX_MIN = 24 * 60;     // teto de segurança

const hojeBrasil = (agora = Date.now()) =>
  new Date(agora).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

const hashChave = (chave) => crypto.createHash('sha256').update(String(chave).trim()).digest('hex');
const codigoChave = (chave) => hashChave(chave).slice(0, 12).toUpperCase().replace(/(.{4})(?!$)/g, '$1-');

// Confere a chave RS1|email|maquinas|validade|emitida assinada com Ed25519.
function lerChave(chave, chavePublica, agora = Date.now()) {
  const partes = String(chave || '').trim().split('.');
  if (partes.length !== 2 || !partes[0] || !partes[1]) return { ok: false, motivo: 'Chave de ativação inválida.' };
  let campos;
  try {
    const assinaturaOk = crypto.verify(null, Buffer.from(partes[0]), chavePublica, Buffer.from(partes[1], 'base64url'));
    if (!assinaturaOk) return { ok: false, motivo: 'Chave de ativação inválida.' };
    campos = Buffer.from(partes[0], 'base64url').toString('utf8').split('|');
  } catch (e) {
    return { ok: false, motivo: 'Chave de ativação inválida.' };
  }
  if (campos.length !== 5 || campos[0] !== PREFIXO) {
    return { ok: false, motivo: 'Esta chave não é do Remote Speed.' };
  }
  const [, email, maqTxt, validade, emitida] = campos;
  const maquinas = Number(maqTxt);
  if (!Number.isInteger(maquinas) || maquinas < 1 || maquinas > 1000 || !/^\d{4}-\d{2}-\d{2}$/.test(validade)) {
    return { ok: false, motivo: 'Chave de ativação inválida.' };
  }
  const base = { email, maquinas, validade, emitida, hash: hashChave(chave), codigo: codigoChave(chave) };
  if (validade < hojeBrasil(agora)) {
    const [a, m, d] = validade.split('-');
    return { ok: false, expirada: true, ...base, motivo: `Licença vencida em ${d}/${m}/${a}.` };
  }
  return { ok: true, ...base };
}

// Estado grátis do técnico: { ciclo_inicio, sessoes, liberado_em }
function proximoEstadoTecnico(est, agora) {
  let e = est ? { ...est } : { ciclo_inicio: agora, sessoes: 0, liberado_em: 0 };
  if (agora - e.ciclo_inicio >= CICLO_MS) e = { ciclo_inicio: agora, sessoes: 0, liberado_em: 0 };
  return e;
}

const esperaTecnicoMin = (sessoes) =>
  Math.min(ESPERA_TECNICO_BASE_MIN * 2 ** Math.max(0, sessoes - 1), ESPERA_MAX_MIN);

// Decide se uma sessão pode começar.
// tecnico/acessado: { licenciado: bool, estado: objeto ou null }
// Retorna { permitido, ilimitado, minutos, esperaAte, quem, novoTecnico, novoAcessado }
function decidirSessao({ tecnico, acessado }, agora = Date.now()) {
  if (tecnico.licenciado && acessado.licenciado) return { permitido: true, ilimitado: true };

  let novoTecnico = null;
  let novoAcessado = null;
  const bloqueios = [];

  if (!tecnico.licenciado) {
    novoTecnico = proximoEstadoTecnico(tecnico.estado, agora);
    if (novoTecnico.liberado_em > agora) bloqueios.push({ quem: 'tecnico', ate: novoTecnico.liberado_em });
  }
  if (!acessado.licenciado) {
    novoAcessado = acessado.estado ? { ...acessado.estado } : { liberado_em: 0 };
    if (novoAcessado.liberado_em > agora) bloqueios.push({ quem: 'acessado', ate: novoAcessado.liberado_em });
  }
  if (bloqueios.length) {
    bloqueios.sort((a, b) => b.ate - a.ate);
    return { permitido: false, esperaAte: bloqueios[0].ate, quem: bloqueios[0].quem };
  }

  const fimMax = agora + SESSAO_MAX_MIN * MIN;
  if (novoTecnico) {
    novoTecnico.sessoes += 1;
    novoTecnico.liberado_em = fimMax + esperaTecnicoMin(novoTecnico.sessoes) * MIN;
  }
  if (novoAcessado) novoAcessado.liberado_em = fimMax + ESPERA_ACESSADO_MIN * MIN;
  return { permitido: true, ilimitado: false, minutos: SESSAO_MAX_MIN, fimMax, novoTecnico, novoAcessado };
}

// Sessão terminou antes dos 10 minutos: a espera conta a partir do fim real.
function encerrarCedo(estadoTec, estadoAce, fim) {
  const t = estadoTec ? { ...estadoTec, liberado_em: Math.min(estadoTec.liberado_em, fim + esperaTecnicoMin(estadoTec.sessoes) * MIN) } : null;
  const a = estadoAce ? { ...estadoAce, liberado_em: Math.min(estadoAce.liberado_em, fim + ESPERA_ACESSADO_MIN * MIN) } : null;
  return { t, a };
}

const idValido = (id) => /^[A-Za-z0-9_-]{6,32}$/.test(String(id || ''));

module.exports = {
  PREFIXO, MIN, SESSAO_MAX_MIN, lerChave, decidirSessao, encerrarCedo, esperaTecnicoMin,
  hashChave, codigoChave, hojeBrasil, idValido,
};
