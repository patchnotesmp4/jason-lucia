/* render.js — all drawing for JASON & LUCIA: VICE STREETS (namespace G)
 * 256x240 internal res. LOOK v2 "VICE NEON": the foreground layer is TRANSPARENT —
 * sky/skyline/palms come from the WebGL bg module (px-scene.js). This file draws
 * only tiles, flag, entities, player, HUD and overlays in the vivid Miami neon
 * palette: hot pink #ff2e88, cyan #2de2e6, gold #ffd23f, dusk violets. */
(function () {
  'use strict';
  var T = G.TILE || 16, VW = G.VW || 256, VH = G.VH || 240;

  /* ---------------- palette (VICE NEON) ---------------------------------- */
  var PINK = '#ff2e88', CYAN = '#2de2e6', GOLD = '#ffd23f', AMBER = '#ffb703';
  var HUD_FG = '#f8f8ff';
  var ASPHALT = '#241a38', ASPHALT_LIT = '#33244d', ASPHALT_DK = '#170f26';
  var BRICK = '#b06ab0', BRICK_DK = '#7a3f8f', MORTAR = '#5c2e70', MORTAR_HI = '#d78fd0';
  var QBLOCK = '#ffd23f', QBLOCK_DK = '#c9931c', QBLOCK_HI = '#fff3b0';
  var USED = '#9a6a35', USED_DK = '#6e4a24', USED_HI = '#c08a4a';
  var PIPE = '#2de2e6', PIPE_DK = '#0f6f7a', PIPE_SPEC = '#ffffff';
  var POLE = '#e8e8ff', CASTLE = '#3d1e5c', CASTLE_DK = '#2a1440';
  var NAVY = '#1d2a5c', NAVY_DK = '#141d40', RED = '#ff3355', BLUE = '#3355ff';

  function px(c, x, y, w, h) { c.fillRect(x, y, w || 1, h || 1); }

  function text(c, s, x, y, col, size) {
    c.fillStyle = col || HUD_FG;
    c.font = 'bold ' + (size || 8) + 'px monospace';
    c.textBaseline = 'top';
    c.fillText(s, x, y);
  }

  /* HUD-style text: 1px hot-pink drop shadow, white face */
  function textSh(c, s, x, y, col, size) {
    text(c, s, x + 1, y + 1, 'rgba(255,46,136,0.85)', size);
    text(c, s, x, y, col || HUD_FG, size);
  }

  /* small additive halo (2-6px radius) centred on x,y — 'lighter' radial gradient */
  function halo(c, x, y, r, col) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    var g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
    c.restore();
  }

  /* ---------------- tiles -------------------------------------------------- */
  function drawTiles(c, camX) {
    if (!G.tiles) return;
    var c0 = Math.floor(camX / T) - 1, c1 = c0 + VW / T + 3;
    for (var r = 0; r < G.tiles.length; r++) {
      var row = G.tiles[r];
      for (var col = Math.max(0, c0); col < Math.min(row.length, c1); col++) {
        var t = row[col], ch = t.ch;
        if (ch === '.') continue;
        var x = Math.round(col * T - camX), y = r * T;
        if (t.bumpT > 0) y -= Math.round(4 * Math.sin((t.bumpT / 10) * Math.PI));
        drawTile(c, ch, x, y, t);
      }
    }
  }

  function drawTile(c, ch, x, y, t) {
    if (ch === 'H') { if (t && t.used) blockUsed(c, x, y); return; } /* hidden 1up */
    switch (ch) {
      case '#': /* ground: wet asphalt, neon-pink curb line + cyan edge */
        c.fillStyle = ASPHALT; c.fillRect(x, y, T, T);
        c.fillStyle = ASPHALT_LIT; c.fillRect(x, y, T, 4);
        c.fillStyle = CYAN; c.fillRect(x, y, T, 1);            /* cyan top edge */
        c.fillStyle = PINK; c.fillRect(x, y + 4, T, 1);        /* neon-pink curb line */
        c.fillStyle = ASPHALT_DK;
        c.fillRect(x + 3, y + 9, 4, 2); c.fillRect(x + 10, y + 12, 4, 2);
        break;
      case 'B': case 'S': case 'C': case '1': /* deco brick — pink-lit violet brickwork */
        c.fillStyle = BRICK; c.fillRect(x, y, T, T);
        c.fillStyle = MORTAR;
        c.fillRect(x, y + 7, T, 1); c.fillRect(x, y + 15, T, 1);
        c.fillRect(x + 7, y, 1, 7); c.fillRect(x + 3, y + 8, 1, 7); c.fillRect(x + 11, y + 8, 1, 7);
        c.fillStyle = MORTAR_HI;                                  /* pink mortar highlight */
        c.fillRect(x, y + 7, T, 1);
        c.fillStyle = BRICK_DK; c.fillRect(x, y, T, 1);
        if (ch === 'S') { c.fillStyle = 'rgba(255,210,63,0.9)'; px(c, x + 7, y + 3, 2, 2); }
        break;
      case '?': case 'M': /* question block: ELECTRIC YELLOW body, HOT PINK outline,
                              stronger white-hot core — best hue separation from the
                              dusk-violet/orange sky (flat gold melted into the horizon) */
        c.fillStyle = '#ffe94a'; c.fillRect(x, y, T, T);
        c.fillStyle = PINK;                                     /* hot-pink outline */
        c.fillRect(x, y, T, 1); c.fillRect(x, y + 15, T, 1);
        c.fillRect(x, y, 1, T); c.fillRect(x + 15, y, 1, T);
        c.fillStyle = 'rgba(255,46,136,0.45)';                  /* pink shadow inside edge */
        c.fillRect(x + 1, y + 13, 13, 2); c.fillRect(x + 13, y + 1, 2, 13);
        c.fillStyle = '#fff8c8'; c.fillRect(x + 1, y + 1, T - 2, 2);
        c.fillStyle = '#8a2a6e';
        px(c, x + 3, y + 3, 2, 2); px(c, x + 11, y + 3, 2, 2);
        px(c, x + 3, y + 11, 2, 2); px(c, x + 11, y + 11, 2, 2);
        c.fillStyle = '#ffffff';                                 /* white-hot core behind glyph */
        px(c, x + 7, y + 6, 3, 3);
        text(c, '?', x + 5, y + 4, PINK, 9);
        halo(c, x + 8, y + 8, 6, 'rgba(255,46,136,0.5)');        /* stronger additive halo */
        halo(c, x + 8, y + 8, 3, 'rgba(255,255,255,0.55)');
        break;
      case '[': case ']': /* pipe top rim — cyan with white specular stripe */
        c.fillStyle = PIPE; c.fillRect(x - (ch === ']' ? 2 : 0), y, T + 2, T);
        c.fillStyle = PIPE_SPEC; c.fillRect(x + 3, y + 1, 1, T - 2);  /* 1px specular */
        c.fillStyle = 'rgba(255,255,255,0.55)'; c.fillRect(x + 2, y + 1, 1, T - 2);
        c.fillStyle = PIPE_DK; c.fillRect(x, y, T + (ch === ']' ? 2 : 0), 2);
        c.fillRect(x + (ch === ']' ? T : T - 2), y + 2, 2, T - 2);
        break;
      case '{': case '}': /* pipe body */
        c.fillStyle = PIPE; c.fillRect(x + 2, y, T - 4, T);
        c.fillStyle = PIPE_SPEC; c.fillRect(x + 5, y, 1, T);        /* specular stripe */
        c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(x + 4, y, 1, T);
        c.fillStyle = PIPE_DK; c.fillRect(x + (ch === '}' ? T - 5 : 2), y, 2, T);
        break;
      case 'F': /* flagpole — chrome */
        c.fillStyle = POLE;
        if (t && r0check(x)) {}
        c.fillRect(x + 7, y, 2, T);
        c.fillStyle = 'rgba(255,255,255,0.6)'; c.fillRect(x + 7, y, 1, T);
        if (t && t.cap) { c.fillStyle = POLE; c.fillRect(x + 4, y - 4, 8, 5); }
        break;
      case 'X': /* castle marker — dusk-violet facade */
        c.fillStyle = CASTLE; c.fillRect(x, y, T, T);
        c.fillStyle = CASTLE_DK; c.fillRect(x + 2, y + 2, 5, 5); c.fillRect(x + 9, y + 2, 5, 5);
        c.fillRect(x, y + 14, T, 2);
        c.fillStyle = 'rgba(255,46,136,0.5)'; c.fillRect(x + 2, y + 3, 1, 1); /* lit window */
        c.fillStyle = CYAN; c.fillRect(x + 11, y + 3, 1, 1);
        break;
      default:
        blockUsed(c, x, y);
    }
  }

  /* light integration pass: fg feels lit by the same world — additive warm/magenta
     pools under ? blocks (~24px) + faint pink bounce on asphalt tile tops */
  function drawTileLight(c, camX) {
    if (!G.tiles) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    var c0 = Math.floor(camX / T) - 1, c1 = c0 + VW / T + 3;
    for (var r = 0; r < G.tiles.length; r++) {
      var row = G.tiles[r];
      for (var col = Math.max(0, c0); col < Math.min(row.length, c1); col++) {
        var ch = row[col].ch;
        if (ch !== '?' && ch !== 'M' && ch !== '#') continue;
        var x = Math.round(col * T - camX), y = r * T;
        if (ch === '?' || ch === 'M') {
          var g = c.createLinearGradient(0, y + T, 0, y + T + 24);
          g.addColorStop(0, 'rgba(255,80,170,0.16)');       /* magenta near the block */
          g.addColorStop(0.5, 'rgba(255,150,90,0.08)');    /* warm falloff */
          g.addColorStop(1, 'rgba(255,150,90,0)');
          c.fillStyle = g;
          c.fillRect(x - 4, y + T, T + 8, 24);
        } else {
          var g2 = c.createLinearGradient(0, y, 0, y + 6);
          g2.addColorStop(0, 'rgba(255,46,136,0.10)');     /* pink curb bounce */
          g2.addColorStop(1, 'rgba(255,46,136,0)');
          c.fillStyle = g2;
          c.fillRect(x, y, T, 6);
        }
      }
    }
    c.restore();
  }
  function r0check() { return false; }
  function blockUsed(c, x, y) {
    /* spent block: warm brown "Mario" brown, distinct from pink-mauve bricks */
    c.fillStyle = USED; c.fillRect(x, y, T, T);
    c.fillStyle = USED_DK;                                     /* bevel: bottom + right */
    c.fillRect(x, y + 14, T, 2);
    c.fillRect(x + T - 1, y, 1, T - 1);
    c.fillStyle = USED_HI; c.fillRect(x + 1, y + 1, T - 2, 2); /* top highlight */
  }

  /* flag cap + flag cloth drawn once (col 198 top) — chrome pole, PINK flag */
  function drawFlag(c, camX) {
    if (!G.tiles) return;
    var fx = 198 * T - camX;
    if (fx < -24 || fx > VW + 24) return;
    c.fillStyle = POLE; c.fillRect(fx + 4, 3 * T - 5, 8, 5);
    c.fillStyle = 'rgba(255,255,255,0.6)'; c.fillRect(fx + 4, 3 * T - 5, 8, 1);
    var wave = Math.round(Math.sin(Date.now() / 180) * 1.5);
    c.fillStyle = POLE; c.fillRect(fx + 7, 3 * T, 2, 10 * T);
    c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(fx + 7, 3 * T, 1, 10 * T);
    /* flag slides down during win */
    var fy = 3 * T + 6;
    if (G.state === 'win' && G.player) fy = Math.min(12 * T - 12, Math.max(3 * T + 6, G.player.y - 4));
    c.fillStyle = PINK;
    c.fillRect(fx + 9 + wave, fy, 12, 8); c.fillRect(fx + 9 + wave, fy + 8, 8, 3);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.fillRect(fx + 9 + wave, fy, 12, 1);
    halo(c, fx + 8, 3 * T - 3, 6, 'rgba(255,46,136,0.3)');          /* glowing pole top */
  }

  /* ---------------- player sprite ------------------------------------------ */
  function drawChar(c, p) {
    if (p.invuln > 0 && (Math.floor(Date.now() / 60) % 2)) return;
    var x = Math.round(p.x - G.cam.x), y = Math.round(p.y), w = p.w, h = p.h;
    var lucia = (p.char === 'lucia' || G.char === 'lucia');
    var star = p.star > 0;
    if (star) { /* vivid neon rainbow flicker */
      var hue = (Date.now() / 40) % 360;
      c.save();
    }
    var skin = lucia ? '#c98a5e' : '#e8b485';
    var hair = lucia ? '#1c1410' : '#d4913f';
    var top = lucia ? '#ff4d9e' : '#ffffff';            /* Lucia hot-pink top / Jason bright tank (brighter) */
    var legs = lucia ? '#3f6fa8' : GOLD;             /* cyan-tinted denim / gold shorts */
    var hoop = lucia ? '#ffe28a' : null;             /* brighter gold hoops */
    var flip = p.facing < 0;
    c.save();
    if (flip) { c.translate(x * 2 + w, 0); c.scale(-1, 1); }
    var cx = flip ? x : x, X = x;
    function R(dx, dy, ww, hh, col) { c.fillStyle = col; c.fillRect(X + dx, y + dy, ww, hh); }
    var hh = h;
    /* head */
    R(2, 0, 8, 5, skin);
    R(2, 0, 8, 2, hair); R(1, 1, 2, 4, hair);
    if (lucia) R(9, 2, 2, 3, hair); /* ponytail */
    /* eye */
    R(6, 2, 1, 1, '#221a10');
    if (hoop) { R(10, 4, 1, 2, hoop); }
    /* torso */
    var tY = 5, tH = hh - 11;
    R(2, tY, 8, tH, top);
    /* arms */
    var armSw = (p.state === 'run' || p.state === 'walk') ? Math.round(Math.sin(Date.now() / 90) * 2) : 0;
    R(0, tY + 1 + armSw, 2, 4, skin); R(10, tY + 1 - armSw, 2, 4, skin);
    /* gun arm */
    if (p.gun && (p.state !== 'flag')) {
      R(11, tY + 1 - armSw, 4, 2, '#3a3f4e'); R(14, tY + 1 - armSw, 2, 1, '#20232c');
    }
    /* legs */
    var lY = tY + tH, lH = hh - lY;
    if (p.state === 'jump') {
      R(2, lY, 3, lH, legs); R(7, lY + 1, 3, lH - 1, legs);
    } else if (p.state === 'run' || p.state === 'walk') {
      var sw = Math.round(Math.sin(Date.now() / 70) * 2);
      R(2 + sw, lY, 3, lH, legs); R(7 - sw, lY, 3, lH, legs);
    } else {
      R(2, lY, 3, lH, legs); R(7, lY, 3, lH, legs);
    }
    /* shoes */
    c.fillStyle = '#2a2140';
    c.fillRect(X + 1, y + hh - 2, 4, 2); c.fillRect(X + 7, y + hh - 2, 4, 2);
    /* 2px cool rim-light on leading (front) + top edges — separates the player from
       the warm ground glow; drawn as overlay in local coords so it mirrors with flip,
       geometry untouched */
    c.fillStyle = 'rgba(45,226,230,0.55)';
    c.fillRect(X + 8, 0, 2, 2);                          /* top edge (over hair) */
    c.fillStyle = 'rgba(45,226,230,0.8)';
    c.fillRect(X + 8, tY, 2, tH);                        /* torso leading edge, 2px */
    c.fillRect(X + 10, tY + 1 - armSw, 1, 4);            /* leading arm edge */
    c.fillStyle = 'rgba(45,226,230,0.5)';
    c.fillRect(X + 8, lY, 2, lH);                        /* leading leg edge */
    c.fillStyle = 'rgba(45,226,230,0.65)';
    c.fillRect(X + 9, y + hh - 2, 2, 2);                 /* leading shoe edge */
    if (star) {
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = 'hsla(' + hue + ',100%,65%,0.55)';   /* vivid neon wash */
      c.fillRect(X, y, 16, hh + 2);
      c.globalCompositeOperation = 'source-over';
      c.restore(); c.save();
    }
    c.restore();
    if (star) {
      halo(c, x + 8, y + hh / 2, 12, 'hsla(' + hue + ',100%,60%,0.35)');
      c.restore();
    }
  }

  /* ---------------- entity sprites ---------------------------------------- */
  function drawCop(c, e) {
    var x = Math.round(e.x - G.cam.x), y = Math.round(e.y);
    /* subtle alternating red/blue emergency tint (2-frame) */
    var siren = (Math.floor(Date.now() / 120) % 2) ? RED : BLUE;
    if (e.state === 'squash') { /* flattened */
      c.fillStyle = NAVY; c.fillRect(x, y + e.h - 6, e.w, 6);
      c.fillStyle = NAVY_DK; c.fillRect(x + 2, y + e.h - 5, e.w - 4, 3);
      c.fillStyle = 'rgba(255,255,255,0.12)';
      c.fillRect(x, y + e.h - 6, e.w, 1);
      return;
    }
    var flip = (e.vx > 0);
    c.save();
    if (flip) { c.translate(2 * x + e.w, 0); c.scale(-1, 1); }
    /* navy uniform */
    c.fillStyle = NAVY; c.fillRect(x + 2, y + 4, 10, 9);
    c.fillStyle = NAVY_DK; c.fillRect(x + 2, y + 11, 10, 5);
    /* head + sunglasses */
    c.fillStyle = '#c89068'; c.fillRect(x + 3, y, 8, 5);
    c.fillStyle = '#101018'; c.fillRect(x + 4, y + 1, 6, 2);
    /* badge + patch — cyan glint on badge */
    c.fillStyle = GOLD; c.fillRect(x + 4, y + 6, 2, 2);
    c.fillStyle = '#ffffff'; c.fillRect(x + 4, y + 6, 1, 1);
    c.fillStyle = AMBER; c.fillRect(x + 10, y + 5, 2, 2);
    /* legs */
    c.fillStyle = NAVY_DK;
    var sw = Math.round(Math.sin(Date.now() / 80 + e.x) * 1.5);
    c.fillRect(x + 3 + sw, y + 14, 3, 2); c.fillRect(x + 8 - sw, y + 14, 3, 2);
    /* subtle siren tint wash over the torso (additive, 15-18% — reads as neon-world) */
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = (siren === RED ? 'rgba(255,51,85,0.16)' : 'rgba(51,85,255,0.16)');
    c.fillRect(x + 2, y + 4, 10, 9);
    c.restore();
    c.restore();
  }

  function drawSwat(c, e) {
    if (e.type === 'shell' || e.shell === true) {
      var x = Math.round(e.x - G.cam.x), y = Math.round(e.y);
      c.fillStyle = '#2b3a52'; c.fillRect(x, y, e.w, e.h);
      c.fillStyle = '#1a2436'; c.fillRect(x, y + e.h - 3, e.w, 3);
      c.fillStyle = CYAN; c.fillRect(x + 3, y + 2, 2, 2);        /* cyan glint */
      c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(x, y, e.w, 1);
      return;
    }
    var x = Math.round(e.x - G.cam.x), y = Math.round(e.y);
    c.save();
    if (e.vx > 0) { c.translate(2 * x + e.w, 0); c.scale(-1, 1); }
    c.fillStyle = '#1c2636'; c.fillRect(x + 2, y + 3, 10, 12);   /* tactical vest */
    c.fillStyle = '#2d3d55'; c.fillRect(x + 2, y + 3, 10, 2);    /* vest highlight */
    c.fillStyle = '#c89068'; c.fillRect(x + 3, y, 8, 4);
    c.fillStyle = '#101018'; c.fillRect(x + 4, y + 1, 6, 2);     /* shades */
    c.fillStyle = GOLD; c.fillRect(x + 4, y + 6, 2, 2);          /* badge */
    c.fillStyle = '#ffffff'; c.fillRect(x + 4, y + 6, 1, 1);
    c.fillStyle = '#141b28'; c.fillRect(x + 3, y + 15, 3, 5); c.fillRect(x + 8, y + 15, 3, 5);
    /* faint cyan rim on the leading edge */
    c.fillStyle = 'rgba(45,226,230,0.5)'; c.fillRect(x + 12, y + 3, 1, 12);
    c.restore();
  }

  function drawItem(c, e) {
    var x = Math.round(e.x - G.cam.x), y = Math.round(e.y);
    if (e.type === 'gunpower') {
      c.fillStyle = GOLD; c.fillRect(x, y, e.w, e.h);
      c.fillStyle = '#20232c';
      c.fillRect(x + 2, y + 4, 9, 4); c.fillRect(x + 3, y + 8, 3, 5); /* pistol */
      c.fillStyle = QBLOCK_HI; c.fillRect(x + 1, y + 1, e.w - 2, 2);
      halo(c, x + e.w / 2, y + e.h / 2, 6, 'rgba(255,210,63,0.3)');
    } else if (e.type === 'mushroom') {
      c.fillStyle = '#f2ecff'; c.fillRect(x + 1, y + 7, 12, 8);      /* shake cup */
      c.fillStyle = PINK; c.fillRect(x + 2, y + 3, 10, 5);           /* lid + straw */
      c.fillStyle = '#f2ecff'; c.fillRect(x + 9, y, 2, 4);
      c.fillStyle = CYAN; c.fillRect(x + 3, y + 9, 8, 1);
      halo(c, x + e.w / 2, y + e.h / 2, 6, 'rgba(255,46,136,0.3)');
    } else if (e.type === 'star') {
      var hue = (Date.now() / 30) % 360;
      c.fillStyle = 'hsl(' + hue + ',100%,62%)';                     /* vivid neon star */
      var cx2 = x + e.w / 2, cy2 = y + e.h / 2;
      c.fillRect(cx2 - 2, y, 4, e.h); c.fillRect(x, cy2 - 2, e.w, 4);
      c.fillStyle = '#ffffff'; c.fillRect(cx2 - 1, y + 2, 2, e.h - 4);
      halo(c, cx2, cy2, 6, 'hsla(' + hue + ',100%,60%,0.45)');        /* additive glow */
    }
  }

  function drawFX(c, e) {
    var x = Math.round(e.x - G.cam.x), y = Math.round(e.y);
    if (e.type === 'bullet') {
      c.fillStyle = GOLD; c.fillRect(x, y, 5, 3);
      c.fillStyle = AMBER; c.fillRect(x + (e.vx < 0 ? 0 : 3), y, 2, 3);
      halo(c, x + 2, y + 1, 3, 'rgba(255,210,63,0.4)');              /* muzzle-ish glow */
    } else if (e.type === 'coinpop') {
      var k = Math.abs(Math.sin((e.t || 0) / 6));
      c.fillStyle = GOLD;
      c.fillRect(x + 6 - 5 * k, y + 3, Math.max(1, 10 * k), 10);
      c.fillStyle = '#c9931c'; c.fillRect(x + 6 - 5 * k, y + 6, Math.max(1, 10 * k), 2);
      c.fillStyle = '#fff8d8'; c.fillRect(x + 6 - 5 * k, y + 3, Math.max(1, 10 * k), 1);
      halo(c, x + 6, y + 8, 5, 'rgba(255,210,63,0.35)');
    } else if (e.type === 'shard') {
      c.save(); c.translate(x + 3, y + 3); c.rotate(e.rot || 0);
      c.fillStyle = BRICK; c.fillRect(-3, -3, 6, 6);
      c.fillStyle = MORTAR_HI; c.fillRect(-3, 0, 6, 1);
      c.restore();
    } else if (e.type === 'score') {
      var a = (e.alpha === undefined) ? 1 : e.alpha;
      c.globalAlpha = a;
      textSh(c, String(e.value != null ? e.value : (e.txt || 100)), x, y, HUD_FG, 8);
      c.globalAlpha = 1;
    }
  }

  function drawEnts(c) {
    var ents = G.ents || [];
    for (var i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (e === G.player || e.gone || e.type === 'player') continue;
      if (e.x + e.w < G.cam.x - 8 || e.x > G.cam.x + VW + 8) continue;
      switch (e.type) {
        case 'cop': drawCop(c, e); break;
        case 'swat': case 'shell': drawSwat(c, e); break;
        case 'gunpower': case 'mushroom': case 'star': drawItem(c, e); break;
        case 'bullet': case 'coinpop': case 'shard': case 'score': drawFX(c, e); break;
      }
    }
  }

  /* ---------------- HUD + overlays ---------------------------------------- */
  function drawHUD(c) {
    var hud = G.hud || { score: 0, coins: 0, time: 400, world: '1-1' };
    var name = ((G.player && G.player.char) || G.char || 'jason').toUpperCase();
    textSh(c, name, 16, 10, HUD_FG);
    textSh(c, ('000000' + (hud.score || 0)).slice(-6), 16, 20, HUD_FG);
    /* glowing gold coin icon */
    c.fillStyle = GOLD; c.fillRect(88, 18, 6, 8);
    c.fillStyle = '#c9931c'; c.fillRect(90, 20, 2, 4);
    c.fillStyle = '#fff8d8'; c.fillRect(88, 18, 2, 2);
    halo(c, 91, 22, 5, 'rgba(255,210,63,0.4)');
    textSh(c, 'x' + ('00' + (hud.coins || 0)).slice(-2), 98, 20, HUD_FG);
    textSh(c, 'WORLD', 152, 10, HUD_FG); textSh(c, hud.world || '1-1', 156, 20, HUD_FG);
    textSh(c, 'TIME', 208, 10, HUD_FG);
    textSh(c, ('000' + Math.max(0, hud.time | 0)).slice(-3), 212, 20,
      (hud.time | 0) < 100 ? '#ff5e5b' : HUD_FG);
  }

  /* neon panel: dark violet glass + hot-pink top rule + cyan bottom rule */
  function panel(c, x, y, w, h) {
    c.fillStyle = 'rgba(26,11,61,0.78)'; c.fillRect(x, y, w, h);
    c.fillStyle = PINK; c.fillRect(x, y, w, 2);
    c.fillStyle = CYAN; c.fillRect(x, y + h - 2, w, 2);
    c.fillStyle = 'rgba(255,46,136,0.35)'; c.fillRect(x, y + 2, w, 1);
    halo(c, x + w / 2, y, 6, 'rgba(255,46,136,0.2)');
  }

  function drawTitle(c) {
    panel(c, 24, 52, 208, 108);
    /* scanline shimmer over the panel */
    c.fillStyle = 'rgba(255,255,255,0.03)';
    for (var sy = 54; sy < 160; sy += 4) c.fillRect(24, sy, 208, 1);
    /* JASON & LUCIA — hot pink with cyan offset shadow */
    text(c, 'JASON & LUCIA', 63, 65, CYAN, 14);
    text(c, 'JASON & LUCIA', 62, 64, PINK, 14);
    text(c, 'V I C E   S T R E E T S', 58, 84, CYAN, 10);
    textSh(c, 'J = JASON      L = LUCIA', 60, 108, HUD_FG, 8);
    textSh(c, '(or tap to play as Jason)', 64, 120, '#b8b4d0', 8);
    textSh(c, 'WASD/ARROWS MOVE  SHIFT RUN', 44, 136, '#b8b4d0', 8);
    textSh(c, 'SPACE JUMP   F SHOOT', 66, 146, '#b8b4d0', 8);
  }

  /* ---------------- main draw ---------------------------------------------- */
  G.draw = function (c) {
    /* transparent foreground — WebGL bg (px-scene) shows through */
    c.clearRect(0, 0, VW, VH);
    var camX = (G.cam && typeof G.cam.x === 'number') ? G.cam.x : (G.camX || 0);

    if (G.state === 'title') { drawTitle(c); drawHUD(c); return; }

    drawTiles(c, camX);
    drawTileLight(c, camX);
    drawFlag(c, camX);
    drawEnts(c);
    if (G.player && G.state !== 'dead') drawChar(c, G.player);
    else if (G.player && G.state === 'dead' && G.player.deadPose) drawChar(c, G.player);
    drawHUD(c);

    if (G.state === 'dead') {
      panel(c, 70, 100, 116, 36);
      textSh(c, 'BUSTED!', 106, 108, '#ff5e5b', 12);
      if (G.hud && G.hud.lives !== undefined)
        textSh(c, 'x ' + G.hud.lives, 116, 124, HUD_FG, 10);
    }
    if (G.state === 'win' && G.winPhase === 'clear') {
      panel(c, 52, 92, 152, 52);
      text(c, 'COURSE CLEAR!', 75, 103, CYAN, 12);
      text(c, 'COURSE CLEAR!', 74, 102, GOLD, 12);
      text(c, 'VICE STREETS IS SAFE', 66, 124, CYAN, 8);
      if (G.hud) textSh(c, 'SCORE ' + G.hud.score, 90, 136, HUD_FG, 8);
    }
  };
})();
