// Painel da licença do Remote Speed (sem bibliotecas externas; só textContent, nada de innerHTML com dados).
'use strict';
const $ = (id) => document.getElementById(id);
const telas = ['tela-entrar', 'tela-configurar', 'tela-codigo', 'tela-painel'];
let desafio = null;
let relogio = null;

function mostrar(t) {
  for (const x of telas) $(x).hidden = x !== t;
  $('sair').hidden = t !== 'tela-painel';
  const foco = { 'tela-entrar': 'email', 'tela-configurar': 'cod1', 'tela-codigo': 'cod2' }[t];
  if (foco) setTimeout(() => $(foco).focus(), 50);
}
function msg(id, texto, ok) { const m = $(id); m.textContent = texto || ''; m.className = 'msg ' + (ok ? 'ok' : 'erro'); }

async function api(rota, corpo, silencioso) {
  const r = await fetch('/licenca/' + rota, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-RS-Painel': '1' },
    body: JSON.stringify(corpo || {}),
  });
  let j = {};
  try { j = await r.json(); } catch (e) { j = { ok: false, motivo: 'Resposta inválida do servidor.' }; }
  if (j.sair) { pararRelogio(); mostrar('tela-entrar'); if (!silencioso) msg('m-entrar', j.motivo); }
  return j;
}
const dataBR = (iso) => (iso ? iso.split('-').reverse().join('/') : '-');
const diaBR = (ms) => new Date(ms).toLocaleDateString('pt-BR');

function travar(form, sim) { for (const b of form.querySelectorAll('button')) b.disabled = sim; }

$('f-entrar').addEventListener('submit', async (e) => {
  e.preventDefault(); travar(e.target, true); msg('m-entrar', '');
  const j = await api('painel/entrar', { email: $('email').value, chave: $('chave').value.trim() });
  travar(e.target, false);
  if (!j.ok) return msg('m-entrar', j.motivo);
  desafio = j.desafio;
  if (j.etapa === 'configurar') {
    const svg = $('qr'); svg.setAttribute('viewBox', `0 0 ${j.qr.tamanho} ${j.qr.tamanho}`);
    $('qr-caminho').setAttribute('d', j.qr.d);
    $('segredo').textContent = j.segredo.replace(/(.{4})/g, '$1 ').trim();
    mostrar('tela-configurar');
  } else mostrar('tela-codigo');
});

async function enviarCodigo(e, campo, msgId) {
  e.preventDefault(); travar(e.target, true); msg(msgId, '');
  const j = await api('painel/codigo', { desafio, codigo: $(campo).value });
  travar(e.target, false); $(campo).value = '';
  if (!j.ok) { if (j.reiniciar) { mostrar('tela-entrar'); return msg('m-entrar', j.motivo); } return msg(msgId, j.motivo); }
  $('chave').value = '';
  await carregar(); await carregarRelatorio(); mostrar('tela-painel'); iniciarRelogio();
}
$('f-configurar').addEventListener('submit', (e) => enviarCodigo(e, 'cod1', 'm-configurar'));
$('f-codigo').addEventListener('submit', (e) => enviarCodigo(e, 'cod2', 'm-codigo'));

$('sair').addEventListener('click', async () => { await api('painel/sair'); pararRelogio(); mostrar('tela-entrar'); msg('m-entrar', 'Você saiu do painel.', true); });

function celula(tr, texto) { const td = document.createElement('td'); td.textContent = texto; tr.appendChild(td); return td; }

async function carregar(auto, silencioso) {
  const j = await api('painel/dados', { auto: !!auto }, silencioso);
  if (!j.ok) return false;
  const l = j.licenca;
  $('r-email').textContent = l.email;
  $('r-codigo').textContent = l.codigo;
  $('r-validade').textContent = dataBR(l.validade) + (l.vencida ? ' (VENCIDA)' : '');
  $('r-usadas').textContent = j.usadas; $('r-total').textContent = l.maquinas;
  $('r-barra').style.width = Math.min(100, (j.usadas / l.maquinas) * 100) + '%';
  const tb = $('lista'); tb.textContent = '';
  for (const c of j.computadores) {
    const tr = document.createElement('tr');
    const tdB = document.createElement('td'); const b = document.createElement('span');
    b.className = 'bolinha ' + (c.online ? 'on' : 'off'); b.title = c.online ? 'Online' : (c.visto ? 'Offline · visto em ' + new Date(c.visto).toLocaleString('pt-BR') : 'Offline');
    tdB.appendChild(b); tr.appendChild(tdB);
    celula(tr, c.id); celula(tr, c.nome || '—');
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
    tdA.appendChild(btn); tr.appendChild(tdA);
    tb.appendChild(tr);
  }
  $('vazio').hidden = j.computadores.length > 0;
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


// ---------- relatório de acessos
let relLinhas = [];
const horaBR = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const duracao = (m) => (m === null || m === undefined ? '—' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min');
const quem = (id, nome) => (nome ? nome + ' (' + id + ')' : id);
async function carregarRelatorio(auto) {
  const j = await api('painel/relatorio', { dias: $('rel-dias').value, auto: !!auto });
  if (!j.ok) return;
  relLinhas = j.linhas;
  $('rel-resumo').textContent = `${j.resumo.acessos} acesso(s) · ${duracao(j.resumo.minutos)} no total`;
  const tb = $('rel-lista'); tb.textContent = '';
  for (const l of j.linhas) {
    const tr = document.createElement('tr');
    celula(tr, horaBR(l.inicio));
    celula(tr, l.emAndamento ? 'em andamento' : horaBR(l.fim));
    celula(tr, duracao(l.minutos));
    celula(tr, quem(l.tecnico, l.nomeTecnico));
    celula(tr, quem(l.acessado, l.nomeAcessado));
    const td = document.createElement('td'); const t = document.createElement('span');
    t.className = 'tag' + (l.emAndamento ? ' agora' : l.tipo.startsWith('Grátis') ? ' gratis' : '');
    t.textContent = l.emAndamento ? 'Agora' : l.tipo; td.appendChild(t); tr.appendChild(td);
    tb.appendChild(tr);
  }
  $('rel-vazio').hidden = j.linhas.length > 0;
}
$('rel-dias').addEventListener('change', () => carregarRelatorio());
$('rel-csv').addEventListener('click', () => {
  const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const linhas = [['Início', 'Fim', 'Minutos', 'ID de quem acessou', 'Nome de quem acessou', 'ID do computador acessado', 'Nome do computador acessado', 'Tipo']]
    .concat(relLinhas.map((l) => [horaBR(l.inicio), l.emAndamento ? 'em andamento' : horaBR(l.fim), l.minutos, l.tecnico, l.nomeTecnico, l.acessado, l.nomeAcessado, l.tipo]));
  const csv = '\ufeff' + linhas.map((r) => r.map(esc).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'relatorio-remote-speed.csv'; document.body.appendChild(a); a.click(); a.remove();
});

// atualiza o status online a cada 30 s (não conta como uso: o painel fecha após 10 min parado)
function iniciarRelogio() { pararRelogio(); relogio = setInterval(() => { carregar(true); carregarRelatorio(true); }, 30000); }
function pararRelogio() { if (relogio) clearInterval(relogio); relogio = null; }

// Ao abrir a página: se ainda houver sessão, vai direto ao painel
(async () => { if (await carregar(false, true)) { await carregarRelatorio(); mostrar('tela-painel'); iniciarRelogio(); } else mostrar('tela-entrar'); })();
