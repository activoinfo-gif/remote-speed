// Painel do Remote Speed (cliente e central). Sem bibliotecas externas; dados só via textContent.
'use strict';
const $ = (id) => document.getElementById(id);
const telas = ['tela-entrar', 'tela-recuperar', 'tela-configurar', 'tela-codigo', 'tela-painel'];
let desafio = null;
let relogio = null;
let souAdmin = false;
// Dentro do /_admin/ (menu lateral): ?embutido=1#cliente | #central | #relatorio
const EMBUTIDO = new URLSearchParams(location.search).has('embutido');
const SECAO = EMBUTIDO ? (location.hash.replace('#', '') || 'cliente') : '';
let abaAtual = SECAO === 'central' || SECAO === 'relatorio' ? 'central' : 'cliente';
let relLinhas = [];
let centralLinhas = [];

function mostrar(t) {
  for (const x of telas) $(x).hidden = x !== t;
  $('sair').hidden = t !== 'tela-painel';
  if (t !== 'tela-painel') $('quem').textContent = '';
  const foco = { 'tela-entrar': 'email', 'tela-recuperar': 'email-rec', 'tela-configurar': 'cod1', 'tela-codigo': 'cod2' }[t];
  if (foco) setTimeout(() => $(foco).focus(), 50);
}
function msg(id, texto, ok) { const m = $(id); m.textContent = texto || ''; m.className = 'msg ' + (ok ? 'ok' : 'erro'); }
function travar(form, sim) { for (const b of form.querySelectorAll('button')) b.disabled = sim; }

