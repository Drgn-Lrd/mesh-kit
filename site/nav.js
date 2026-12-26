/*
 * The shared site menu for Drgn_Lrd's 3D printing tools.
 *
 * A page shows the menu by adding an empty element and this script:
 *   <nav class="site-nav" data-site-nav aria-label="Drgn_Lrd tools"></nav>
 *   <script src="../mesh-kit/site/nav.js" defer></script>
 * The menu (Home, Forges, Optimizers) comes from tools.js next to this file,
 * so a new tool added there appears on every page at once. If this script
 * can't load, the empty element stays hidden and the page works as before.
 */
(function () {
  'use strict';
  var me = document.currentScript;
  if (!me) return;
  var siteDir = new URL('./', me.src);           // .../mesh-kit/site/
  var root = new URL('../../', me.src);          // the main site, drgn-lrd.github.io/

  function addCss() {
    if (document.querySelector('link[data-site-nav-css]')) return;
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = new URL('nav.css', siteDir).href;
    l.setAttribute('data-site-nav-css', '');
    document.head.appendChild(l);
  }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }

  function currentRepo() {
    var first = location.pathname.split('/').filter(Boolean)[0] || '';
    return first.toLowerCase();
  }

  function build(nav, data) {
    nav.textContent = '';
    var here = currentRepo();
    var home = el('a', { href: root.href, class: 'sn-home', title: 'All of Drgn_Lrd\'s 3D printing tools' });
    home.appendChild(el('span', { class: 'sn-mark', 'aria-hidden': 'true' }));
    home.appendChild(document.createTextNode('Drgn_Lrd Tools'));
    if (!here) home.setAttribute('aria-current', 'page');
    nav.appendChild(home);

    data.groups.forEach(function (g) {
      var d = el('details');
      d.appendChild(el('summary', {}, g.name));
      var menu = el('div', { class: 'sn-menu', role: 'list' });
      g.tools.forEach(function (t) {
        var a = el('a', { href: new URL(t.repo + '/', root).href, role: 'listitem' });
        a.appendChild(el('strong', {}, t.name));
        a.appendChild(el('span', {}, t.line));
        if (here === t.repo.toLowerCase()) a.setAttribute('aria-current', 'page');
        menu.appendChild(a);
      });
      menu.appendChild(el('a', { href: new URL('#' + g.id, root).href, class: 'sn-all' }, 'What each ' + g.name.replace(/s$/, '').toLowerCase() + ' does'));
      d.appendChild(menu);
      nav.appendChild(d);
    });

    // One menu open at a time; close on a click elsewhere or Escape.
    var all = nav.querySelectorAll('details');
    all.forEach(function (d) {
      d.addEventListener('toggle', function () {
        if (d.open) all.forEach(function (o) { if (o !== d) o.open = false; });
      });
    });
  }

  function closeAll(e) {
    document.querySelectorAll('[data-site-nav] details[open]').forEach(function (d) {
      if (!e || e.type === 'keydown' || !d.contains(e.target)) d.open = false;
    });
  }

  function start() {
    var navs = document.querySelectorAll('[data-site-nav]');
    if (!navs.length) return;
    addCss();
    var go = function () { navs.forEach(function (n) { build(n, window.DRGN_TOOLS); }); };
    if (window.DRGN_TOOLS) return go();
    var s = document.createElement('script');
    s.src = new URL('tools.js', siteDir).href;
    s.onload = go;
    document.head.appendChild(s);
  }

  document.addEventListener('click', closeAll);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAll(e); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
