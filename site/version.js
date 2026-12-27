/*
 * The version line at the foot of each of Drgn_Lrd's 3D printing tools: which
 * version this page is, when it was last updated, and whether a newer one is out.
 *
 * A page opts in with an element that carries its own version, and this script:
 *   <span data-site-version data-name="SwitchForge" data-version="0.4.0" data-updated="2026-12-26T19:00:00Z"></span>
 *   <script src="../mesh-kit/site/version.js" defer></script>
 * and a version.json beside its index.html with the same three values:
 *   { "name": "SwitchForge", "version": "0.4.0", "updated": "2026-12-26T19:00:00Z" }
 * The page's own attributes say what's running; version.json, read fresh, says
 * what's on the site now. When they differ, the line offers a reload. Bump both
 * together with each release.
 */
(function () {
  'use strict';
  function when(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    // A time later than this device's clock was stamped wrong (or the clock is off):
    // show the day only rather than a time that hasn't happened yet.
    if (d.getTime() > Date.now() + 60000) {
      return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    }
    return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  var me = document.currentScript;
  function addCss() {
    // The version line shares its colors with the menu (nav.css).
    if (!me || document.querySelector('link[data-site-nav-css]')) return;
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = new URL('nav.css', me.src).href;
    l.setAttribute('data-site-nav-css', '');
    document.head.appendChild(l);
  }
  function start() {
    if (document.querySelector('[data-site-version]')) addCss();
    document.querySelectorAll('[data-site-version]').forEach(function (el) {
      var name = el.getAttribute('data-name') || '';
      var ver = el.getAttribute('data-version') || '';
      var upd = el.getAttribute('data-updated') || '';
      el.classList.add('site-version');
      el.textContent = '';
      var main = document.createElement('span');
      main.textContent = name + ' ' + ver + (upd ? ', updated ' + when(upd) : '');
      var state = document.createElement('span');
      state.className = 'sv-state';
      state.textContent = 'Checking for a newer version…';
      el.appendChild(main);
      el.appendChild(document.createTextNode(' · '));
      el.appendChild(state);
      var url = new URL(el.getAttribute('data-version-url') || 'version.json', location.href);
      url.searchParams.set('t', String(Date.now()));
      fetch(url.href, { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
        .then(function (j) {
          if (!j || !j.version || j.version === ver) {
            state.textContent = 'This is the latest version.';
            state.classList.add('sv-ok');
            return;
          }
          state.textContent = 'A newer version, ' + j.version + (j.updated ? ' from ' + when(j.updated) : '') + ', is out. ';
          state.classList.add('sv-new');
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'sv-reload';
          b.textContent = 'Reload';
          b.onclick = function () { location.reload(); };
          state.appendChild(b);
        })
        .catch(function () { state.textContent = 'Couldn’t check for a newer version just now.'; });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