async function api(rota, corpo, silencioso) {
  let j = {};
  try {
    const r = await fetch('/licenca/' + rota, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-RS-Painel': '1' },
      body: JSON.stringify(corpo || {}),
    });
    j = await r.json();
  } catch (e) { j = { ok: false, motivo: 'Sem conexão com o servidor. Tente de novo.' }; }
  if (j.sair) { pararRelogio(); mostrar('tela-entrar'); if (!silencioso) msg('m-entrar', j.motivo); }
  return j;
}
const dataBR = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
const diaBR = (ms) => (ms ? new Date(ms).toLocaleDateString('pt-BR') : '—');
const horaBR = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const duracao = (m) => (m === null || m === undefined ? '—' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min');
const quem = (id, nome) => (nome ? nome + ' (' + id + ')' : id);
function celula(tr, texto) { const td = document.createElement('td'); td.textContent = texto; tr.appendChild(td); return td; }
function etiqueta(td, texto, classe) { const t = document.createElement('span'); t.className = 'tag ' + (classe || ''); t.textContent = texto; td.appendChild(t); }

// ---------- entrada
function modoChave(sim) {
  $('bloco-chave').hidden = !sim; $('bloco-senha').hidden = sim;
  $('sub-entrar').textContent = sim ? 'Primeira entrada: e-mail da compra e a chave de ativação.' : 'Entre com o seu e-mail e senha.';
  $('mostrar-chave').textContent = sim ? 'Já tenho senha' : 'Primeira entrada (tenho a chave)';
  (sim ? $('chave') : $('senha')).focus();
}
$('mostrar-chave').addEventListener('click', (e) => { e.preventDefault(); modoChave($('bloco-chave').hidden); });
$('f-entrar').addEventListener('submit', async (e) => {
  e.preventDefault(); travar(e.target, true); msg('m-entrar', '');
  const comChave = !$('bloco-chave').hidden;
  const j = await api('painel/entrar', { email: $('email').value, senha: comChave ? '' : $('senha').value, chave: comChave ? $('chave').value.trim() : '' });
  $('senha').value = '';
  travar(e.target, false);
  if (!j.ok) return msg('m-entrar', j.motivo);
  if (j.etapa === 'chave') { modoChave(true); return msg('m-entrar', j.motivo, true); }
  desafio = j.desafio;
  if (j.etapa === 'configurar') return mostrarQr(j);
  mostrar('tela-codigo');
});
function mostrarQr(j) {
  desafio = j.desafio;
  $('qr').setAttribute('viewBox', `0 0 ${j.qr.tamanho} ${j.qr.tamanho}`);
  $('qr-caminho').setAttribute('d', j.qr.d);
  $('segredo').textContent = j.segredo.replace(/(.{4})/g, '$1 ').trim();
  mostrar('tela-configurar');
}
async function enviarCodigo(e, campo, msgId) {
  e.preventDefault(); msg(msgId, '');
  let senha;
  if (campo === 'cod1') {
    if ($('nova-senha').value !== $('nova-senha2').value) return msg(msgId, 'As duas senhas não são iguais.');
    senha = $('nova-senha').value;
  }
  travar(e.target, true);
  const j = await api('painel/codigo', { desafio, codigo: $(campo).value, senha });
  travar(e.target, false); $(campo).value = '';
  if (!j.ok) { if (j.reiniciar) { mostrar('tela-entrar'); return msg('m-entrar', j.motivo); } return msg(msgId, j.motivo); }
  $('chave').value = ''; $('nova-senha').value = ''; $('nova-senha2').value = ''; modoChave(false);
  await abrirPainel();
}
$('f-configurar').addEventListener('submit', (e) => enviarCodigo(e, 'cod1', 'm-configurar'));
$('f-codigo').addEventListener('submit', (e) => enviarCodigo(e, 'cod2', 'm-codigo'));

// ---------- recuperação automática
const irRecuperar = (e) => { e.preventDefault(); $('email-rec').value = $('email').value; msg('m-recuperar', ''); mostrar('tela-recuperar'); };
$('ir-recuperar').addEventListener('click', irRecuperar);
document.querySelector('.ir-recuperar2').addEventListener('click', irRecuperar);
$('voltar-entrar').addEventListener('click', (e) => { e.preventDefault(); mostrar('tela-entrar'); });
$('f-recuperar').addEventListener('submit', async (e) => {
  e.preventDefault(); travar(e.target, true);
  const j = await api('painel/recuperar-pedir', { email: $('email-rec').value });
  travar(e.target, false);
  msg('m-recuperar', j.motivo, j.ok);
});

$('sair').addEventListener('click', async () => { await api('painel/sair'); pararRelogio(); mostrar('tela-entrar'); msg('m-entrar', 'Você saiu do painel.', true); });

// ---------- abas (painel central só para o administrador)
for (const b of document.querySelectorAll('.aba')) {
  b.addEventListener('click', () => {
    abaAtual = b.dataset.aba;
    for (const x of document.querySelectorAll('.aba')) x.classList.toggle('ativa', x === b);
    $('aba-cliente').hidden = abaAtual !== 'cliente';
    $('bloco-agenda').hidden = abaAtual !== 'cliente';
    $('aba-central').hidden = abaAtual !== 'central';
    $('rel-titulo').textContent = abaAtual === 'central' ? 'Relatório de acessos — todos os clientes' : 'Relatório de acessos';
    if (abaAtual === 'central') carregarCentral();
    carregarRelatorio();
  });
}

// ---------- dados do cliente
async function carregar(auto, silencioso) {
  const j = await api('painel/dados', { auto: !!auto }, silencioso);
  if (!j.ok) return false;
  souAdmin = !!j.admin; $('abas').hidden = !souAdmin || EMBUTIDO;
  if (EMBUTIDO) {
    if (!souAdmin && abaAtual === 'central') abaAtual = 'cliente';
    $('aba-cliente').hidden = SECAO !== 'cliente';
    $('bloco-agenda').hidden = SECAO !== 'agenda';
    $('aba-central').hidden = SECAO !== 'central' || !souAdmin;
    $('bloco-relatorio').hidden = SECAO !== 'relatorio';
    $('rel-titulo').textContent = souAdmin ? 'Relatório de acessos — todos os clientes' : 'Relatório de acessos';
  }
  $('quem').textContent = j.email;
  const g = $('licencas'); g.textContent = '';
  if (!j.licencas.length) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = 'Nenhuma licença neste e-mail.'; g.appendChild(p); }
  for (const l of j.licencas) {
    const c = document.createElement('div'); c.className = 'lic' + (l.vencida ? ' vencida' : '');
    const a = document.createElement('div'); a.className = 'grande'; a.textContent = `${l.usadas} de ${l.maquinas} vagas`;
    const b = document.createElement('div'); b.className = 'pequeno'; b.textContent = `Código ${l.codigo} · ${l.vencida ? 'VENCIDA em ' : 'válida até '}${dataBR(l.validade)}`;
    const barra = document.createElement('div'); barra.className = 'barra'; const f = document.createElement('div'); f.style.width = Math.min(100, (l.usadas / l.maquinas) * 100) + '%'; barra.appendChild(f);
    c.append(a, b, barra); g.appendChild(c);
  }
  const tb = $('lista'); tb.textContent = '';
  for (const c of j.computadores) {
    const tr = document.createElement('tr');
    const tdB = document.createElement('td'); const b = document.createElement('span');
    b.className = 'bolinha ' + (c.online ? 'on' : 'off'); b.title = c.online ? 'Online' : (c.visto ? 'Offline · visto em ' + horaBR(c.visto) : 'Offline');
    tdB.appendChild(b); tr.appendChild(tdB);
    celula(tr, c.id); celula(tr, c.nome || '—'); celula(tr, c.codigo);
    celula(tr, c.papel === 'propria' ? 'Ativado no programa' : 'Vaga dada no painel');
    celula(tr, diaBR(c.ativada_em));
    celula(tr, c.podeLiberar ? 'Já pode' : 'A partir de ' + diaBR(c.libera_em));
    const tdA = document.createElement('td'); const btn = document.createElement('button');
    btn.className = 'btn perigo'; btn.textContent = 'Liberar vaga'; btn.disabled = !c.podeLiberar;
    btn.title = c.podeLiberar ? 'Tira este computador da licença' : 'Só depois de 30 dias da vaga dada';
    btn.addEventListener('click', async () => {
      if (!confirm(`Liberar a vaga do computador ${c.id}? Ele volta para o uso grátis (10 minutos).`)) return;
      const r = await api('painel/liberar', { id: c.id });
      if (!r.ok) alert(r.motivo); await carregar();
    });
    tdA.appendChild(btn); tr.appendChild(tdA); tb.appendChild(tr);
  }
  $('vazio').hidden = j.computadores.length > 0;
  const sel = $('ag-pc'); const antes = sel.value; sel.textContent = '';
  for (const c of j.computadores) { const o = document.createElement('option'); o.value = c.id; o.textContent = (c.nome ? c.nome + ' — ' : '') + c.id; sel.appendChild(o); }
  if (antes) sel.value = antes;
  return true;
}

