/* ORION opening screen - the one screen before ORION.
 *
 * ORION's own mark (the twisted ribbon loop, blue through violet to magenta) on ORION's own dark
 * (#07090f). Nothing else: no wordmark, no progress bar, no BIOS text, no "by DATUM" line.
 *
 * First painted frame = the Android launch drawable: #07090f, the mark at 29.6% of the short side,
 * centred, nothing else. Every other layer starts invisible.
 *
 * Three styles, a different one on every open (the user's rule, 2026-11-30):
 *   0 orbit  - a blue ring sweeps in around the mark and the mark turns in 3D to face you
 *   1 ignite - a magenta bloom rises from below and the mark lights up through itself
 *   2 fold   - the ribbon tumbles a full turn in 3D while a gloss travels across it
 *
 * It also owns ORION's own boot: the shell's BIOS lines and its old splash panel are hidden, and
 * when this screen clears it hands straight to the desktop (or the installer) instead of running a
 * second boot screen behind it.
 *
 * Self-starting from its own script tag (data-mark / data-bg), no inline call needed.
 */
(function () {
  var STYLE_KEY = 'orion.open.style';
  var COUNT = 3;
  var AC1 = '#4c8dff';
  var AC2 = '#bf11f3';

  var THUMB = 'data:image/webp;base64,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';

  function nextStyle() {
    var last = -1;
    try {
      var v = parseInt(localStorage.getItem(STYLE_KEY), 10);
      if (v >= 0 && v < COUNT) last = v;
    } catch (e) {}
    var i = last < 0 ? Math.floor(Math.random() * COUNT) : (last + 1) % COUNT;
    try { localStorage.setItem(STYLE_KEY, String(i)); } catch (e) {}
    return i;
  }

  var cl = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  var sg = function (t, a, b) { return cl((t - a) / (b - a), 0, 1); };
  var eo = function (x) { return 1 - Math.pow(1 - x, 3); };
  var eio = function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };

  /* ORION's own boot is replaced, not stacked under this screen: hide its terminal and splash panel,
     and when this screen is done, take the shell to where its boot would have ended. */
  function hideOwnBoot() {
    try {
      var st = document.createElement('style');
      st.id = 'orion-open-boot';
      st.textContent =
        '#boot .bios,#boot .splash,#boot .skip{display:none!important}' +
        '#boot{background:#07090f!important}';
      (document.head || document.documentElement).appendChild(st);
    } catch (e) {}
  }

  function desktopShown() {
    try {
      var d = document.getElementById('desktop');
      return !!(d && !d.classList.contains('hidden'));
    } catch (e) { return false; }
  }

  /* ORION's own boot, fast-forwarded through its own skip path: a press on its boot screen sets its
     internal skip flag, so its BIOS lines and progress bar run to the end in milliseconds and it
     takes itself to the desktop exactly as it would have, only sooner. Nothing is re-implemented. */
  function pressSkip() {
    try {
      var b = document.getElementById('boot');
      if (!b) return;
      var ev;
      try { ev = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1 }); }
      catch (e) {
        ev = document.createEvent('MouseEvents');
        ev.initEvent('pointerdown', true, true);
      }
      b.dispatchEvent(ev);
    } catch (e) {}
  }

  function handOver() {
    try { bootToken++; } catch (e) {}
    try {
      var d = document.getElementById('desktop');
      if (d && !d.classList.contains('hidden')) return;   /* already there */
    } catch (e) {}
    try {
      if (location.hash === '#setup') { installer(true); return; }
    } catch (e) {}
    try {
      if (S && S.installed) {
        try { S.boots++; save(true); } catch (e) {}
        try { clearSplash(); } catch (e) {}
        desktop();
      } else {
        firstRun();
      }
    } catch (e) {}
  }

  function play(o) {
    o = o || {};
    try { console.log('[orion] play start ' + (document.currentScript ? 'from-tag' : 'called')); } catch (e) {}
    var done = false, root = null, raf = 0, t0 = 0, hard = 0;

    try {
      var calm = false;
      try { calm = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

      var idx = (typeof o.style === 'number') ? o.style : nextStyle();
      var mark = o.mark;
      if (!mark) { /* the mark the static splash already painted: same bytes, no second fetch */
        var st = document.getElementById('orionopen-static');
        var im = st && st.querySelector('img');
        mark = (im && im.src) || '/orion-mark.png';
      }
      var BG = o.bg || '#07090f';

      var H0 = Math.round(Math.min(innerWidth, innerHeight) * 0.296);
      var W0 = Math.round(H0 * 564 / 948);
      var DUR = 1.15;

      hideOwnBoot();

      root = document.createElement('div');

      try {

        if (!document.getElementById('ae-splash-css')) {

          var st = document.createElement('style'); st.id = 'ae-splash-css';

          st.textContent =
            '@keyframes ae-splash-fade{0%{opacity:1}100%{opacity:0}}' +
            '@keyframes ae-splash-hide{0%,99%{visibility:visible}100%{visibility:hidden}}';

          (document.head || document.documentElement).appendChild(st);

        }

      } catch (e) {}
      root.id = 'orionopen';
      root.setAttribute('aria-hidden', 'true');
      root.style.cssText =
        'will-change:opacity;transform:translateZ(0);position:fixed;inset:0;z-index:2147483000;pointer-events:none;background:' + BG +
        ';overflow:hidden;touch-action:manipulation;opacity:1;will-change:opacity';

      /* soft colour field behind the mark - the mark's own blue on one side, magenta on the other */
      var glow = document.createElement('div');
      glow.style.cssText =
        'position:absolute;left:50%;top:50%;width:' + Math.round(W0 * 4) + 'px;height:' +
        Math.round(W0 * 4) + 'px;margin:' + Math.round(-W0 * 2) + 'px 0 0 ' + Math.round(-W0 * 2) +
        'px;border-radius:50%;background:radial-gradient(circle at 38% 40%,rgba(76,141,255,.22),transparent 58%),' +
        'radial-gradient(circle at 62% 62%,rgba(191,17,243,.20),transparent 60%);opacity:0';

      /* the bloom (style 1): magenta light rising from below the mark */
      var bloom = document.createElement('div');
      bloom.style.cssText =
        'position:absolute;left:50%;top:50%;width:' + Math.round(W0 * 5) + 'px;height:' +
        Math.round(H0 * 2.2) + 'px;margin:' + Math.round(-H0 * 1.1) + 'px 0 0 ' + Math.round(-W0 * 2.5) +
        'px;border-radius:50%;background:radial-gradient(ellipse at 50% 100%,rgba(191,17,243,.38),rgba(76,141,255,.12) 45%,transparent 72%);opacity:0';

      /* the ring (style 0): SVG, so no page CSS can flatten it */
      var NS = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + innerWidth + ' ' + innerHeight);
      svg.setAttribute('width', innerWidth);
      svg.setAttribute('height', innerHeight);
      svg.style.cssText = 'position:absolute;inset:0;overflow:visible;pointer-events:none';
      var RCX = innerWidth / 2, RCY = innerHeight / 2;
      var ring = document.createElementNS(NS, 'ellipse');
      ring.setAttribute('cx', RCX); ring.setAttribute('cy', RCY);
      ring.setAttribute('rx', Math.round(W0 * 0.86)); ring.setAttribute('ry', Math.round(H0 * 0.62));
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', AC1);
      ring.setAttribute('stroke-width', 1.4);
      ring.setAttribute('opacity', '0');
      svg.appendChild(ring);

      /* the mark and the boxes carrying it must not sit on their own compositor layers: during a busy
         main thread the compositor would paint the cover's fill without them and the screen would read
         as blank. The root keeps its single promotion; nothing inside it keeps one. */
      function flatten(){
        try{
          var kids = root.querySelectorAll('*');
          for (var i = 0; i < kids.length; i++) {
            var k = kids[i];
            k.style.willChange = 'auto';
            k.style.perspective = 'none';
            k.style.transformStyle = 'flat';
          }
        }catch(e){}
      }
      var box = document.createElement('div');
      box.style.cssText =
        'position:absolute;left:50%;top:50%;width:' + W0 + 'px;height:' + H0 + 'px;' +
        'margin-top:' + (-H0 / 2) + 'px;margin-left:' + (-W0 / 2) + 'px;will-change:transform;perspective:900px';

      var mk = document.createElement('div');
      mk.style.cssText =
        'position:absolute;inset:0;background:url(' + THUMB + ') center/contain no-repeat;opacity:1;' +
        'will-change:transform,filter;transform-origin:50% 50%;border-radius:0';
      box.appendChild(mk);

      /* the gloss (style 2): a diagonal highlight travelling across the ribbon */
      var gloss = document.createElement('div');
      gloss.style.cssText =
        'position:absolute;inset:0;border-radius:0;mix-blend-mode:screen;opacity:0;' +
        'background:linear-gradient(104deg,transparent 34%,rgba(255,255,255,.62) 50%,transparent 66%) no-repeat;background-size:300% 100%;background-position:0% 0';
      box.appendChild(gloss);

      root.appendChild(glow);
      root.appendChild(bloom);
      root.appendChild(svg);
      root.appendChild(box);
      (document.body || document.documentElement).appendChild(root);

      /* the pre-paint splash that is in the HTML itself hands over to this one in the same task:
         same background, same mark, so there is no frame between them */
      try { var pre = document.getElementById('orionopen-static'); if (pre) pre.parentNode.removeChild(pre); } catch (e) {}

      setTimeout(pressSkip, 200);
      setTimeout(pressSkip, 500);
      setTimeout(pressSkip, 1100);

      try {
        var full = new Image();
        full.onload = function () { try { mk.style.backgroundImage = 'url(' + mark + ')'; } catch (e) {} };
        setTimeout(flatten, 0); setTimeout(flatten, 120);
        full.src = mark;
      } catch (e) {}

      function finish() {
        if (done) return;
        done = true;
        cancelAnimationFrame(raf);
        clearTimeout(hard);
        /* hand over only when the app has shown nothing at all: a login, an installer or a
           shutdown is a screen the person is meant to see, not something to skip past */
        try {
          console.log('[orion] open hide frames=' + frames + ' now=' + Math.round(nowMs()) +
            ' up=' + (window.__orionUp ? window.__orionUp.now : 'none') +
            ' first=' + Math.round(t0 || 0) +
            ' by=' + (paintedAt ? 'app-report' : 'backstop'));
        } catch (e) {}
        try { if (!anyScreen()) handOver(); } catch (e) {}   /* app behind the screen before it fades */
        try {
          root.style.animation = 'ae-splash-fade .20s linear 0s forwards,ae-splash-hide .20s linear 0s forwards';
        } catch (e) { try { root.style.opacity = '0'; } catch (e2) {} }
        setTimeout(function () { try { root.remove(); } catch (e) {} }, 320);
      }

      var frames = 0;
      var frame = function (now) {
        if (done) return;
        frames++;
        if (!t0) t0 = now;
        var t = (now - t0) / 1000;
        var grow = eio(sg(t, 0.22, 1.20));

        if (idx === 0) {
          /* orbit: a blue ring sweeps in and closes, the mark turns to face the viewer */
          var q = eo(sg(t, 0.16, 1.10));
          var rs = 1.85 - 0.83 * q;
          ring.setAttribute('opacity', String(0.85 * Math.min(1, q * 2.2) * (1 - sg(t, 1.15, 1.70))));
          ring.setAttribute('transform', 'translate(' + RCX + ' ' + RCY + ') scale(' + rs + ') translate(' + (-RCX) + ' ' + (-RCY) + ')');
          /* the mark itself is never transformed or filtered: a per-frame 3D transform or filter
             promotes it onto its own compositor layer, and during a busy main thread the compositor
             paints the cover's fill without it. The motion lives in the ring, glow, bloom and gloss. */
          glow.style.opacity = String(0.9 * eo(sg(t, 0.30, 1.20)));
          bloom.style.opacity = '0';
          gloss.style.opacity = '0';
        } else if (idx === 1) {
          /* ignite: magenta light rises from below and the mark lights up through itself */
          var p = eo(sg(t, 0.20, 1.25));
          bloom.style.opacity = String(0.95 * p * (1 - sg(t, 1.30, 1.80)));
          bloom.style.transform = 'translateY(' + (H0 * 0.42 * (1 - p)) + 'px)';
          /* mark static here too: the bloom carries the light, the mark only receives it */
          ring.setAttribute('opacity', '0');
          glow.style.opacity = String(0.7 * p);
          gloss.style.opacity = '0';
        } else {
          /* fold: the ribbon tumbles a full turn while the gloss travels across it */
          var f = eio(sg(t, 0.10, 1.30));
          /* no tumble on the mark: the gloss travelling across it is the motion */
          var g = sg(t, 0.30, 1.25);
          gloss.style.opacity = (g > 0 && g < 1) ? String(0.85 * Math.sin(Math.PI * g)) : '0';
          gloss.style.backgroundPosition = (200 * g) + '% 0';
          ring.setAttribute('opacity', '0');
          bloom.style.opacity = '0';
          glow.style.opacity = String(0.75 * eo(sg(t, 0.25, 1.20)));
        }
        if (t >= DUR) { return; }
        raf = requestAnimationFrame(frame);
      };

      raf = requestAnimationFrame(frame);

      /* Hide rule, 2026-12-07 (the user's decision, relayed by main):
       *   - the mark stays until the app has painted; a slow start keeps its mark, because a
       *     blank fill tells the person the app is broken;
       *   - the 2.5 s ceiling is measured from the app's own paint, not from this screen's start,
       *     so a 3.5 s cold start keeps its mark for 3.5 s;
       *   - an absolute 8 s backstop from this screen's start covers a page that never paints;
       *   - under the floor (650 ms) the mark would flash, so it is held to the floor;
       *   - held past 2.5 s the mark's motion freezes: a settled mark reads as patient, an
       *     animating one reads as stuck. */
      var START = (function () { try { return performance.now(); } catch (e) { return Date.now(); } })();
      var FLOOR = 650, FREEZE_AT = 2500, CEIL = 2500, BACKSTOP = 8000;
      var paintedAt = 0;

      function nowMs() { try { return performance.now(); } catch (e) { return Date.now(); } }

      /* stop the motion and leave the mark at rest: the mark stays, its animation does not */
      function settle() {
        try { cancelAnimationFrame(raf); } catch (e) {}
        try {
          mk.style.transform = 'none';
          mk.style.filter = 'none';
          gloss.style.opacity = '0';
          bloom.style.opacity = '0';
          ring.setAttribute('opacity', '0');
          glow.style.opacity = '0.85';
        } catch (e) {}
      }

      /* the app's own paint: the moment its chrome is laid out with real size */
      function painted() {
        if (paintedAt) return;
        paintedAt = nowMs();
        if (paintedAt - START > FREEZE_AT) settle();
        var wait = Math.max(0, START + FLOOR - paintedAt);
        setTimeout(finish, wait);
        setTimeout(function () { if (!done) finish(); }, wait + CEIL);   /* belt: never linger past the ceiling */
      }

      /* a screen of the app that is actually laid out */
      function shown(id) {
        try {
          var e = document.getElementById(id);
          if (!e || e.classList.contains('hidden')) return false;
          var r = e.getBoundingClientRect();
          return r.width > 8 && r.height > 8;
        } catch (e2) { return false; }
      }

      /* The app has painted when a real screen of it is laid out - not only the desktop. A locked
         session boots to #login, a fresh install to #installer, a shutdown to #off. Recognising
         only the desktop would hold the mark over a screen that is already there, and then
         handOver() would force the desktop and skip the login the person is meant to see. */
      function appUp() {
        try {
          var d = document.getElementById('desktop');
          if (d && !d.classList.contains('hidden')) {
            var b = document.querySelector('#mdock') || document.querySelector('#tbar') || d.firstElementChild;
            if (b) { var r = b.getBoundingClientRect(); if (r.width < 8 || r.height < 8) return false; }
            return true;
          }
          return shown('login') || shown('installer') || shown('off');
        } catch (e) { return false; }
      }

      function anyScreen() {
        try { return desktopShown() || shown('login') || shown('installer') || shown('off'); }
        catch (e) { return false; }
      }
      /* the shell's own up-event: hides on that instant, and makes a deleted report a build failure */
      try {
        window.addEventListener('orion:app-up', function () {
          if (done || paintedAt) return;
          clearInterval(poll); painted();
        }, { once: true });
      } catch (e) {}
      var poll = setInterval(function () {
        if (done) { clearInterval(poll); return; }
        /* the app's own report first: window.__orionUp is set by the shell when a real screen is
           up, so the mark hides on that instant rather than on a guess about the DOM */
        if (window.__orionUp || appUp()) { clearInterval(poll); painted(); }
      }, 60);

      /* still not up at 2.5 s: freeze the mark's motion, keep the mark */
      setTimeout(function () { if (!done && !paintedAt) settle(); }, FREEZE_AT);
      /* the last resort, not pacing: a page that never paints must not hold a mark forever */
      hard = setTimeout(finish, BACKSTOP);
    } catch (err) {
      try { if (root && root.parentNode) root.parentNode.removeChild(root); } catch (e) {}
      try { handOver(); } catch (e) {}
    }
  }

  window.ORIONOpen = { play: play, nextStyle: nextStyle };

  try {
    var cs = document.currentScript;
    if (cs) {
      /* no mark is passed in: the embedded THUMB is the only thing the first frame can draw */
      play({ bg: cs.getAttribute('data-bg') || undefined });
    }
  } catch (e) {}
})();
