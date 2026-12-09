// Remote Speed: atalho "Licenças e clientes" dentro do painel /_admin/.
// Abre o painel de licenças (com o login próprio e a verificação em 2 etapas) dentro da área principal.
(function () {
  'use strict';
  var ID = 'rs-menu-licencas';
  var aberto = false;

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
    aberto = false;
    var o = document.getElementById('rs-licencas-quadro'); if (o) o.remove();
    var li = document.getElementById(ID); if (li) li.classList.remove('is-active');
  }

  function abrir() {
    var main = principal(); if (!main) return;
    aberto = true;
    var ativos = document.querySelectorAll('.el-menu-item.is-active');
    for (var i = 0; i < ativos.length; i++) if (ativos[i].id !== ID) ativos[i].classList.remove('is-active');
    document.getElementById(ID).classList.add('is-active');
    var o = document.getElementById('rs-licencas-quadro');
    if (!o) {
      o = document.createElement('div'); o.id = 'rs-licencas-quadro';
      var f = document.createElement('iframe'); f.src = '/licenca/painel'; f.title = 'Licenças e clientes';
      f.setAttribute('referrerpolicy', 'no-referrer');
      o.appendChild(f);
      if (getComputedStyle(main).position === 'static') main.style.position = 'relative';
      main.appendChild(o);
    }
  }

  function garantirMenu() {
    var m = menuRaiz(); if (!m || document.getElementById(ID)) return;
    var li = document.createElement('li');
    li.id = ID; li.className = 'el-menu-item'; li.setAttribute('role', 'menuitem'); li.tabIndex = -1;
    var ic = document.createElement('span'); ic.className = 'rs-menu-icone'; ic.textContent = '🔑';
    var tx = document.createElement('span'); tx.textContent = 'Licenças e clientes';
    li.appendChild(ic); li.appendChild(tx);
    li.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); abrir(); });
    m.insertBefore(li, m.firstChild);
  }

  // qualquer outro item do menu fecha o quadro
  document.addEventListener('click', function (e) {
    if (!aberto) return;
    var item = e.target.closest && e.target.closest('.el-menu-item, .el-sub-menu__title');
    if (item && item.id !== ID) fechar();
  }, true);
  window.addEventListener('hashchange', function () { if (aberto) fechar(); });

  new MutationObserver(garantirMenu).observe(document.documentElement, { childList: true, subtree: true });
  garantirMenu();
})();