$('f-atribuir').addEventListener('submit', async (e) => {
  e.preventDefault(); travar(e.target, true); msg('m-atribuir', '');
  const j = await api('painel/atribuir', { id: $('novo-id').value, nome: $('novo-nome').value });
  travar(e.target, false);
  if (!j.ok) return msg('m-atribuir', j.motivo);
  msg('m-atribuir', j.jaAtivado ? 'Este computador já estava na licença.' : 'Vaga dada! O computador já está licenciado.', true);
  $('novo-id').value = ''; $('novo-nome').value = '';
  await carregar();
});


// ---------- agenda de backup preventivo
const REPETIR = { nao: 'Só uma vez', semanal: 'Toda semana', mensal: 'Todo mês' };
const SITUACAO = { agendado: ['Agendado', ''], adiado: ['Adiado (tenta amanhã)', 'gratis'], autorizado: ['Cliente autorizou', 'agora'], feito: ['Feito', 'agora'] };
function linkGoogleAgenda(it) {
  const ini = new Date(it.proxima); const fim = new Date(it.proxima + 30 * 60000);
  const z = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const u = new URL('https://calendar.google.com/calendar/render');
  u.searchParams.set('action', 'TEMPLATE');
  u.searchParams.set('text', 'Backup preventivo — ' + (it.nome || it.computador));
  u.searchParams.set('dates', z(ini) + '/' + z(fim));
  u.searchParams.set('details', `Computador: ${it.computador}\nPastas: ${it.pastas.join(', ')}\n${it.nota || ''}\n\nO Remote Speed pede autorização ao cliente no horário e avisa por e-mail.`);
  if (it.repetir === 'semanal') u.searchParams.set('recur', 'RRULE:FREQ=WEEKLY');
  if (it.repetir === 'mensal') u.searchParams.set('recur', 'RRULE:FREQ=MONTHLY');
  return u.toString();
}
async function carregarAgenda(auto) {
  const j = await api('painel/agenda-listar', { auto: !!auto });
  if (!j.ok) return;
  const tb = $('ag-lista'); tb.textContent = '';
  for (const it of j.itens) {
    const tr = document.createElement('tr');
    celula(tr, it.nome ? it.nome + ' (' + it.computador + ')' : it.computador);
    celula(tr, it.estado === 'feito' ? '—' : horaBR(it.proxima));
    celula(tr, REPETIR[it.repetir] || it.repetir);
    const tdP = celula(tr, it.pastas.join(', ')); tdP.title = it.pastas.join('\n');
    const tdS = document.createElement('td'); const sit = SITUACAO[it.estado] || [it.estado, ''];
    etiqueta(tdS, sit[0] + (it.tentativas ? ` · ${it.tentativas}ª nova tentativa` : ''), sit[1]);
    if (it.historico.length) tdS.title = it.historico.map((h) => horaBR(h.quando) + ' — ' + h.resultado + (h.detalhe ? ': ' + h.detalhe : '')).join('\n');
    tr.appendChild(tdS);
    const tdA = document.createElement('td'); const box = document.createElement('div'); box.className = 'acoes-linha';
    const g = document.createElement('a'); g.className = 'btn fantasma pequeno-btn'; g.textContent = 'Google Agenda'; g.target = '_blank'; g.rel = 'noopener'; g.href = linkGoogleAgenda(it);
    const x = document.createElement('button'); x.className = 'btn perigo'; x.textContent = 'Excluir';
    x.addEventListener('click', async () => { if (!confirm('Excluir este agendamento?')) return; await api('painel/agenda-apagar', { id: it.id }); carregarAgenda(); });
    box.append(g, x); tdA.appendChild(box); tr.appendChild(tdA);
    tb.appendChild(tr);
  }
  $('ag-vazio').hidden = j.itens.length > 0;
}
(() => { // data padrão: amanhã às 9h
  const d = new Date(Date.now() + 86400000); d.setHours(9, 0, 0, 0);
  const p = (n) => String(n).padStart(2, '0');
  $('ag-quando').value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T09:00`;
})();
$('f-agenda').addEventListener('submit', async (e) => {
  e.preventDefault(); msg('m-agenda', '');
  const pastas = [...document.querySelectorAll('.pastas input[type=checkbox]:checked')].map((c) => c.value);
  if ($('ag-outra').value.trim()) pastas.push($('ag-outra').value.trim());
  const quando = new Date($('ag-quando').value).getTime();
  travar(e.target, true);
  const j = await api('painel/agenda-criar', { computador: $('ag-pc').value, quando, repetir: $('ag-repetir').value, pastas, nota: $('ag-nota').value });
  travar(e.target, false);
  if (!j.ok) return msg('m-agenda', j.motivo);
  msg('m-agenda', 'Backup agendado! Use "Google Agenda" para colocar também na sua agenda do Google.', true);
  $('ag-outra').value = ''; $('ag-nota').value = '';
  carregarAgenda();
});

// ---------- painel central
async function carregarCentral(auto) {
  if (!souAdmin) return;
  const j = await api('painel/admin', { auto: !!auto });
  if (!j.ok) return;
  $('c-clientes').textContent = j.resumo.clientes; $('c-licencas').textContent = j.resumo.licencas;
  $('c-usadas').textContent = j.resumo.usadas; $('c-vagas').textContent = j.resumo.vagas;
  centralLinhas = j.licencas; desenharCentral();
}
function desenharCentral() {
  const f = $('filtro-central').value.trim().toLowerCase();
  const tb = $('central-lista'); tb.textContent = '';
  const linhas = centralLinhas.filter((l) => !f || l.email.includes(f) || l.codigo.toLowerCase().includes(f));
  for (const l of linhas) {
    const tr = document.createElement('tr');
    celula(tr, l.email); celula(tr, l.codigo); celula(tr, `${l.usadas} / ${l.maquinas}`);
    const tdV = celula(tr, ''); etiqueta(tdV, (l.vencida ? 'Vencida ' : '') + dataBR(l.validade), l.vencida ? 'gratis' : '');
    celula(tr, diaBR(l.criada_em));
    celula(tr, l.tem2fa ? 'Ligada' : 'Ainda não entrou');
    celula(tr, l.ultimo_acesso ? horaBR(l.ultimo_acesso) : '—');
    const tdA = document.createElement('td');
    if (l.tem2fa) {
      const b = document.createElement('button'); b.className = 'btn perigo'; b.textContent = 'Zerar 2 etapas';
      b.title = 'Só use se tiver certeza de que é o cliente pedindo (o cliente também pode recuperar sozinho pelo e-mail)';
      b.addEventListener('click', async () => {
        if (!confirm(`Zerar a verificação em 2 etapas de ${l.email}? Ele vai ler um QR Code novo na próxima entrada.`)) return;
        const r = await api('painel/admin-zerar2fa', { email: l.email }); if (!r.ok) alert(r.motivo); carregarCentral();
      });
      tdA.appendChild(b);
    }
    tr.appendChild(tdA); tb.appendChild(tr);
  }
  $('central-vazio').hidden = linhas.length > 0;
}
$('filtro-central').addEventListener('input', desenharCentral);

// ---------- relatório
async function carregarRelatorio(auto) {
  const todos = abaAtual === 'central';
  const j = await api('painel/relatorio', { dias: $('rel-dias').value, auto: !!auto, todos });
  if (!j.ok) return;
  relLinhas = j.linhas;
  $('rel-col-cliente').hidden = !j.geral;
  $('rel-resumo').textContent = `${j.resumo.acessos} acesso(s) · ${duracao(j.resumo.minutos)} no total`;
  const tb = $('rel-lista'); tb.textContent = '';
  for (const l of j.linhas) {
    const tr = document.createElement('tr');
    celula(tr, horaBR(l.inicio)); celula(tr, l.emAndamento ? 'em andamento' : horaBR(l.fim)); celula(tr, duracao(l.minutos));
    if (j.geral) celula(tr, l.cliente);
    celula(tr, quem(l.tecnico, l.nomeTecnico)); celula(tr, quem(l.acessado, l.nomeAcessado));
    const td = document.createElement('td'); etiqueta(td, l.emAndamento ? 'Agora' : l.tipo, l.emAndamento ? 'agora' : l.tipo.startsWith('Grátis') ? 'gratis' : ''); tr.appendChild(td);
    tb.appendChild(tr);
  }
  $('rel-vazio').hidden = j.linhas.length > 0;
}
$('rel-dias').addEventListener('change', () => carregarRelatorio());
$('rel-csv').addEventListener('click', () => {
  const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const cab = ['Início', 'Fim', 'Minutos', 'Cliente', 'ID de quem acessou', 'Nome de quem acessou', 'ID do computador acessado', 'Nome do computador acessado', 'Tipo'];
  const linhas = [cab].concat(relLinhas.map((l) => [horaBR(l.inicio), l.emAndamento ? 'em andamento' : horaBR(l.fim), l.minutos, l.cliente || '', l.tecnico, l.nomeTecnico, l.acessado, l.nomeAcessado, l.tipo]));
  const csv = '﻿' + linhas.map((r) => r.map(esc).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'relatorio-remote-speed.csv'; document.body.appendChild(a); a.click(); a.remove();
});

// ---------- atualização (a cada 30 s; não conta como uso: o painel fecha após 10 min parado)
function iniciarRelogio() {
  pararRelogio();
  relogio = setInterval(() => { carregar(true); carregarRelatorio(true); carregarAgenda(true); if (abaAtual === 'central') carregarCentral(true); }, 30000);
}
function pararRelogio() { if (relogio) clearInterval(relogio); relogio = null; }
async function abrirPainel(silencioso) {
  if (!(await carregar(false, silencioso))) return false;
  if (abaAtual === 'central') await carregarCentral();
  await carregarRelatorio(); await carregarAgenda(); mostrar('tela-painel'); iniciarRelogio();
  return true;
}

// ---------- ao abrir a página
(async () => {
  const m = location.hash.match(/recuperar=([A-Za-z0-9_-]+)/);
  if (m) {
    history.replaceState(null, '', location.pathname); // tira o token da barra de endereço
    const j = await api('painel/recuperar-usar', { token: m[1] });
    if (j.ok) return mostrarQr(j);
    mostrar('tela-entrar'); return msg('m-entrar', j.motivo);
  }
  if (!(await abrirPainel(true))) mostrar('tela-entrar');
})();
