// glint 运行时：卡片网页里用 glint.setState(name) 切状态，
// 能点的元素写 data-action（可加 data-goto="状态名"）；data-card="卡片id" 点一下把这个小组件换成那张卡；
// data-open="卡片id" 点一下在弹窗里整张打开那张卡（1×1 按钮用这个）。
// 手机端调用 glint.__render(name)，画完通过 GlintNative.ready 回报按钮位置。
(function () {
  var g = (window.glint = window.glint || {});
  g.states = g.states || [];
  if (g.data === undefined) g.data = null;
  // 编辑页里（桌面上弹出的小窗）：glint.save(数据) 保存并关掉，glint.close() 直接关
  if (window.GlintEdit) {
    g.save = function (d) { GlintEdit.save(JSON.stringify(d === undefined ? null : d)); };
    g.close = function () { GlintEdit.close(); };
  }

  g.setState = function (name) {
    document.documentElement.setAttribute('data-state', name);
  };

  // 弹窗里整张打开一张卡（data-open）：卡片是活的网页，点 data-goto 直接翻面
  g.__live = function () {
    if (!document.documentElement.getAttribute('data-state') && g.states.length) g.setState(g.states[0]);
    document.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-goto]') : null;
      if (el) g.setState(el.getAttribute('data-goto'));
    });
  };

  g.collect = function () {
    var out = [];
    var vw = window.innerWidth, vh = window.innerHeight, pad = 4;
    var els = document.querySelectorAll('[data-action], [data-href], a[href], [data-edit], [data-toggle], [data-card], [data-open]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      if (el.offsetParent === null && st.position !== 'fixed') continue;
      var r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      var x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
      var x2 = Math.min(vw, r.right + pad), y2 = Math.min(vh, r.bottom + pad);
      if (x2 <= x || y2 <= y) continue;
      var href = el.getAttribute('data-href') || (el.tagName === 'A' ? el.href : null);
      if (href && !/^https?:\/\//i.test(href)) href = null; // 只开网页链接
      var edit = el.getAttribute('data-edit'), toggle = el.getAttribute('data-toggle'), card = el.getAttribute('data-card'), open = el.getAttribute('data-open');
      var action = el.getAttribute('data-action') || (href ? 'link' : edit ? 'edit' : toggle ? 'toggle:' + toggle : card ? 'card:' + card : open ? 'open:' + open : null);
      if (!action) continue;
      out.push({
        action: action,
        href: href,
        sound: el.getAttribute('data-sound'),
        edit: edit,
        toggle: toggle,
        card: card,
        open: open,
        goto: el.getAttribute('data-goto'),
        x: x, y: y, w: x2 - x, h: y2 - y
      });
    }
    return out;
  };

  // ---- 动画：data-anim 那一块（每一面最多一块）----
  function animEl() {
    var els = document.querySelectorAll('[data-anim]');
    for (var i = 0; i < els.length; i++) {
      var st = getComputedStyle(els[i]);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      var r = els[i].getBoundingClientRect();
      if (r.width >= 4 && r.height >= 4) return els[i];
    }
    return null;
  }

  function anims() { return document.getAnimations ? document.getAnimations() : []; }

  function animDuration(el) {
    var ms = parseFloat(el.getAttribute('data-anim-ms'));
    if (ms > 0) return ms;
    var max = 0;
    anims().forEach(function (a) {
      try {
        var t = a.effect.getComputedTiming();
        if (isFinite(t.duration)) max = Math.max(max, t.duration);
      } catch (e) {}
    });
    return max || 1000;
  }

  // 第 k 帧：把所有动画停在同一个时刻
  g.__frame = function (k) {
    var el = g.__animEl;
    if (el) el.style.opacity = g.__animOldOpacity;
    var t = g.__animDur * k / g.__animN;
    anims().forEach(function (a) { try { a.pause(); a.currentTime = t; } catch (e) {} });
    void document.body.offsetHeight;
    setTimeout(function () { GlintNative.frame(k); }, 40);
  };

  g.__animEnd = function () {
    anims().forEach(function (a) { try { a.play(); } catch (e) {} });
  };

  function loadFonts() {
    try {
      if (!document.fonts) return Promise.resolve();
      var list = [];
      document.fonts.forEach(function (f) { list.push(f.load().catch(function () {})); });
      return Promise.all(list).then(function () { return document.fonts.ready; });
    } catch (e) {
      return Promise.resolve();
    }
  }

  g.__render = function (name) {
    g.setState(name);
    void document.body.offsetHeight; // 逼它先排一次版
    var sent = false;
    function send() {
      if (sent) return;
      sent = true;
      setTimeout(function () {
        void document.body.offsetHeight;
        var payload = { hotspots: g.collect(), w: window.innerWidth, h: window.innerHeight };
        var el = animEl();
        g.__animEl = el;
        if (el) {
          var r = el.getBoundingClientRect();
          var x = Math.max(0, r.left), y = Math.max(0, r.top);
          var x2 = Math.min(window.innerWidth, r.right), y2 = Math.min(window.innerHeight, r.bottom);
          var n = Math.max(2, Math.min(48, parseInt(el.getAttribute('data-anim-frames'), 10) || 12));
          g.__animDur = animDuration(el);
          g.__animN = n;
          payload.anim = { x: x, y: y, w: x2 - x, h: y2 - y, frames: n, ms: g.__animDur };
          // 底图里把这块挖空，帧叠上去才不会有重影
          g.__animOldOpacity = el.style.opacity;
          el.style.opacity = '0';
          void document.body.offsetHeight;
        }
        GlintNative.ready(name, JSON.stringify(payload));
      }, 30);
    }
    loadFonts().then(send, send);
    setTimeout(send, 1500);
  };
})();
