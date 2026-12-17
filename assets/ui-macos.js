/* ============================================================================
   ORION — macOS interface behaviour.

   The stylesheet carries the geometry; this file carries the parts a sheet
   cannot: the menu bar's menus, the clock the way macOS writes it, the
   right-click menu on the desktop, and the traffic-light / dock behaviour
   that has to answer a click.

   Everything is scoped: it only runs while <html data-ui="macos">, and every
   write is guarded so switching interface away leaves nothing behind.
   ========================================================================= */
(function () {
  'use strict';

  var W = window;
  function ui() { return document.documentElement.getAttribute('data-ui'); }
  function mac() { return ui() === 'macos'; }
  function el(sel, root) { return (root || document).querySelector(sel); }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function T(k, fb) { try { if (typeof W.t === 'function') { var v = W.t(k); if (v && v !== k) return v; } } catch (e) { } return fb; }
  function focusedWin() { try { return W.focused || null; } catch (e) { return null; } }
  function winBtn(sel) { var w = focusedWin(); if (!w || !w.el) return null; return el(sel, w.el); }
  function click(sel) { var b = winBtn(sel); if (b) { b.click(); return true; } return false; }

  /* ---------------------------------------------------------------- clock */
  /* macOS writes "Thu 11 Sep 8:53 PM" (or "Thu Sep 11 8:53 PM" in the US).
     The shell writes 24-hour HH:MM, which is the single clearest tell in the
     strip, so the strip's own text is rewritten here after the shell paints. */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function macClock(d) {
    var ar = document.documentElement.getAttribute('dir') === 'rtl';
    var h = d.getHours(), m = d.getMinutes();
    var ap = h < 12 ? 'AM' : 'PM';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    var mm = (m < 10 ? '0' : '') + m;
    if (ar) {
      var arDays = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      return arDays[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + ' ' + h12 + ':' + mm + ' ' + (h < 12 ? 'ص' : 'م');
    }
    return DAY[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + ' ' + h12 + ':' + mm + ' ' + ap;
  }
  var clockTimer = 0;
  function paintClock() {
    if (!mac()) return;
    var c = document.getElementById('tclk');
    if (!c) return;
    var want = macClock(new Date());
    if (c.textContent !== want) c.textContent = want;
  }
  function clockLoop() {
    clearInterval(clockTimer);
    clockTimer = setInterval(paintClock, 5000);
    paintClock();
  }

  /* ----------------------------------------------------------------- menus */
  var pop = null;
  function closePop() {
    if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
    pop = null;
    all('#macmenu .mm').forEach(function (b) { b.classList.remove('open'); });
  }
  function openPop(anchor, spec) {
    closePop();
    var m = document.createElement('div');
    m.id = 'macpop';
    spec.forEach(function (it) {
      if (it.sep) { var s = document.createElement('div'); s.className = 'sp'; m.appendChild(s); return; }
      var b = document.createElement('button');
      b.className = 'mi' + (it.dis ? ' dis' : '') + (it.on ? ' on' : '');
      var lab = document.createElement('span'); lab.className = 'lb'; lab.textContent = it.l;
      b.appendChild(lab);
      if (it.sc) { var sc = document.createElement('span'); sc.className = 'sc'; sc.textContent = it.sc; b.appendChild(sc); }
      if (!it.dis) b.onclick = function () { closePop(); try { it.run && it.run(); } catch (e) { console.warn('menu action failed', e); } };
      m.appendChild(b);
    });
    m.style.left = '0px'; m.style.top = '0px';
    document.body.appendChild(m);
    var r = m.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    var x = a.left, y = a.bottom + 1;
    if (document.documentElement.dir === 'rtl') x = a.right - r.width;
    x = Math.max(4, Math.min(x, innerWidth - r.width - 4));
    y = Math.min(y, innerHeight - r.height - 4);
    m.style.left = Math.round(x) + 'px';
    m.style.top = Math.round(y) + 'px';
    pop = m;
    anchor.classList.add('open');
    setTimeout(function () {
      document.addEventListener('pointerdown', onOutside, { once: true, capture: true });
      document.addEventListener('keydown', onEsc);
    }, 0);
  }
  function onOutside(e) { if (pop && !pop.contains(e.target)) closePop(); }
  function onEsc(e) { if (e.key === 'Escape') { e.preventDefault(); closePop(); } }

  function appName() {
    var tt = el('.topbar #tt');
    var n = tt && tt.textContent.trim();
    return n || 'Finder';
  }

  function buildBar() {
    if (!mac()) { var old = document.getElementById('macmenu'); if (old) old.remove(); closePop(); return; }
    var left = el('.topbar .l');
    if (!left) return;
    var host = document.getElementById('macmenu');
    if (!host) {
      host = document.createElement('div');
      host.id = 'macmenu';
      var bn = el('.topbar .bname', left);
      if (bn) left.insertBefore(host, bn); else left.appendChild(host);
    }
    var name = appName();
    var f = focusedWin();
    var model = (f && f.menuModel) || [];
    var appItems = [];
    model.forEach(function (g) { (g.items || []).forEach(function (it) { appItems.push({ l: T(it.k, it.k), run: it.run }); }); });

    var groups = [
      {
        k: name, items: [
          { l: T('mac_about', 'About ' + name), run: function () { try { W.openApp && W.openApp('set'); } catch (e) { } } },
          { sep: 1 },
          { l: T('mac_prefs', 'Settings…'), sc: '⌘,', run: function () { try { W.openSettings ? W.openSettings(null) : W.openApp('set'); } catch (e) { } } },
          { sep: 1 },
          { l: T('mac_hide', 'Hide ' + name), sc: '⌘H', run: function () { click('.dot.m'); } },
          { l: T('mac_hideothers', 'Hide Others'), sc: '⌥⌘H', dis: 1 },
          { l: T('mac_showall', 'Show All'), run: function () { try { (W.WINS || []).forEach(function (w) { if (w.min) W.restore(w); }); } catch (e) { } } },
          { sep: 1 },
          {
            l: T('mac_quit', 'Quit ' + name), sc: '⌘Q', run: function () {
              try { (W.WINS || []).filter(function (w) { return w.app === (f && f.app); }).forEach(function (w) { W.closeWin(w); }); } catch (e) { }
            }
          }
        ]
      },
      {
        k: 'File', items: [{ l: T('mac_newwin', 'New Window'), sc: '⌘N', run: function () { try { W.openApp && W.openApp(f && f.app); } catch (e) { } } }]
          .concat(appItems.length ? [{ sep: 1 }].concat(appItems) : [])
          .concat([{ sep: 1 }, { l: T('mac_close', 'Close Window'), sc: '⌘W', run: function () { click('.dot.c'); } }])
      },
      {
        k: 'Edit', items: [
          { l: T('mac_undo', 'Undo'), sc: '⌘Z', run: function () { try { document.execCommand('undo'); } catch (e) { } } },
          { l: T('mac_redo', 'Redo'), sc: '⇧⌘Z', run: function () { try { document.execCommand('redo'); } catch (e) { } } },
          { sep: 1 },
          { l: T('mac_cut', 'Cut'), sc: '⌘X', run: function () { try { document.execCommand('cut'); } catch (e) { } } },
          { l: T('mac_copy', 'Copy'), sc: '⌘C', run: function () { try { document.execCommand('copy'); } catch (e) { } } },
          { l: T('mac_paste', 'Paste'), sc: '⌘V', run: function () { try { document.execCommand('paste'); } catch (e) { } } },
          { sep: 1 },
          { l: T('mac_selall', 'Select All'), sc: '⌘A', run: function () { try { document.execCommand('selectAll'); } catch (e) { } } }
        ]
      },
      {
        k: 'View', items: [
          { l: T('mac_full', 'Enter Full Screen'), sc: '⌃⌘F', run: function () { click('.dot.x'); } },
          { l: T('mac_toolbar', 'Show Toolbar'), dis: 1 }
        ]
      },
      {
        k: 'Window', items: [
          { l: T('mac_min', 'Minimise'), sc: '⌘M', run: function () { click('.dot.m'); } },
          { l: T('mac_zoom', 'Zoom'), run: function () { click('.dot.x'); } },
          { sep: 1 },
          { l: T('mac_front', 'Bring All to Front'), run: function () { try { (W.WINS || []).forEach(function (w) { if (!w.min) W.focus(w); }); } catch (e) { } } }
        ]
      },
      {
        k: 'Help', items: [
          { l: T('mac_help', name + ' Help'), run: function () { try { W.openApp && W.openApp('set'); } catch (e) { } } }
        ]
      }
    ];

    var sig = name + '|' + (f ? f.id : '-') + '|' + model.map(function (g) { return g.k; }).join(',');
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;
    host.innerHTML = '';
    groups.forEach(function (g) {
      var b = document.createElement('button');
      b.className = 'mm';
      b.textContent = g.k;
      b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); openPop(b, g.items); };
      b.oncontextmenu = function (e) { e.preventDefault(); openPop(b, g.items); };
      host.appendChild(b);
    });
  }

  /* --------------------------------------------------- desktop right-click */
  function desktopMenu(x, y) {
    var items = [
      { l: T('mac_newfolder', 'New Folder'), run: function () { try { W.mkdirp && W.mkdirp(W.home && W.home() || '/home/guest', 'New Folder'); } catch (e) { } } },
      { l: T('mac_getinfo', 'Get Info'), dis: 1 },
      { sep: 1 },
      { l: T('mac_wall', 'Change Wallpaper…'), run: function () { try { W.openSettings ? W.openSettings(null) : W.openApp('set'); } catch (e) { } } },
      { l: T('mac_stacks', 'Use Stacks'), dis: 1 },
      { l: T('mac_sortby', 'Sort By Name'), dis: 1 },
      { sep: 1 },
      { l: T('mac_viewopts', 'Show View Options'), dis: 1 }
    ];
    var fake = { getBoundingClientRect: function () { return { left: x, right: x, bottom: y - 1, top: y - 1, width: 0, height: 0 }; }, classList: { add: function () { }, remove: function () { } } };
    openPop(fake, items);
  }
  function wireDesktop() {
    if (wireDesktop.done) return;
    var d = document.getElementById('desktop');
    if (!d) return;
    d.addEventListener('contextmenu', function (e) {
      if (!mac()) return;
      var t = e.target;
      if (t.closest('.win') || t.closest('#mdock') || t.closest('.topbar') || t.closest('#homegrid')) return;
      e.preventDefault();
      desktopMenu(e.clientX, e.clientY);
    }, true);
    wireDesktop.done = 1;
  }

  /* --------------------------------------------------------- dock behaviour */
  /* macOS grows the icon under the pointer and lets its neighbours grow less.
     The shell already scales by --mg; here the value is driven from distance. */
  function dockMag() {
    var dock = document.getElementById('mdock');
    if (!dock || dock.dataset.macmag) return;
    dock.dataset.macmag = '1';
    dock.addEventListener('mousemove', function (e) {
      if (!mac()) return;
      var icons = all('.mdk', dock);
      icons.forEach(function (b) {
        var r = b.getBoundingClientRect();
        var cx = r.left + r.width / 2;
        var d = Math.abs(e.clientX - cx);
        var m = Math.max(1, 1.42 - d / 190);
        b.style.setProperty('--mg', m.toFixed(3));
      });
    });
    dock.addEventListener('mouseleave', function () {
      all('.mdk', dock).forEach(function (b) { b.style.setProperty('--mg', '1'); });
    });
  }

  /* --------------------------------------------------------------- wiring */
  /* The shell injects its skins as <style> blocks while it runs, after the
     <link> that carries this interface's geometry. Moving the link to the end
     of the body puts it last in the cascade without a single !important race. */
  function hoistSkin() {
    var l = document.getElementById('mac-skin');
    if (!l) { l = document.querySelector('link[href*="ui-macos.css"]'); if (l) l.id = 'mac-skin'; }
    if (!l || !document.body) return;
    if (document.body.lastElementChild === l) return;
    var after = false, n = l.nextElementSibling;
    while (n) {
      if (n.tagName === 'STYLE' || (n.tagName === 'LINK' && /css/.test(n.getAttribute('href') || ''))) { after = true; break; }
      n = n.nextElementSibling;
    }
    if (after) document.body.appendChild(l);
  }

  var pending = 0;
  function refresh() {
    try { hoistSkin(); } catch (e) { }
    if (pending) return;
    pending = requestAnimationFrame(function () {
      pending = 0;
      try { buildBar(); } catch (e) { console.warn('mac menu bar', e); }
      try { paintClock(); } catch (e) { }
    });
  }

  function boot() {
    wireDesktop();
    dockMag();
    clockLoop();
    refresh();
    /* the shell rebuilds its strip when the focused window changes; the bar
       follows the same events rather than polling the DOM for them. */
    document.addEventListener('click', function () { setTimeout(refresh, 0); }, true);
    document.addEventListener('keydown', function () { setTimeout(refresh, 0); }, true);
    new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui', 'class'] });
    setInterval(refresh, 1500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
