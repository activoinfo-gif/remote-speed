// Remote Speed: grupo "Licencas" no menu lateral do /_admin/.
// Cada item mostra a parte certa do painel de licencas direto na area principal (tema claro, sem cabecalho),
// com altura automatica, como se fosse uma pagina do proprio painel.
(function () {
  'use strict';
  var ITENS = [
    { id: 'rs-lic-clientes', texto: 'Clientes e licen\u00e7as', secao: 'central' },
    { id: 'rs-lic-vagas', texto: 'Vagas e computadores', secao: 'cliente' },
    { id: 'rs-lic-agenda', texto: 'Agenda de backup', secao: 'agenda' },
    { id: 'rs-lic-relatorio', texto: 'Relat\u00f3rio de acessos', secao: 'relatorio' },
  ];
  var GRUPO = 'rs-lic-grupo';
  var atual = null;
  var vigia = null;

  function principal() { return document.querySelector('.el-main') || document.querySelector('main'); }
  function menuRaiz() {
    var ms = document.querySelectorAll('.el-aside .el-menu, aside .el-menu');
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i];
      if (!m.classList.contains('el-menu--inline') && !m.classList.contains('el-menu--popup')) return m;
    }
    return null;
  }

  function fechar() {
    atual = null;
    if (vigia) { clearInterval(vigia); vigia = null; }
    var q = document.getElementById('rs-lic-quadro'); if (q) q.remove();
    var main = principal();
    if (main) for (var i = 0; i < main.children.length; i++) {
      var c = main.children[i]; if (c.dataset.rsEscondido) { c.style.display = c.dataset.rsDisplay || ''; delete c.dataset.rsEscondido; delete c.dataset.rsDisplay; }
    }
    ITENS.forEach(function (it) { var li = document.getElementById(it.id); if (li) li.classList.remove('is-active'); });
  }

  function ajustarAltura(f) {
    try {
      var d = f.contentDocument; if (!d || !d.documentElement) return;
      var h = Math.max(d.documentElement.scrollHeight, d.body ? d.body.scrollHeight : 0);
      if (h && Math.abs(h - f.offsetHeight) > 2) f.style.height = h + 'px';
    } catch (e) { /* outra origem: nao acontece, e o mesmo site */ }
  }

  function abrir(it) {
    var main = principal(); if (!main) return;
    if (atual === it.secao) return;
    fechar(); atual = it.secao;
    var ativos = document.querySelectorAll('.el-menu-item.is-active');
    for (var i = 0; i < ativos.length; i++) ativos[i].classList.remove('is-active');
    document.getElementById(it.id).classList.add('is-active');
    for (var j = 0; j < main.children.length; j++) {
      var c = main.children[j]; c.dataset.rsEscondido = '1'; c.dataset.rsDisplay = c.style.display; c.style.display = 'none';
    }
    var q = document.createElement('div'); q.id = 'rs-lic-quadro';
    var t = document.createElement('h2'); t.className = 'rs-lic-titulo'; t.textContent = it.texto;
    var f = document.createElement('iframe'); f.title = it.texto; f.setAttribute('scrolling', 'no');
    f.src = '/licenca/painel?embutido=1#' + it.secao;
    f.addEventListener('load', function () { ajustarAltura(f); });
    q.appendChild(t); q.appendChild(f); main.appendChild(q);
    vigia = setInterval(function () { ajustarAltura(f); }, 400);
  }

  function garantirMenu() {
    var m = menuRaiz(); if (!m || document.getElementById(GRUPO)) return;
    var rotulo = document.createElement('li'); rotulo.id = GRUPO; rotulo.className = 'rs-lic-rotulo'; rotulo.textContent = 'Licen\u00e7as';
    var depois = m.firstChild;
    m.insertBefore(rotulo, depois);
    ITENS.forEach(function (it) {
      var li = document.createElement('li');
      li.id = it.id; li.className = 'el-menu-item rs-lic-item'; li.setAttribute('role', 'menuitem'); li.tabIndex = -1;
      var ic = document.createElement('span'); ic.className = 'rs-menu-icone rs-ic-' + it.secao;
      var tx = document.createElement('span'); tx.textContent = it.texto;
      li.appendChild(ic); li.appendChild(tx);
      li.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); abrir(it); });
      m.insertBefore(li, depois);
    });
    var sep = document.createElement('li'); sep.className = 'rs-lic-separador'; m.insertBefore(sep, depois);
  }

  // qualquer outro item do menu volta para a pagina normal do painel
  document.addEventListener('click', function (e) {
    if (!atual) return;
    var item = e.target.closest && e.target.closest('.el-menu-item, .el-sub-menu__title');
    if (item && !item.classList.contains('rs-lic-item')) fechar();
  }, true);
  window.addEventListener('hashchange', function () { if (atual) fechar(); });

  new MutationObserver(garantirMenu).observe(document.documentElement, { childList: true, subtree: true });
  garantirMenu();
})();
