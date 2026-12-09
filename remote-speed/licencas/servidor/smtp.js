// Cliente SMTP mínimo (sem dependências): envia e-mail de texto em UTF-8.
// Suporta SSL direto (porta 465), STARTTLS (587) e conexão simples (somente testes/rede interna).
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

const limpaLinha = (s) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim();
const emailValido = (e) => /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(String(e || '').trim());
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const assuntoMime = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

function montarMensagem({ de, para, assunto, texto, nomeDe, anexos }) {
  const corpo = b64(String(texto)).replace(/(.{76})/g, '$1\r\n');
  const dominio = (de.split('@')[1] || 'localhost').replace(/[^a-z0-9.-]/gi, '');
  const nome = nomeDe ? `=?UTF-8?B?${b64(limpaLinha(nomeDe))}?= <${de}>` : de;
  const cab = [
    `From: ${nome}`, `To: ${para}`, `Subject: ${assuntoMime(limpaLinha(assunto))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${dominio}>`,
    'MIME-Version: 1.0'
  ];
  if (!anexos || !anexos.length) return [...cab, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', corpo, ''].join('\r\n');
  // com anexos (ex.: arquivo da chave de ativação): multipart/mixed
  const fronteira = '=_tech_' + crypto.randomBytes(12).toString('hex');
  const partes = [`--${fronteira}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', corpo];
  for (const a of anexos) {
    const nomeArq = limpaLinha(a.nome).replace(/[^\w.\-]/g, '_') || 'anexo.txt';
    const dados = (a.base64 ? String(a.conteudo) : Buffer.from(a.conteudo, 'utf8').toString('base64')).replace(/(.{76})/g, '$1\r\n');
    partes.push(`--${fronteira}`, `Content-Type: ${a.tipo || 'text/plain'}${a.base64 ? '' : '; charset=utf-8'}; name="${nomeArq}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${nomeArq}"`, '', dados);
  }
  partes.push(`--${fronteira}--`, '');
  return [...cab, `Content-Type: multipart/mixed; boundary="${fronteira}"`, '', ...partes].join('\r\n');
}

// cfg: { host, porta, seguranca: 'ssl'|'starttls'|'nenhuma', usuario, senha, rejeitarCertInvalido }
function enviarEmail(cfg, { de, para, assunto, texto, nomeDe, anexos }) {
  return new Promise((resolve, reject) => {
    if (!emailValido(de) || !emailValido(para)) return reject(new Error('Endereço de e-mail de remetente ou destinatário inválido.'));
    let sock; let buffer = ''; let espera = null; let finalizado = false;
    const fim = (erro, ok) => {
      if (finalizado) return; finalizado = true; clearTimeout(tempo);
      try { sock && sock.destroy(); } catch (e) { /* nada */ }
      erro ? reject(erro) : resolve(ok);
    };
    const tempo = setTimeout(() => fim(new Error('Tempo esgotado ao falar com o servidor de e-mail.')), 25000);

    const aoReceber = (d) => {
      buffer += d.toString('utf8');
      for (;;) { // resposta completa = última linha "NNN texto" (sem hífen)
        const linhas = buffer.split('\r\n'); if (linhas.length < 2) return;
        const completas = linhas.slice(0, -1);
        const ultimo = completas[completas.length - 1];
        if (!/^\d{3} /.test(ultimo) && !/^\d{3}$/.test(ultimo)) return;
        buffer = linhas[linhas.length - 1];
        const resp = { codigo: Number(ultimo.slice(0, 3)), texto: completas.map((l) => l.slice(4)).join('\n') };
        if (espera) { const e = espera; espera = null; e(resp); }
      }
    };
    const ler = () => new Promise((ok) => { espera = ok; });
    const cmd = async (linha, esperados) => {
      if (linha !== null) sock.write(linha + '\r\n');
      const r = await ler();
      if (!esperados.includes(r.codigo)) throw new Error(`Servidor de e-mail respondeu ${r.codigo}: ${r.texto.split('\n')[0].slice(0, 200)}`);
      return r;
    };
    const ligar = (s) => { sock = s; s.on('data', aoReceber); s.on('error', (e) => fim(new Error('Falha de conexão com o servidor de e-mail: ' + (e.code || e.message)))); s.on('close', () => { if (!finalizado && espera) fim(new Error('Conexão encerrada pelo servidor de e-mail.')); }); };
    const optTls = { host: cfg.host, servername: cfg.host, rejectUnauthorized: cfg.rejeitarCertInvalido !== false };

    (async () => {
      const porta = Number(cfg.porta) || (cfg.seguranca === 'ssl' ? 465 : 587);
      await new Promise((ok, no) => {
        const s = cfg.seguranca === 'ssl' ? tls.connect({ ...optTls, port: porta }, ok) : net.connect({ host: cfg.host, port: porta }, ok);
        s.once('error', no); ligar(s);
      });
      await cmd(null, [220]);
      let r = await cmd('EHLO sistema.local', [250]);
      if (cfg.seguranca === 'starttls') {
        await cmd('STARTTLS', [220]);
        sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
        await new Promise((ok, no) => { const s = tls.connect({ ...optTls, socket: sock }, ok); s.once('error', no); ligar(s); });
        buffer = '';
        r = await cmd('EHLO sistema.local', [250]);
      }
      if (cfg.usuario) {
        const metodos = r.texto.toUpperCase();
        if (/AUTH[^\n]*PLAIN/.test(metodos) || !/AUTH/.test(metodos)) {
          await cmd('AUTH PLAIN ' + b64(`\0${cfg.usuario}\0${cfg.senha || ''}`), [235]);
        } else {
          await cmd('AUTH LOGIN', [334]); await cmd(b64(cfg.usuario), [334]); await cmd(b64(cfg.senha || ''), [235]);
        }
      }
      await cmd(`MAIL FROM:<${de}>`, [250]);
      await cmd(`RCPT TO:<${para}>`, [250, 251]);
      await cmd('DATA', [354]);
      const msg = montarMensagem({ de, para, assunto, texto, nomeDe, anexos }).replace(/^\./gm, '..');
      sock.write(msg + '\r\n.\r\n');
      const fimR = await ler();
      if (fimR.codigo !== 250) throw new Error(`Servidor de e-mail recusou a mensagem (${fimR.codigo}): ${fimR.texto.split('\n')[0].slice(0, 200)}`);
      try { sock.write('QUIT\r\n'); } catch (e) { /* nada */ }
      fim(null, { aceito: true, resposta: fimR.texto.split('\n')[0] });
    })().catch((e) => fim(e instanceof Error ? e : new Error(String(e))));
  });
}

module.exports = { enviarEmail, emailValido, limpaLinha };
