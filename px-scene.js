/* ============================================================================
 * px-scene.js — "VICE NIGHT" background world for Jason & Lucia: Vice Streets
 * ----------------------------------------------------------------------------
 * LOOK.md contract: single classic script (no import/export, no type=module),
 * loaded with a plain <script> tag behind the transparent #game canvas.
 * API:  G.PXS.init(canvas)        — build all precomputed buffers (once)
 *       G.PXS.draw(camX, tSec)    — pure function of (camX, t): one frame
 *
 * Implementation: 2D-canvas fallback (explicitly allowed by LOOK.md) compositing
 * pre-rendered offscreen planes; per-frame work is drawImage + light pulses.
 * Deterministic: mulberry32 seeded RNG only, no Math.random anywhere.
 * Parallax: far 0.25 / mid 0.50 / near 0.75 / palms+lamps ~0.9, sun 0.05.
 * ==========================================================================*/
(function (root) {
  'use strict';

  var G = root.G || (root.G = {});

  /* ---------------------------------------------------------------- consts */
  var W = 256, H = 240;          // internal resolution (LOOK.md)
  var HORIZON = 176;             // sky meets ground haze
  var GROUND_LINE = 180;         // base of skyline planes
  var STREET_Y = 204;            // top of wet asphalt band

  var PAL = {
    skyTop:   '#1a0b3d',
    skyMid:   '#4a1560',
    skyLow:   '#8a1e6e',
    skyPink:  '#e0447e',
    horizon:  '#ff5e8a',
    farGround:'#241436',
    deepGround:'#151029',
    sunCore:  '#ffd23f',
    sunEdge:  '#ff7a4d',
    sunPink:  '#ff2e88',
    far:      '#2a1440',
    farWin:   '#4a2a6a',
    mid:      '#3d1e5c',
    midTrim:  '#5a2f80',
    near:     '#55246e',
    nearTrim: '#6f3791',
    palm:     '#14092b',
    pink:     '#ff2e88',
    cyan:     '#2de2e6',
    amber:    '#ffb703',
    winWarm:  '#ffd23f',
    lampPost: '#14092b',
    haze:     'rgba(224,68,126,0.30)'
  };

  /* ------------------------------------------------------------- seeded rng */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function wrap(x, m) { x %= m; return x < 0 ? x + m : x; }
  function lerpC(c1, c2, k) {
    var a = parseInt(c1.slice(1), 16), b = parseInt(c2.slice(1), 16);
    var r = Math.round(((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * k);
    var g = Math.round(((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * k);
    var bl = Math.round((a & 255) + ((b & 255) - (a & 255)) * k);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }

  function mkCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  /* ------------------------------------------------------------ sprite bakers */
  function glowSprite(color, size) {
    var c = mkCanvas(size, size), x = c.getContext('2d');
    var g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, color);
    g.addColorStop(0.35, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.globalAlpha = 0.55;
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    return c;
  }

  function poolSprite() {
    var c = mkCanvas(96, 48), x = c.getContext('2d');
    var g = x.createRadialGradient(48, 24, 2, 48, 24, 46);
    g.addColorStop(0, 'rgba(255,190,220,0.85)');
    g.addColorStop(0.4, 'rgba(255,120,180,0.45)');
    g.addColorStop(1, 'rgba(255,46,136,0)');
    x.fillStyle = g;
    x.save();
    x.translate(48, 24); x.scale(1, 0.5); x.translate(-48, -24);
    x.beginPath(); x.arc(48, 24, 46, 0, Math.PI * 2); x.fill();
    x.restore();
    return c;
  }

  function streakSprite(color) {
    var c = mkCanvas(8, 32), x = c.getContext('2d');
    var g = x.createLinearGradient(0, 0, 0, 32);
    g.addColorStop(0, color);
    g.addColorStop(0.7, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.globalAlpha = 0.8;
    x.fillStyle = g;
    x.fillRect(2, 0, 4, 32);
    /* wet-asphalt breaks: darker horizontal cuts */
    x.globalCompositeOperation = 'destination-out';
    x.globalAlpha = 0.5;
    for (var yy = 4; yy < 32; yy += 6) x.fillRect(0, yy, 8, 1);
    return c;
  }

  function sunSprite() {
    var R = 34, S = R * 2 + 4;
    var c = mkCanvas(S, S), x = c.getContext('2d');
    var g = x.createLinearGradient(0, 2, 0, S - 2);
    g.addColorStop(0, PAL.sunCore);
    g.addColorStop(0.55, '#ffab4d');
    g.addColorStop(1, PAL.sunEdge);
    x.fillStyle = g;
    x.beginPath(); x.arc(S / 2, S / 2, R, 0, Math.PI * 2); x.fill();
    /* synthwave scanline slits — widen toward the bottom */
    x.globalCompositeOperation = 'destination-out';
    var gap = 1, yy = S / 2 + 3;
    while (yy < S) {
      x.fillRect(0, yy, S, gap);
      yy += gap + 3;
      gap += 0.9;
    }
    return c;
  }

  function skySprite() {
    var c = mkCanvas(W, H), x = c.getContext('2d');
    /* quantized dusk bands: violet -> pink toward the horizon */
    var stops = [PAL.skyTop, PAL.skyMid, PAL.skyLow, PAL.skyPink, PAL.horizon];
    var BANDS = 16;
    for (var i = 0; i < BANDS; i++) {
      var k0 = i / BANDS, k1 = (i + 1) / BANDS;
      var f = (i + 0.5) / BANDS * (stops.length - 1);
      var si = Math.min(stops.length - 2, Math.floor(f));
      var col = lerpC(stops[si], stops[si + 1], f - si);
      x.fillStyle = col;
      x.fillRect(0, Math.round(k0 * HORIZON), W, Math.round(k1 * HORIZON) - Math.round(k0 * HORIZON) + 1);
      /* 1px checkerboard dither at each band boundary to kill posterization */
      if (i > 0) {
        var by = Math.round(k0 * HORIZON);
        x.fillStyle = lerpC(stops[Math.max(0, si - 1)], stops[Math.min(stops.length - 1, si)], 0.5);
        for (var dx = (i % 2); dx < W; dx += 2) x.fillRect(dx, by, 1, 1);
      }
    }
    /* ground haze below horizon: far ground fading to deep street dark */
    var g = x.createLinearGradient(0, HORIZON, 0, H);
    g.addColorStop(0, PAL.farGround);
    g.addColorStop(0.45, '#1c1132');
    g.addColorStop(1, PAL.deepGround);
    x.fillStyle = g;
    x.fillRect(0, HORIZON, W, H - HORIZON);
    /* thin horizon glow line */
    x.fillStyle = 'rgba(255,94,138,0.55)';
    x.fillRect(0, HORIZON, W, 1);
    return c;
  }

  function hazeSprite() {
    var c = mkCanvas(W, 64), x = c.getContext('2d');
    /* smooth multi-stop haze — no hard band edges */
    var g = x.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(224,68,126,0)');
    g.addColorStop(0.3, 'rgba(216,80,140,0.10)');
    g.addColorStop(0.6, 'rgba(200,64,130,0.16)');
    g.addColorStop(0.85, 'rgba(160,44,116,0.20)');
    g.addColorStop(1, 'rgba(138,30,110,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, W, 64);
    return c;
  }

  /* ------------------------------------------------------------- plane bakers */
  function buildFarPlane(rnd) {
    var PW = 1024, PH = 88;
    var c = mkCanvas(PW, PH), x = c.getContext('2d');
    var bx = 0;
    while (bx < PW) {
      var bw = 16 + Math.floor(rnd() * 26);
      var bh = 18 + Math.floor(rnd() * 52);
      var top = PH - bh;
      x.fillStyle = PAL.far;
      x.fillRect(bx, top, bw, bh);
      if (rnd() < 0.3) { /* antenna */
        var ax = bx + Math.floor(bw / 2);
        x.fillRect(ax, top - 6 - Math.floor(rnd() * 8), 1, 10);
      }
      /* sparse dim windows */
      x.fillStyle = PAL.farWin;
      for (var wy = top + 3; wy < PH - 4; wy += 6) {
        for (var wx = bx + 2; wx < bx + bw - 2; wx += 5) {
          if (rnd() < 0.14) x.fillRect(wx, wy, 2, 2);
        }
      }
      bx += bw + 1 + Math.floor(rnd() * 5);
    }
    return { cv: c, factor: 0.25, y: GROUND_LINE - PH, signs: [] };
  }

  function buildMidPlane(rnd) {
    var PW = 1024, PH = 120;
    var c = mkCanvas(PW, PH), x = c.getContext('2d');
    var signs = [];
    var signColors = [PAL.pink, PAL.cyan, PAL.amber];
    var bx = 2;
    while (bx < PW - 20) {
      var bw = 22 + Math.floor(rnd() * 24);
      var bh = 34 + Math.floor(rnd() * 66);
      var top = PH - bh;
      x.fillStyle = PAL.mid;
      x.fillRect(bx, top, bw, bh);
      x.fillStyle = PAL.midTrim;
      x.fillRect(bx, top, bw, 1); /* roof lip */
      /* lit windows */
      for (var wy = top + 4; wy < PH - 5; wy += 7) {
        for (var wx = bx + 3; wx < bx + bw - 3; wx += 5) {
          var r = rnd();
          if (r < 0.14) x.fillStyle = PAL.winWarm;
          else if (r < 0.20) x.fillStyle = PAL.cyan;
          else if (r < 0.24) x.fillStyle = PAL.pink;
          else continue;
          x.globalAlpha = 0.75;
          x.fillRect(wx, wy, 2, 3);
          x.globalAlpha = 1;
        }
      }
      /* neon sign on taller buildings — baked glow + recorded for pulse */
      if (bh > 56 && rnd() < 0.72) {
        var col = signColors[Math.floor(rnd() * signColors.length)];
        var vertical = rnd() < 0.5;
        var sw = vertical ? 5 : 10 + Math.floor(rnd() * 8);
        var sh = vertical ? 12 + Math.floor(rnd() * 12) : 5;
        var sx = bx + 3 + Math.floor(rnd() * Math.max(1, bw - sw - 6));
        var sy = top + 5 + Math.floor(rnd() * Math.max(1, bh - sh - 12));
        x.save();
        x.shadowColor = col; x.shadowBlur = 6;
        x.strokeStyle = col; x.lineWidth = 1;
        x.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
        x.fillStyle = col;
        /* glyph dashes inside the tube */
        if (vertical) {
          for (var gy = sy + 2; gy < sy + sh - 2; gy += 4) x.fillRect(sx + 1.5, gy, sw - 3, 2);
        } else {
          for (var gx = sx + 2; gx < sx + sw - 2; gx += 4) x.fillRect(gx, sy + 1.5, 2, sh - 3);
        }
        x.restore();
        signs.push({ x: sx, y: sy, w: sw, h: sh, color: col, phase: rnd() * 6.28 });
      }
      bx += bw + 2 + Math.floor(rnd() * 8);
    }
    return { cv: c, factor: 0.5, y: GROUND_LINE - PH, signs: signs };
  }

  function buildNearPlane(rnd) {
    var PW = 1024, PH = 150;
    var c = mkCanvas(PW, PH), x = c.getContext('2d');
    var bx = 0;
    while (bx < PW - 24) {
      var bw = 30 + Math.floor(rnd() * 26);
      var bh = 44 + Math.floor(rnd() * 84);
      var top = PH - bh;
      var trim = rnd() < 0.5 ? PAL.cyan : PAL.pink;
      /* art-deco setback: main block + narrower upper step */
      x.fillStyle = PAL.near;
      x.fillRect(bx, top + 10, bw, bh - 10);
      x.fillRect(bx + 4, top, bw - 8, 12);
      /* vertical fins */
      x.fillStyle = PAL.nearTrim;
      for (var fx = bx + 3; fx < bx + bw - 2; fx += 6) x.fillRect(fx, top + 12, 1, bh - 12);
      /* rooftop neon trim line with baked glow */
      x.save();
      x.shadowColor = trim; x.shadowBlur = 4;
      x.fillStyle = trim;
      x.fillRect(bx + 4, top, bw - 8, 1);
      x.fillRect(bx + 3, top + 10, bw - 6, 1);
      x.restore();
      /* window bands */
      x.fillStyle = 'rgba(255,210,63,0.5)';
      for (var wy = top + 16; wy < PH - 8; wy += 9) {
        if (rnd() < 0.7) x.fillRect(bx + 4, wy, bw - 8, 1);
      }
      bx += bw + 2 + Math.floor(rnd() * 6);
    }
    return { cv: c, factor: 0.75, y: GROUND_LINE - PH, signs: [] };
  }

  /* ------------------------------------------------------------------- state */
  var S = null;

  function init(canvas) {
    if (!canvas) return false;
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    var ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.imageSmoothingEnabled = false;

    var rnd = mulberry32(0x5EED1988); /* fixed seed — deterministic world */

    /* stars */
    var stars = [];
    for (var i = 0; i < 42; i++) {
      stars.push({
        x: Math.floor(rnd() * W),
        y: Math.floor(rnd() * (HORIZON - 70)),
        ph: rnd() * 6.28,
        sp: 0.6 + rnd() * 1.8
      });
    }

    /* palms (period-wrapped world positions) */
    var PALM_P = 384;
    var palms = [];
    var px = 12;
    while (px < PALM_P) {
      palms.push({
        x: px,
        h: 44 + rnd() * 22,
        lean: (rnd() - 0.5) * 10,
        fronds: 6 + Math.floor(rnd() * 3),
        frondLen: 13 + rnd() * 6,
        phase: rnd() * 6.28
      });
      px += 52 + rnd() * 46;
    }

    /* street lamps */
    var LAMP_P = 432;
    var lamps = [];
    var lx = 10;
    while (lx < LAMP_P) {
      lamps.push({
        x: lx,
        phase: rnd() * 6.28,
        tint: (lamps.length % 2 === 0) ? PAL.pink : PAL.cyan
      });
      lx += 92 + rnd() * 36;
    }

    /* wet-street shimmer dashes */
    var shimmers = [];
    for (var s = 0; s < 14; s++) {
      shimmers.push({ x: rnd() * 384, y: STREET_Y + 6 + rnd() * 26, w: 4 + rnd() * 9, ph: rnd() * 6.28 });
    }

    S = {
      ctx: ctx,
      sky: skySprite(),
      haze: hazeSprite(),
      sun: sunSprite(),
      sunGlow: glowSprite('rgba(255,122,77,0.9)', 120),
      pool: poolSprite(),
      lampGlow: glowSprite('rgba(255,210,63,0.9)', 40),
      streakPink: streakSprite('rgba(255,46,136,0.9)'),
      streakCyan: streakSprite('rgba(45,226,230,0.9)'),
      planes: [buildFarPlane(rnd), buildMidPlane(rnd), buildNearPlane(rnd)],
      stars: stars,
      palms: palms, palmP: PALM_P,
      lamps: lamps, lampP: LAMP_P,
      shimmers: shimmers
    };
    return true;
  }

  /* ------------------------------------------------------------ draw helpers */
  function drawPlane(x, p, camX) {
    var scroll = wrap(-camX * p.factor, p.cv.width);
    var y0 = p.y;
    x.drawImage(p.cv, scroll - p.cv.width, y0);
    x.drawImage(p.cv, scroll, y0);
    if (scroll + p.cv.width < W) x.drawImage(p.cv, scroll + p.cv.width, y0);
    return scroll;
  }

  function drawPalm(x, p, sx, t) {
    var baseY = 210;
    var sway = Math.sin(t * 1.1 + p.phase) * 0.055 + Math.sin(t * 0.37 + p.phase * 2.1) * 0.02;
    var topX = sx + p.lean + Math.sin(t * 0.9 + p.phase) * 1.4;
    var topY = baseY - p.h;
    x.strokeStyle = PAL.palm;
    x.lineCap = 'round';
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(sx, baseY);
    x.quadraticCurveTo(sx + p.lean * 0.4, baseY - p.h * 0.6, topX, topY);
    x.stroke();
    x.lineWidth = 2;
    var n = p.fronds;
    for (var i = 0; i < n; i++) {
      var a = -Math.PI * 0.92 + (i / (n - 1)) * Math.PI * 0.84 + sway * (i % 2 ? 1.5 : 1.1);
      var len = p.frondLen * (0.82 + 0.3 * Math.sin(i * 2.3 + p.phase));
      var ex = topX + Math.cos(a) * len;
      var ey = topY + Math.sin(a) * len * 0.72 + 4; /* droop */
      x.beginPath();
      x.moveTo(topX, topY);
      x.quadraticCurveTo(topX + Math.cos(a) * len * 0.55, topY + Math.sin(a) * len * 0.55 - 3, ex, ey);
      x.stroke();
    }
  }

  function drawLamp(x, L, sx, t) {
    var pulse = 0.5 + 0.5 * Math.sin(t * 1.6 + L.phase);
    /* light pool on wet asphalt */
    x.globalCompositeOperation = 'lighter';
    x.globalAlpha = 0.42 + 0.10 * pulse;
    x.drawImage(S.pool, sx - 32, STREET_Y + 2, 64, 18);
    /* head glow */
    x.globalAlpha = 0.6 + 0.25 * pulse;
    x.drawImage(S.lampGlow, sx - 20, 168, 40, 40);
    /* reflection streak on the wet street */
    x.globalAlpha = 0.30 + 0.22 * (0.5 + 0.5 * Math.sin(t * 2.3 + L.phase));
    x.drawImage(L.tint === PAL.pink ? S.streakPink : S.streakCyan, sx - 4, STREET_Y + 8, 8, 26);
    /* warm tint ON the asphalt surface within the pool radius (integration) */
    x.globalAlpha = 0.10 + 0.05 * pulse;
    x.fillStyle = L.tint === PAL.pink ? 'rgba(255,120,180,1)' : 'rgba(120,220,230,1)';
    x.fillRect(sx - 26, STREET_Y + 1, 52, 5);
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    /* post + arm + head (silhouette) */
    x.fillStyle = PAL.lampPost;
    x.fillRect(sx - 1, 182, 2, STREET_Y - 182 + 4);
    x.fillRect(sx - 4, 180, 8, 2);
    x.fillStyle = PAL.winWarm;
    x.fillRect(sx - 2, 177, 4, 3);
  }

  /* ------------------------------------------------------------------- draw */
  function draw(camX, t) {
    if (!S) {
      /* lazy init fallback if main.js somehow skipped init (never throws) */
      try {
        var cv0 = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('bg') : null;
        if (!cv0 || !init(cv0)) return;
      } catch (e) { return; }
    }
    var x = S.ctx;
    camX = +camX || 0;
    t = +t || 0;

    /* 1. sky + stars */
    x.drawImage(S.sky, 0, 0);
    for (var i = 0; i < S.stars.length; i++) {
      var st = S.stars[i];
      x.globalAlpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t * st.sp + st.ph));
      x.fillStyle = '#f8e8ff';
      x.fillRect(st.x, st.y, 1, 1);
    }
    x.globalAlpha = 1;

    /* 2. synthwave sun (slow parallax 0.05, wrapped) + glow + reflection */
    var sunX = wrap(190 - camX * 0.05, 300) - 10;
    var sunY = 142;
    x.globalCompositeOperation = 'lighter';
    x.globalAlpha = 0.5 + 0.08 * Math.sin(t * 0.9);
    x.drawImage(S.sunGlow, sunX - 60, sunY - 60);
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.drawImage(S.sun, sunX - 36, sunY - 36);
    /* reflection streak below the horizon under the sun */
    x.globalCompositeOperation = 'lighter';
    x.globalAlpha = 0.30 + 0.12 * Math.sin(t * 1.7);
    x.drawImage(S.streakPink, sunX - 13, HORIZON + 4, 26, 34);
    x.globalAlpha = 0.20 + 0.10 * Math.sin(t * 2.1 + 1.3);
    x.drawImage(S.streakCyan, sunX - 5, HORIZON + 10, 10, 26);
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;

    /* 3. far plane (0.25) + haze */
    drawPlane(x, S.planes[0], camX);
    x.globalAlpha = 0.45; x.drawImage(S.haze, 0, 128); x.globalAlpha = 1;

    /* 4. mid plane (0.5) + sign pulses + cheap additive bloom pass */
    var mid = S.planes[1];
    var scrollMid = drawPlane(x, mid, camX);
    x.globalCompositeOperation = 'lighter';
    x.globalAlpha = 0.16; /* bloom: re-composite bright pixels additively */
    x.drawImage(mid.cv, scrollMid - mid.cv.width, mid.y);
    x.drawImage(mid.cv, scrollMid, mid.y);
    x.globalAlpha = 1;
    for (var s = 0; s < mid.signs.length; s++) {
      var sg = mid.signs[s];
      var pulse = 0.28 + 0.24 * Math.sin(t * 2.2 + sg.phase);
      x.globalAlpha = pulse;
      x.fillStyle = sg.color;
      for (var copy = -1; copy <= 1; copy++) {
        var gx = sg.x + scrollMid + copy * mid.cv.width;
        if (gx > -24 && gx < W + 24) x.fillRect(gx, sg.y + mid.y, sg.w, sg.h);
      }
    }
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.globalAlpha = 0.5; x.drawImage(S.haze, 0, 138); x.globalAlpha = 1;

    /* 5. near plane (0.75) + haze */
    drawPlane(x, S.planes[2], camX);
    x.globalAlpha = 0.55; x.drawImage(S.haze, 0, 150); x.globalAlpha = 1;

    /* 6. wet asphalt street band */
    x.fillStyle = PAL.deepGround;
    x.fillRect(0, STREET_Y, W, H - STREET_Y);
    x.fillStyle = 'rgba(45,226,230,0.22)';
    x.fillRect(0, STREET_Y, W, 1);
    x.fillStyle = 'rgba(255,46,136,0.16)';
    x.fillRect(0, STREET_Y + 1, W, 1);
    /* moving wet shimmer */
    x.fillStyle = 'rgba(255,255,255,0.05)';
    for (var sh = 0; sh < S.shimmers.length; sh++) {
      var sm = S.shimmers[sh];
      var smx = wrap(sm.x - camX * 0.9 + t * 5, 384) - 64;
      if (smx > -12 && smx < W) x.fillRect(smx, sm.y, sm.w, 1);
    }

    /* 7. palms (0.9) */
    for (var p = 0; p < S.palms.length; p++) {
      var pm = S.palms[p];
      var pxs = wrap(pm.x - camX * 0.9, S.palmP) - 40;
      if (pxs > -34 && pxs < W + 34) drawPalm(x, pm, pxs, t);
    }

    /* 8. street lamps (0.9): pools, posts, reflection streaks */
    for (var l = 0; l < S.lamps.length; l++) {
      var L = S.lamps[l];
      var lxs = wrap(L.x - camX * 0.9, S.lampP) - 40;
      if (lxs > -40 && lxs < W + 40) drawLamp(x, L, lxs, t);
    }
  }

  /* ------------------------------------------------------------------- api */
  G.PXS = {
    init: init,
    draw: draw,
    version: '1.0.0-vice-night'
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));