/* px-fx.js — child D: pooled particle + lighting FX layer ("VICE NEON" look).
 * Standalone classic <script> IIFE; exports ONLY window.G.FX.
 * Contract (LOOK.md): G.FX.init() once; G.FX.update(dt) + G.FX.drawOver(ctx, camX)
 * called from the main loop; plus G.FX.burst(x, y, kind, count) for manual use.
 * Scan-based triggers diff a per-frame snapshot of G.ents / G.tiles bumpT —
 * no engine, entity, render or level edits. Seeded rng (no Math.random),
 * fixed ~200-particle pool, zero steady-state allocations, whole-px drawing,
 * additive 'lighter' glow via pre-rendered radial-gradient sprites.
 */
(function () {
  'use strict';

  var G = (typeof window !== 'undefined' && window.G) ? window.G
        : (typeof G !== 'undefined' ? G : null);
  if (!G) { if (typeof window !== 'undefined') window.G = {}; G = window.G; }

  /* ---------------- constants ---------------- */
  var POOL = 200;          /* event particle pool        */
  var AMB  = 24;           /* always-on drifting dust    */
  var STREAKS = 3;         /* car-light streak slots     */
  var SNAP = 80;           /* snapshot slots per buffer  */
  var TAU = Math.PI * 2;

  /* neon palette (LOOK.md): pink #ff2e88, cyan #2de2e6, amber #ffb703, white-hot */
  var C_PINK = 0, C_CYAN = 1, C_AMB = 2, C_WHITE = 3;
  var RGB = [
    [255, 46, 136],
    [45, 226, 230],
    [255, 183, 3],
    [255, 245, 235]
  ];

  /* particle kinds */
  var K_SPARK = 0, K_FLASH = 1, K_DUST = 2, K_MOTE = 3;

  /* ---------------- seeded rng (mulberry32) ---------------- */
  var _seed = 0x1a2b3c4d;
  function rng() {
    _seed = (_seed + 0x6D2B79F5) | 0;
    var t = Math.imul(_seed ^ (_seed >>> 15), 1 | _seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rr(a, b) { return a + rng() * (b - a); }
  function pick3(i) { return i % 3; }

  /* ---------------- particle pool (pre-allocated) ---------------- */
  var pool = new Array(POOL);
  var cursor = 0;
  for (var pi = 0; pi < POOL; pi++) {
    pool[pi] = {
      active: 0, scr: 0, kind: K_SPARK,
      x: 0, y: 0, vx: 0, vy: 0, grav: 0, drag: 1,
      life: 0, maxLife: 1, size: 2, a0: 1, c: C_WHITE
    };
  }

  function spawn() {
    /* round-robin scan for a free slot; steal when full (never allocates) */
    for (var k = 0; k < POOL; k++) {
      cursor = (cursor + 1) % POOL;
      if (!pool[cursor].active) {
        var p = pool[cursor];
        p.active = 1; p.scr = 0; p.kind = K_SPARK;
        p.vx = 0; p.vy = 0; p.grav = 0; p.drag = 1;
        p.a0 = 1; p.c = C_WHITE; p.size = 2;
        return p;
      }
    }
    var q = pool[cursor];
    cursor = (cursor + 1) % POOL;
    q.active = 1; q.scr = 0; q.kind = K_SPARK;
    q.vx = 0; q.vy = 0; q.grav = 0; q.drag = 1;
    q.a0 = 1; q.c = C_WHITE; q.size = 2;
    return q;
  }

  /* ---------------- ambient dust (screen-space, recycled in place) ------- */
  var amb = new Array(AMB);
  for (var ai = 0; ai < AMB; ai++) {
    amb[ai] = {
      x: 0, baseY: 0, y: 0, vx: 0, ph: 0, sp: 0,
      sz: 2, c: C_AMB, a: 0.15, tw: 0
    };
  }
  function ambInitOne(d, anywhere) {
    d.x = anywhere ? rr(0, 256) : rr(-8, 264);
    d.baseY = rr(168, 236);            /* lower lamp-lit band */
    d.y = d.baseY;
    d.vx = rr(0.04, 0.22) * (rng() < 0.5 ? -1 : 1);
    d.ph = rr(0, TAU);
    d.sp = rr(0.02, 0.06);
    d.sz = rr(2, 4.2);
    var t = pick3((d.ph * 100) | 0);
    d.c = t;                            /* pink / cyan / amber bokeh */
    d.a = rr(0.08, 0.2);
    d.tw = rr(0.6, 1.4);
  }

  /* ---------------- car-light streaks (screen-space slots) -------------- */
  var streaks = new Array(STREAKS);
  for (var si = 0; si < STREAKS; si++) {
    streaks[si] = { on: 0, x: 0, y: 0, vx: 0, len: 32, c: C_PINK, a: 0.35 };
  }
  var streakT = 90;                     /* frames until next streak */

  /* ---------------- snapshot buffers (ents diff, zero-alloc) ------------ */
  function mkSnap() {
    var slots = new Array(SNAP);
    for (var i = 0; i < SNAP; i++) {
      slots[i] = { e: null, x: 0, y: 0, w: 0, h: 0, type: '', state: '', dead: false };
    }
    return { slots: slots, n: 0 };
  }
  var snapA = mkSnap(), snapB = mkSnap();
  var snapCur = snapA, snapOld = snapB;

  function findSlot(snap, e) {
    var s = snap.slots;
    for (var i = 0; i < snap.n; i++) if (s[i].e === e) return i;
    return -1;
  }

  /* ---------------- tile bumpT snapshot --------------------------------- */
  var bumpSnap = null;         /* Int8Array rows*cols */
  var bumpRows = 0, bumpCols = 0, lastTiles = null;

  /* ---------------- misc state ------------------------------------------ */
  var inited = 0;
  var timeF = 0;               /* frames elapsed (for bob/twinkle phases) */
  var trailT = 0, trailC = 0;
  var spr = [null, null, null, null];  /* pre-rendered glow sprites */
  var sprStreak = [null, null, null];  /* pre-rendered streak sprites */
  var EMPTY = [];

  /* ---------------- sprite pre-render (init only) ----------------------- */
  function mkCanvas(w, h) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function rgba(c, a) { var r = RGB[c]; return 'rgba(' + r[0] + ',' + r[1] + ',' + r[2] + ',' + a + ')'; }

  function buildSprites() {
    for (var i = 0; i < 4; i++) {
      var c = mkCanvas(16, 16);
      if (!c) continue;
      var g = c.getContext('2d');
      var rg = g.createRadialGradient(8, 8, 0, 8, 8, 8);
      rg.addColorStop(0, 'rgba(255,255,255,0.95)');
      rg.addColorStop(0.25, rgba(i, 0.9));
      rg.addColorStop(0.6, rgba(i, 0.35));
      rg.addColorStop(1, rgba(i, 0));
      g.fillStyle = rg;
      g.fillRect(0, 0, 16, 16);
      spr[i] = c;
    }
    for (var s = 0; s < 3; s++) {
      var ci = s === 0 ? C_PINK : (s === 1 ? C_AMB : C_CYAN);
      var c2 = mkCanvas(64, 4);
      if (!c2) continue;
      var g2 = c2.getContext('2d');
      var lg = g2.createLinearGradient(0, 0, 64, 0);
      lg.addColorStop(0, rgba(ci, 0));
      lg.addColorStop(0.5, rgba(ci, 0.85));
      lg.addColorStop(1, rgba(ci, 0));
      g2.fillStyle = lg;
      g2.fillRect(0, 0, 64, 4);
      /* soften top/bottom edges */
      g2.globalCompositeOperation = 'destination-in';
      var vg = g2.createLinearGradient(0, 0, 0, 4);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(0.5, 'rgba(0,0,0,1)');
      vg.addColorStop(1, 'rgba(0,0,0,0)');
      g2.fillStyle = vg;
      g2.fillRect(0, 0, 64, 4);
      sprStreak[s] = c2;
    }
  }

  /* ---------------- emitters (all write into pooled slots) -------------- */
  function flashAt(x, y, c, sz, life, a0) {
    var p = spawn();
    p.kind = K_FLASH; p.x = x; p.y = y; p.c = c;
    p.size = sz; p.life = p.maxLife = life; p.a0 = a0;
  }

  function sparkBurst(x, y, n) {
    /* neon pink/cyan spark burst — hostile death */
    flashAt(x, y, C_WHITE, 6, 6, 0.85);
    for (var i = 0; i < n; i++) {
      var p = spawn();
      var a = (i / n) * TAU + rr(-0.3, 0.3);
      var sp = rr(0.8, 2.2);
      p.kind = K_SPARK;
      p.x = x; p.y = y;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp - 0.3;
      p.grav = 0.03; p.drag = 0.9;
      p.life = p.maxLife = rr(16, 26);
      p.size = rr(1.6, 3);
      p.a0 = 0.95;
      p.c = (i & 1) ? C_CYAN : C_PINK;
    }
  }

  function dustAt(x, y, n) {
    /* stomp dust puff — soft pale motes drifting up/out */
    for (var i = 0; i < n; i++) {
      var p = spawn();
      p.kind = K_DUST;
      p.x = x + rr(-3, 3); p.y = y + rr(-2, 1);
      p.vx = rr(-0.9, 0.9);
      p.vy = rr(-0.7, -0.15);
      p.grav = 0.02; p.drag = 0.92;
      p.life = p.maxLife = rr(18, 26);
      p.size = rr(2.5, 4);
      p.a0 = rr(0.22, 0.38);
      p.c = C_WHITE;
    }
  }

  function chipAt(x, y, n, ch) {
    /* tile-bump chips — color follows block kind */
    var c = (ch === 'B') ? C_PINK : (ch === '?' ? C_AMB : C_CYAN);
    for (var i = 0; i < n; i++) {
      var p = spawn();
      p.kind = K_SPARK;
      p.x = x + rr(-4, 4); p.y = y;
      p.vx = rr(-1.1, 1.1);
      p.vy = rr(-2.2, -1);
      p.grav = 0.18; p.drag = 0.99;
      p.life = p.maxLife = rr(20, 30);
      p.size = rr(1.2, 2.2);
      p.a0 = 0.9;
      p.c = (rng() < 0.7) ? c : C_WHITE;
    }
  }

  function moteAt(x, y, n, c) {
    /* rising glow motes — item pickup / spawn shimmer */
    for (var i = 0; i < n; i++) {
      var p = spawn();
      p.kind = K_MOTE;
      p.x = x + rr(-3, 3); p.y = y + rr(-2, 2);
      p.vx = rr(-0.25, 0.25);
      p.vy = rr(-1, -0.45);
      p.grav = 0; p.drag = 0.995;
      p.life = p.maxLife = rr(30, 46);
      p.size = rr(1.8, 3);
      p.a0 = 0.8;
      p.c = c;
    }
  }

  function itemColor(type) {
    if (type === 'gunpower') return C_AMB;
    if (type === 'mushroom') return C_PINK;
    if (type === 'star') return C_CYAN;
    return C_AMB; /* coinpop etc. */
  }

  function muzzleAt(e) {
    /* bullet appeared -> flash + tail sparks behind the bullet */
    var dir = (e.dir >= 0) ? 1 : -1;
    var tx = e.x + (dir > 0 ? -1 : e.w + 1);
    var ty = e.y + e.h * 0.5;
    flashAt(tx, ty, C_WHITE, 5, 5, 0.95);
    for (var i = 0; i < 3; i++) {
      var p = spawn();
      p.kind = K_SPARK;
      p.x = tx; p.y = ty;
      p.vx = -dir * rr(0.5, 1.5);
      p.vy = rr(-0.6, 0.6);
      p.grav = 0.04; p.drag = 0.88;
      p.life = p.maxLife = rr(8, 14);
      p.size = rr(1.4, 2.4);
      p.a0 = 0.9;
      p.c = (i === 0) ? C_AMB : ((i === 1) ? C_PINK : C_WHITE);
    }
  }

  function starSparkle(p) {
    /* star power sparkle trail */
    var q = spawn();
    q.kind = K_MOTE;
    q.x = p.x + p.w * 0.5 + rr(-4, 4);
    q.y = p.y + rr(1, p.h - 1);
    q.vx = rr(-0.2, 0.2) - (p.vx || 0) * 0.08;
    q.vy = rr(-0.5, -0.15);
    q.grav = 0; q.drag = 0.98;
    q.life = q.maxLife = rr(16, 26);
    q.size = rr(1.2, 2.4);
    q.a0 = 0.85;
    trailC = (trailC + 1) % 3;
    q.c = trailC; /* pink / cyan / white cycle */
  }

  function spawnStreak() {
    for (var i = 0; i < STREAKS; i++) {
      var s = streaks[i];
      if (s.on) continue;
      var dir = (rng() < 0.5) ? 1 : -1;
      s.on = 1;
      s.x = dir > 0 ? -64 : 320;
      s.y = rr(118, 178);               /* far background band */
      s.vx = dir * rr(2.2, 4.8);
      s.len = rr(26, 52);
      s.c = (rng() * 3) | 0;            /* pink / amber / cyan */
      s.a = rr(0.28, 0.45);
      return;
    }
  }

  /* ---------------- entity classification ------------------------------- */
  function isHostile(e) {
    return e.type === 'cop' || e.type === 'swat' || e.type === 'shell' || e.enemy === true;
  }
  function isItem(e) {
    return e.type === 'mushroom' || e.type === 'gunpower' ||
           e.type === 'star' || e.type === 'coinpop';
  }
  function nearPlayer(e) {
    var p = G.player;
    if (!p) return false;
    var dx = (e.x + e.w * 0.5) - (p.x + p.w * 0.5);
    var dy = (e.y + e.h * 0.5) - (p.y + p.h * 0.5);
    return dx * dx + dy * dy < 64 * 64;
  }
  function inView(x) {
    var camX = (G.cam && typeof G.cam.x === 'number') ? G.cam.x : 0;
    return x > camX - 48 && x < camX + 304;
  }

  /* ---------------- scan: ents diff -------------------------------------- */
  function scanEnts() {
    var ents = G.ents || EMPTY;
    /* swap buffers */
    snapOld = snapCur;
    snapCur = (snapCur === snapA) ? snapB : snapA;
    snapCur.n = 0;

    var i, e, slot;
    for (i = 0; i < ents.length && snapCur.n < SNAP; i++) {
      e = ents[i];
      if (e === G.player || !e) continue;
      slot = snapCur.slots[snapCur.n];
      slot.e = e;
      slot.x = e.x; slot.y = e.y; slot.w = e.w; slot.h = e.h;
      slot.type = e.type || '';
      slot.state = e.state || '';
      slot.dead = !!e.dead;
      snapCur.n++;

      var prev = findSlot(snapOld, e);
      if (prev < 0) {
        /* new entity this frame */
        if (e.type === 'bullet') muzzleAt(e);
        else if (isItem(e) && nearPlayer(e)) moteAt(e.x + e.w * 0.5, e.y + e.h * 0.5, 5, itemColor(e.type));
      } else {
        var os = snapOld.slots[prev];
        if (e.state === 'squash' && os.state !== 'squash') {
          dustAt(e.x + e.w * 0.5, e.y + e.h - 2, 6);   /* stomp -> dust puff */
        } else if (e.state === 'shell' && os.state === 'walk' && isHostile(e)) {
          dustAt(e.x + e.w * 0.5, e.y + e.h - 2, 4);   /* swat stomped into shell */
        } else if (e.dead && !os.dead && isHostile(e) && e.state !== 'squash') {
          if (inView(e.x)) sparkBurst(e.x + e.w * 0.5, e.y + e.h * 0.5, 10);
        }
      }
    }

    /* hostiles that died AND were spliced within the same frame window */
    for (i = 0; i < snapOld.n; i++) {
      slot = snapOld.slots[i];
      if (!slot.e || !slot.dead || slot.state === 'squash') continue;
      if (!isHostile(slot.e)) continue;
      if (findSlot(snapCur, slot.e) >= 0) continue;
      if (inView(slot.x)) sparkBurst(slot.x + slot.w * 0.5, slot.y + slot.h * 0.5, 10);
    }
  }

  /* ---------------- scan: tile bumpT 10->9 ------------------------------- */
  function scanTiles() {
    var T = G.tiles;
    if (!T || !T.length || !T[0]) return;
    var rows = T.length, cols = T[0].length;
    if (T !== lastTiles || rows !== bumpRows || cols !== bumpCols || !bumpSnap) {
      bumpSnap = new Int8Array(rows * cols);
      bumpRows = rows; bumpCols = cols; lastTiles = T;
      /* resync: treat current bumpT as baseline (level load / respawn) */
      for (var r0 = 0; r0 < rows; r0++) {
        for (var c0 = 0; c0 < cols; c0++) {
          var t0 = T[r0][c0];
          bumpSnap[r0 * cols + c0] = t0 ? (t0.bumpT | 0) : 0;
        }
      }
      return;
    }
    for (var r = 0; r < rows; r++) {
      var row = T[r];
      var base = r * cols;
      for (var c = 0; c < cols; c++) {
        var t = row[c];
        if (!t) continue;
        var cur = t.bumpT | 0;
        var idx = base + c;
        var pv = bumpSnap[idx];
        if (cur !== pv) {
          /* a fresh bump sets bumpT=10; any drop from >=9 is that frame */
          if (pv >= 9 && cur < pv) {
            chipAt(c * 16 + 8, r * 16 + 3, 4, t.ch);
          }
          bumpSnap[idx] = cur;
        }
      }
    }
  }

  /* ---------------- ambience --------------------------------------------- */
  function updateAmbience(f) {
    var i, d;
    for (i = 0; i < AMB; i++) {
      d = amb[i];
      d.x += d.vx * f;
      if (d.x < -10) d.x += 276;
      else if (d.x > 266) d.x -= 276;
      d.y = d.baseY + Math.sin(timeF * d.sp + d.ph) * 2.5;
    }
    /* car-light streaks */
    streakT -= f;
    if (streakT <= 0) {
      spawnStreak();
      streakT = rr(100, 300);           /* ~1.7-5s at 60fps */
    }
    for (i = 0; i < STREAKS; i++) {
      var s = streaks[i];
      if (!s.on) continue;
      s.x += s.vx * f;
      if ((s.vx > 0 && s.x > 324) || (s.vx < 0 && s.x < -68)) s.on = 0;
    }
  }

  /* ---------------- particle integration --------------------------------- */
  function updatePool(f) {
    for (var i = 0; i < POOL; i++) {
      var p = pool[i];
      if (!p.active) continue;
      p.life -= f;
      if (p.life <= 0) { p.active = 0; continue; }
      p.vy += p.grav * f;
      if (p.drag < 1) {
        var k = 1 - (1 - p.drag) * f;
        if (k < 0) k = 0;
        p.vx *= k; p.vy *= k;
      }
      p.x += p.vx * f;
      p.y += p.vy * f;
    }
  }

  /* ---------------- drawing ---------------------------------------------- */
  function alphaOf(p) {
    var t = p.life / p.maxLife;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    switch (p.kind) {
      case K_FLASH: return p.a0 * t;
      case K_DUST:  return p.a0 * Math.sin(Math.PI * t);
      case K_MOTE:  return p.a0 * Math.sin(Math.PI * t);
      default:      return p.a0 * t;
    }
  }

  function drawGlow(ctx, c, sx, sy, sz, a) {
    var img = spr[c];
    if (!img) { /* fallback if canvas unavailable */
      ctx.globalAlpha = a;
      ctx.fillStyle = rgba(c, 1);
      ctx.fillRect(sx - sz, sy - sz, sz * 2, sz * 2);
      return;
    }
    ctx.globalAlpha = a;
    ctx.drawImage(img, sx - sz, sy - sz, sz * 2, sz * 2);
  }

  function drawOver(ctx, camX) {
    if (!ctx || !inited) return;
    if (typeof camX !== 'number') camX = (G.cam && G.cam.x) || 0;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    /* car-light streaks (far background, drawn first) */
    var i, s, d, p, a, sx, sy;
    for (i = 0; i < STREAKS; i++) {
      s = streaks[i];
      if (!s.on) continue;
      var img = sprStreak[s.c];
      a = s.a;
      /* fade in/out near screen edges */
      if (s.x < 8) a *= Math.max(0, s.x / 8);
      else if (s.x + s.len > 248) a *= Math.max(0, (256 - s.x - s.len) / 8);
      if (a <= 0.01) continue;
      ctx.globalAlpha = a;
      if (img) ctx.drawImage(img, s.x | 0, s.y | 0, s.len, 4);
      else { ctx.fillStyle = rgba(s.c, 1); ctx.fillRect(s.x | 0, s.y | 0, s.len, 2); }
    }

    /* ambient bokeh/dust in the lower lamp-lit band */
    for (i = 0; i < AMB; i++) {
      d = amb[i];
      a = d.a * d.tw * (0.6 + 0.4 * Math.sin(timeF * 0.05 + d.ph));
      if (a <= 0.01) continue;
      drawGlow(ctx, d.c, d.x | 0, d.y | 0, d.sz, a > 1 ? 1 : a);
    }

    /* event particles */
    for (i = 0; i < POOL; i++) {
      p = pool[i];
      if (!p.active) continue;
      sx = p.scr ? (p.x | 0) : ((p.x - camX) | 0);
      sy = p.y | 0;
      if (sx < -16 || sx > 272 || sy < -16 || sy > 256) continue;
      a = alphaOf(p);
      if (a <= 0.01) continue;
      drawGlow(ctx, p.c, sx, sy, p.size, a);
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* ---------------- public API -------------------------------------------- */
  function init() {
    if (inited) return;
    inited = 1;
    buildSprites();
    for (var i = 0; i < AMB; i++) ambInitOne(amb[i], true);
    for (var j = 0; j < POOL; j++) pool[j].active = 0;
    snapA.n = 0; snapB.n = 0;
    snapCur = snapA; snapOld = snapB;
    bumpSnap = null; lastTiles = null;
    timeF = 0; trailT = 0; streakT = 90;
    _seed = 0x1a2b3c4d;                 /* deterministic per init */
  }

  function update(dt) {
    if (!inited) init();
    if (typeof dt !== 'number' || dt <= 0) dt = 1 / 60;
    else if (dt > 2) dt /= 1000;        /* defensive: ms instead of seconds */
    var f = dt * 60;                    /* frame units @60fps */
    if (f > 4) f = 4; else if (f < 0.1) f = 0.1;
    timeF += f;

    scanEnts();
    scanTiles();

    /* star power sparkle trail */
    var p = G.player;
    if (p && p.star > 0 && G.state !== 'dead') {
      trailT += f;
      while (trailT >= 3) {
        trailT -= 3;
        starSparkle(p);
      }
    } else {
      trailT = 0;
    }

    updateAmbience(f);
    updatePool(f);
  }

  function burst(x, y, kind, count) {
    if (!inited) init();
    if (typeof x !== 'number' || typeof y !== 'number') return;
    var n = (typeof count === 'number' && count > 0) ? Math.min(count | 0, 24) : 10;
    switch (kind) {
      case 'dust':  dustAt(x, y, n); break;
      case 'chip':  chipAt(x, y, n, 'B'); break;
      case 'mote':  moteAt(x, y, n, C_AMB); break;
      case 'flash': flashAt(x, y, C_WHITE, 6, 6, 0.9); break;
      case 'muzzle':
        flashAt(x, y, C_WHITE, 5, 5, 0.95);
        for (var i = 0; i < 3; i++) {
          var p = spawn();
          p.kind = K_SPARK;
          p.x = x; p.y = y;
          p.vx = rr(-1.4, 1.4); p.vy = rr(-0.6, 0.6);
          p.grav = 0.04; p.drag = 0.88;
          p.life = p.maxLife = rr(8, 14);
          p.size = rr(1.4, 2.4); p.a0 = 0.9;
          p.c = (i === 0) ? C_AMB : C_WHITE;
        }
        break;
      case 'streak': spawnStreak(); break;
      default: sparkBurst(x, y, n); break;   /* 'spark' / 'burst' */
    }
  }

  G.FX = {
    init: init,
    update: update,
    drawOver: drawOver,
    burst: burst
  };
})();