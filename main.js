// main.js — boot + fixed-timestep loop + canvas scaling (integration glue)
(function(){
  var cv = document.getElementById('game');
  var bg = document.getElementById('bg');
  var fx = document.getElementById('fx');
  /* fg canvas must be alpha-capable: px-scene renders on #bg behind it */
  var ctx = cv.getContext('2d', { alpha: true });
  ctx.imageSmoothingEnabled = false;

  /* ================================================================
     STAGE SHELL (child E) — the visible output surface.
     #stage is the only canvas the user sees. fit() sizes its backing
     store: devicePixelRatio-aware, >=1920x1080 when the window is that
     big, ~2560 wide cap for perf; CSS size always fills the window.
     Each frame: letterbox side bands get animated ambience (magenta/
     cyan wash, stretched skyline glow band, floating bokeh/embers, palm
     silhouettes — all procedural, seeded rng, cheap), then the #bg and
     #game internal buffers are blitted centered, scaled to fill stage
     height (scale = stageH/240, non-integer OK, smoothing off), inside
     a thin neon frame (1px hot pink outer + 1px cyan inner). Bands are
     clip-rected, so ambience never touches the game frame area.
     ================================================================ */
  var stage = document.getElementById('stage');
  var fsbtn = document.getElementById('fsbtn');
  var sctx = stage.getContext('2d', { alpha: false });
  sctx.imageSmoothingEnabled = false;

  var W = 0, H = 0, U = 1;            /* stage backing size; backing px per CSS px */
  var GW = 0, GH = 0, GX = 0, GY = 0; /* game rect inside the stage */
  var gWash = null, gGlow = null, glowY0 = 0, glowY1 = 0;
  var ambT = 0, ambPrev = -1, ambDt = 0.016;

  function mulberry32(a){
    return function(){
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(0x5EED2026);

  /* soft radial sprites for bokeh/embers — built once, drawImage per particle */
  function makeSprite(rgb, sz){
    var c = document.createElement('canvas'); c.width = c.height = sz;
    var g = c.getContext('2d');
    var gr = g.createRadialGradient(sz / 2, sz / 2, 0, sz / 2, sz / 2, sz / 2);
    gr.addColorStop(0, 'rgba(' + rgb + ',0.85)');
    gr.addColorStop(0.35, 'rgba(' + rgb + ',0.32)');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, sz, sz);
    return c;
  }
  var sprPink  = makeSprite('255,46,136', 32);
  var sprCyan  = makeSprite('45,226,230', 32);
  var sprEmber = makeSprite('255,183,3', 12);

  /* ambience data — normalized coords, so resize never re-seeds or reallocates */
  var parts = [];
  (function(){
    for (var b = 0; b < 2; b++){
      var i;
      for (i = 0; i < 14; i++) parts.push({ b: b, nx: rng(), ny: rng(), rf: 0.010 + rng() * 0.022, spd: 0.006 + rng() * 0.014, ph: rng() * 6.28, spr: (i % 3 === 2 ? sprCyan : sprPink), al: 0.22 + rng() * 0.38 });
      for (i = 0; i < 10; i++) parts.push({ b: b, nx: rng(), ny: rng(), rf: 0.003 + rng() * 0.005, spd: 0.020 + rng() * 0.030, ph: rng() * 6.28, spr: sprEmber, al: 0.45 + rng() * 0.50 });
    }
  })();
  var teeth = []; /* stretched skyline silhouettes riding the glow band */
  (function(){
    for (var b = 0; b < 2; b++){
      var x = 0;
      while (x < 1){
        var w = 0.08 + rng() * 0.16;
        teeth.push({ b: b, nx: x, nw: Math.min(w, 1 - x), nh: 0.02 + rng() * 0.075 });
        x += w + rng() * 0.03;
      }
    }
  })();
  var palms = []; /* 3 large dark silhouettes (LOOK palette #14092b) */
  (function(){
    var defs = [
      { b: 0, nx: 0.30, hf: 0.60 },
      { b: 1, nx: 0.64, hf: 0.68 },
      { b: 0, nx: 0.80, hf: 0.40 }
    ];
    for (var i = 0; i < defs.length; i++){
      var d = defs[i], fr = [], n = 7 + ((rng() * 3) | 0);
      for (var k = 0; k < n; k++){
        fr.push({
          a: -Math.PI * (0.12 + 0.76 * (k / (n - 1))) + (rng() - 0.5) * 0.12,
          len: 0.34 + rng() * 0.16,
          ph: rng() * 6.28
        });
      }
      palms.push({ b: d.b, nx: d.nx, hf: d.hf, fr: fr, lean: (rng() - 0.5) * 0.6 });
    }
  })();

  function layoutStage(){
    W = stage.width; H = stage.height;
    U = Math.max(1, W / Math.max(1, window.innerWidth));
    var sc = H / 240; /* scale = stageH / 240 — non-integer OK */
    GW = 256 * sc; GH = H;
    if (GW > W) { sc = W / 256; GW = W; GH = 240 * sc; } /* graceful clamp on very narrow windows */
    GX = Math.round((W - GW) / 2); GY = Math.round((H - GH) / 2);
    glowY0 = H * 0.46; glowY1 = H * 0.74;
    gWash = sctx.createLinearGradient(0, 0, 0, H);
    gWash.addColorStop(0, '#2b0a3d');
    gWash.addColorStop(0.45, '#160a28');
    gWash.addColorStop(0.75, '#0d1030');
    gWash.addColorStop(1, '#08131f');
    gGlow = sctx.createLinearGradient(0, glowY0, 0, glowY1);
    gGlow.addColorStop(0, 'rgba(255,46,136,0)');
    gGlow.addColorStop(0.55, 'rgba(255,46,136,0.16)');
    gGlow.addColorStop(0.80, 'rgba(45,226,230,0.22)');
    gGlow.addColorStop(1, 'rgba(45,226,230,0)');
  }

  function drawPalm(x, y, h, pm){
    var sway = Math.sin(ambT * 0.3 + pm.nx * 9.7) * 0.5 + pm.lean * 0.35;
    var topX = x + h * (0.06 + pm.lean * 0.05) + sway * h * 0.015;
    var topY = y - h;
    sctx.beginPath(); /* trunk */
    sctx.moveTo(x - h * 0.022, y);
    sctx.quadraticCurveTo(x + h * 0.010, y - h * 0.55, topX - h * 0.013, topY);
    sctx.lineTo(topX + h * 0.013, topY);
    sctx.quadraticCurveTo(x + h * 0.045, y - h * 0.50, x + h * 0.030, y);
    sctx.closePath(); sctx.fill();
    sctx.strokeStyle = '#14092b'; /* fronds */
    sctx.lineCap = 'round';
    sctx.lineWidth = Math.max(1, h * 0.022);
    sctx.beginPath();
    for (var i = 0; i < pm.fr.length; i++){
      var f = pm.fr[i];
      var a = f.a + Math.sin(ambT * 0.5 + f.ph) * 0.03;
      var len = f.len * h;
      var ex = topX + Math.cos(a) * len;
      var ey = topY + Math.sin(a) * len * 0.55 + len * 0.30; /* droop */
      var mx = topX + Math.cos(a) * len * 0.55;
      var my = topY + Math.sin(a) * len * 0.45 - len * 0.22;
      sctx.moveTo(topX, topY);
      sctx.quadraticCurveTo(mx, my, ex, ey);
    }
    sctx.stroke();
  }

  function drawBand(b, x0, bw){
    if (bw <= 0) return;
    sctx.save();
    sctx.beginPath(); sctx.rect(x0, 0, bw, H); sctx.clip();
    sctx.fillStyle = gWash; sctx.fillRect(x0, 0, bw, H); /* magenta/cyan wash */
    sctx.fillStyle = gGlow; sctx.fillRect(x0, glowY0, bw, glowY1 - glowY0);
    sctx.fillStyle = '#1a0b2e'; /* stretched skyline */
    for (var i = 0; i < teeth.length; i++){
      var th = teeth[i]; if (th.b !== b) continue;
      var ty = glowY1 - th.nh * H;
      sctx.fillRect(x0 + th.nx * bw, ty, th.nw * bw, th.nh * H);
    }
    for (var j = 0; j < parts.length; j++){ /* floating bokeh / embers */
      var p = parts[j]; if (p.b !== b) continue;
      p.ny -= p.spd * ambDt; if (p.ny < -0.06) p.ny += 1.12;
      var r = p.rf * H;
      var px = x0 + (p.nx + Math.sin(ambT * 0.4 + p.ph) * 0.02) * bw;
      sctx.globalAlpha = p.al;
      sctx.drawImage(p.spr, px - r, p.ny * H - r, r * 2, r * 2);
    }
    sctx.globalAlpha = 1;
    sctx.fillStyle = '#14092b'; /* palm silhouettes */
    for (var k = 0; k < palms.length; k++){
      var pm = palms[k]; if (pm.b !== b) continue;
      drawPalm(x0 + pm.nx * bw, H * 0.995, pm.hf * H, pm);
    }
    sctx.restore();
  }

  function compositeStage(){
    var nowS = performance.now() / 1000;
    if (ambPrev < 0) ambPrev = nowS;
    ambDt = Math.min(0.05, Math.max(0.001, nowS - ambPrev));
    ambPrev = nowS; ambT = nowS;
    sctx.imageSmoothingEnabled = false;
    sctx.fillStyle = '#0a0614'; sctx.fillRect(0, 0, W, H);
    drawBand(0, 0, GX);                  /* left letterbox band */
    drawBand(1, GX + GW, W - GX - GW);   /* right letterbox band */
    /* narrow/portrait windows letterbox top+bottom instead: wash those spans
       too (skyline/palms stay clipped to the side bands, frame edge stays clean) */
    if (GY > 0) { sctx.fillStyle = gWash; sctx.fillRect(GX, 0, GW, GY); }
    if (GY + GH < H) { sctx.fillStyle = gWash; sctx.fillRect(GX, GY + GH, GW, H - GY - GH); }
    sctx.drawImage(bg, GX, GY, GW, GH);  /* internal buffers: centered, fill stage height */
    sctx.drawImage(cv, GX, GY, GW, GH);
    var lw = Math.max(1, Math.round(U)); /* thin neon frame: 1px hot pink outer + 1px cyan inner */
    sctx.lineWidth = lw;
    sctx.strokeStyle = 'rgba(45,226,230,0.95)';
    sctx.strokeRect(GX - lw * 0.5, GY - lw * 0.5, GW + lw, GH + lw);
    sctx.strokeStyle = 'rgba(255,46,136,0.95)';
    sctx.strokeRect(GX - lw * 1.5, GY - lw * 1.5, GW + lw * 2, GH + lw * 2);
  }

  /* fit() sizes the STAGE canvas (the 1920x1080+ output surface); the 256x240
     game/bg canvases keep their intrinsic attribute size as internal buffers. */
  function fit(){
    var w = window.innerWidth || 960, h = window.innerHeight || 540;
    var dpr = window.devicePixelRatio || 1;
    var bw = Math.max(2, Math.round(w * dpr)), bh = Math.max(2, Math.round(h * dpr));
    if (w >= 1920 && h >= 1080 && bw < 1920){ /* >=1920x1080 output when the window is that big */
      var k = 1920 / bw; bw = 1920; bh = Math.max(1080, Math.round(bh * k));
    }
    if (bw > 2560){ /* ~2560-wide cap for perf */
      var k2 = 2560 / bw; bw = 2560; bh = Math.max(2, Math.round(bh * k2));
    }
    stage.width = bw; stage.height = bh;
    stage.style.width = w + 'px'; stage.style.height = h + 'px';
    /* --sp: integer pixel scale of the 240px-tall game, for the #fx scanline overlay */
    if (fx && fx.style) fx.style.setProperty('--sp', Math.max(1, Math.floor(h / 240)) + 'px');
    layoutStage();
  }
  window.addEventListener('resize', fit); fit();

  /* ---- fullscreen: F key + neon button (top-right), re-fit on change ---- */
  function toggleFS(){
    var d = document;
    if (d.fullscreenElement || d.webkitFullscreenElement){
      var ex = d.exitFullscreen || d.webkitExitFullscreen;
      if (ex) ex.call(d);
    } else {
      var el = d.documentElement;
      if (el.requestFullscreen){
        var p = el.requestFullscreen();
        if (p && p['catch']) p['catch'](function(){});
      } else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    }
  }
  /* capture phase + stopImmediatePropagation: engine.js KEYMAP also maps
     KeyF/f/F -> 'shoot' on a window keydown listener, and the title-screen
     glue starts the game on any key — F must only toggle fullscreen here.
     (Game glue itself stays untouched.) */
  window.addEventListener('keydown', function(ev){
    if (ev.code === 'KeyF' || ev.key === 'f' || ev.key === 'F'){
      ev.preventDefault();
      ev.stopImmediatePropagation();
      toggleFS();
    }
  }, true);
  fsbtn.addEventListener('pointerdown', function(ev){ ev.stopPropagation(); });
  fsbtn.addEventListener('click', function(ev){ ev.stopPropagation(); toggleFS(); fsbtn.blur(); });
  document.addEventListener('fullscreenchange', fit);
  document.addEventListener('webkitfullscreenchange', fit);

  G.state = 'title';
  G.selectChar('jason');
  G.init(); // builds tiles, player, camera, ents

  /* px-scene.js (child A) exposes G.PXS.init(bgCanvas)/G.PXS.draw(camX, seconds).
     Init defensively — the module may be missing or fail; never block boot. */
  var pxsReady = false;
  if (typeof G.PXS !== 'undefined' && G.PXS && typeof G.PXS.init === 'function' && bg) {
    try { G.PXS.init(bg); pxsReady = true; } catch (e) { pxsReady = false; }
  }
  function drawBG(camX){
    if (!pxsReady) return;
    try { G.PXS.draw(camX, performance.now() / 1000); } catch (e) { /* bg failure never stops the game */ }
  }

  /* --- integration bridge: entities.js owns per-type AI + its own physics.
         Feed it through the engine's behavior dispatch and suppress the
         engine's shared gravity so integration isn't done twice. ----------- */
  var ENT_TYPES = ['cop', 'swat', 'shell', 'bullet', 'gunpower', 'mushroom',
                   'star', 'coinpop', 'shard', 'score'];
  if (typeof G.updateEntity === 'function') {
    G.ENTBEHAVE = {};
    ENT_TYPES.forEach(function (t) {
      G.ENTBEHAVE[t] = function (e) {
        e.nograv = true;
        G.updateEntity(e);
        if (e.gone && !e.dead) { e.dead = true; e.deadTimer = 1; }
      };
    });
  }
  if (typeof G.spawnEnemiesNear === 'function') {
    var origStep = G.step;
    G.step = function () {
      if (typeof G.spawnEnemiesNear === 'function' && G.cam)
        G.spawnEnemiesNear(typeof G.cam.x === 'number' ? G.cam.x : (G.camX || 0));
      origStep();
    };
  }
  if (typeof G.resetEnemies === 'function') {
    G.onRespawn = function () { G.resetEnemies(); };
  }

  /* entities.js owns playerPowerup but never resizes the hitbox for big;
     patch the mushroom path and implement the grow pause it expects. */
  if (typeof G.playerPowerup === 'function') {
    var origPU = G.playerPowerup;
    G.playerPowerup = function (kind) {
      var p = G.player, wasBig = p && p.big;
      origPU(kind);
      if (kind === 'mushroom' && p && p.big && !wasBig) {
        p.y -= (28 - 15); p.w = 12; p.h = 28; p.growT = 36;
      }
    };
    var origStep2 = G.step;
    G.step = function () {
      if (G.powerPause > 0) {
        G.powerPause--;
        if (G.powerPause === 0 && G.player && G.player.state === 'grow') G.player.state = 'idle';
        return; /* SMB-style freeze during grow/shrink anim */
      }
      origStep2();
    };
  }

  function startGame(){
    G.state = 'play';
  }

  function pickChar(name){
    G.selectChar(name);
    startGame();
  }

  window.addEventListener('keydown', function(e){
    if (G.state === 'title'){
      var k = (e.key || '').toLowerCase();
      if (k === 'l') pickChar('lucia'); else if (k === 'j' || k === 'enter' || k === ' ') { pickChar('jason'); if(k===' ') e.preventDefault(); }
      else startGame();
    }
  }, true);
  // tap/click on canvas: first tap starts (character = Jason), or tap J/L area later
  window.addEventListener('pointerdown', function(ev){
    if (G.state === 'title'){
      // bottom-left third of screen picks Lucia, rest Jason
      var lucia = (ev.clientX < window.innerWidth / 3) && (ev.clientY > window.innerHeight * 0.55);
      pickChar(lucia ? 'lucia' : 'jason');
    }
  });

  var acc = 0, last = performance.now(), STEP = 1000 / 60, lastFrame = 0;
  function tick(now){
    lastFrame = Date.now();
    acc += Math.min(now - last, 100); last = now;
    var n = 0;
    while (acc >= STEP && n < 3){
      G.step(); /* engine branches internally by state (play/dead/win) */
      acc -= STEP; n++;
    }
    try { if (G.FX && G.FX.update) G.FX.update(STEP / 1000); } catch (e) {}
    drawBG((G.cam && typeof G.cam.x === 'number') ? G.cam.x : (G.camX || 0));
    try { G.draw(ctx); } catch (e) { /* never let a draw error kill the loop */ }
    try { if (G.FX && G.FX.drawOver) G.FX.drawOver(ctx, (G.cam && typeof G.cam.x === 'number') ? G.cam.x : (G.camX || 0)); } catch (e) {}
    compositeStage(); /* child E: letterbox ambience + buffer blit + neon frame into #stage */
  }
  function loop(now){ requestAnimationFrame(loop); tick(now); }
  requestAnimationFrame(loop);
  /* rAF is suspended in hidden/background tabs — keep the game clock alive */
  setInterval(function () {
    if (Date.now() - lastFrame > 250) tick(performance.now());
  }, 1000 / 60);
})();
