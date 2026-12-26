/* =====================================================================
 * entities.js — JASON & LUCIA: VICE STREETS
 * Enemy / powerup / projectile behavior + mobile touch controls.
 * Contract: see CONTRACT.md — this file only writes to G.*.
 * Load order: level.js, render.js, entities.js, engine.js
 *
 * Engine integration (per frame, inside G.step()):
 *   G.spawnEnemiesNear(camX)   — activate enemy spawn list near camera
 *   G.updateEnts()             — updates + culls every non-player entity
 *   Hooks the engine calls back into:
 *     G.stomp(ent)             — player landed on ent
 *     G.shootHit(ent, bullet)  — bullet touched ent
 *     G.playerPowerup(kind)    — 'gun' | 'mushroom' | 'star'
 *     G.kickShell(ent, dir)    — side contact w/ dormant swat shell
 * ===================================================================== */
(function () {
  'use strict';

  var G = (window.G = window.G || {});

  /* ---------------- constants ---------------- */
  var TILE = 16;
  var COP_SPD = 0.5;        // ~0.5 px/frame per contract
  var SWAT_SPD = 0.5;
  var ITEM_SPD = 0.6;       // mushroom / gunpower walk
  var STAR_SPD = 0.7;
  var SHELL_SPD = 3.0;      // kicked shell slide
  var BULLET_SPD = 4;       // engine spawns bullets, default here too
  var GRAV = 0.45;          // enemy/item gravity
  var TERM = 4.5;           // terminal fall
  var BULLET_GRAV = 0.28;
  var COIN_GRAV = 0.3;
  var RISE_FRAMES = 30;     // powerups rise out of a block over ~0.5s

  function vw() { return G.VW || 256; }
  function vh() { return G.VH || 240; }

  /* ---------------- tiny helpers ---------------- */
  function sfx(name) {
    if (typeof G.sfx === 'function') { try { G.sfx(name); } catch (e) { /* engine audio optional */ } }
  }
  function hud() {
    if (!G.hud) G.hud = { score: 0, coins: 0, time: 0, lives: 3, world: '1-1' };
    return G.hud;
  }
  function addScore(n) {
    if (typeof G.addScore === 'function') { G.addScore(n); return; }
    hud().score += n;
  }
  function addCoin() { hud().coins++; }
  function scorePop(x, y, val) { G.spawn('score', x, y - 8, { value: val }); }

  function camX() {
    if (typeof G.camX === 'number') return G.camX;
    if (G.camera != null) return (typeof G.camera === 'number') ? G.camera : (G.camera.x || 0);
    if (G.cam != null) return (typeof G.cam === 'number') ? G.cam : (G.cam.x || 0);
    return 0;
  }
  function overlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  /* ---------------- tile queries ----------------
   * G.tiles is built by the engine: [row][col] of {ch,...}.
   * Solid = everything except '.' (contract). Chars may also be plain
   * strings if the engine stores them that way — handled defensively. */
  function levelCols() {
    if (G.LEVEL && G.LEVEL.rows && G.LEVEL.rows[0]) return G.LEVEL.rows[0].length;
    return 212;
  }
  function tileCh(c, r) {
    if (!G.tiles) return '.';
    var row = G.tiles[r];
    if (!row) return null;
    var t = row[c];
    if (t == null) return null;
    if (typeof t === 'string') return t;
    return (t.ch != null) ? t.ch : null;
  }
  function solidTile(c, r) {
    if (c < 0) return true;             // level left edge is a wall
    if (c >= levelCols()) return true;  // level right edge is a wall
    if (r < 0) return false;            // above the level: open sky
    var ch = tileCh(c, r);
    if (ch == null) return false;
    return ch !== '.';
  }
  function solidPt(px, py) { return solidTile(Math.floor(px / TILE), Math.floor(py / TILE)); }
  function rowSolid(x1, x2, r) {
    var c1 = Math.floor(x1 / TILE), c2 = Math.floor(x2 / TILE);
    for (var c = c1; c <= c2; c++) if (solidTile(c, r)) return true;
    return false;
  }
  function wallAhead(e, d) {
    var px = (d > 0) ? e.x + e.w + 0.5 : e.x - 0.5;
    return solidPt(px, e.y + 2) ||
           solidPt(px, e.y + e.h * 0.5) ||
           solidPt(px, e.y + e.h - 2);
  }
  function groundCollide(e) {
    e.onGround = false;
    if (e.vy > 0) {
      var r = Math.floor((e.y + e.h) / TILE);
      if (rowSolid(e.x + 1, e.x + e.w - 1, r)) {
        e.y = r * TILE - e.h; e.vy = 0; e.onGround = true;
      }
    } else if (e.vy < 0) {
      var r2 = Math.floor(e.y / TILE);
      if (rowSolid(e.x + 1, e.x + e.w - 1, r2)) {
        e.y = (r2 + 1) * TILE; e.vy = 0;
      }
    }
  }
  function fall(e) {
    e.vy += GRAV; if (e.vy > TERM) e.vy = TERM;
    e.y += e.vy;
    groundCollide(e);
  }

  /* ---------------- spawn factory ---------------- */
  if (!G.ents) G.ents = [];

  G.spawn = function (type, x, y, opts) {
    opts = opts || {};
    var e = {
      type: type, x: x || 0, y: (y == null ? null : y),
      w: 16, h: 16, vx: 0, vy: 0,
      onGround: false, dead: false, deadTimer: -1, gone: false,
      state: 'walk', dir: -1, t: 0, alpha: 1, value: 0
    };
    switch (type) {
      case 'cop':      e.w = 14; e.h = 16; break;
      case 'swat':     e.w = 14; e.h = 20; break;
      case 'bullet':   e.w = 8;  e.h = 8;  break;
      case 'gunpower': e.w = 16; e.h = 16; e.pickup = 'gun'; break;
      case 'mushroom': e.w = 16; e.h = 16; e.pickup = 'mushroom'; break;
      case 'star':     e.w = 16; e.h = 16; e.pickup = 'star'; break;
      case 'coinpop':  e.w = 12; e.h = 14; break;
      case 'shard':    e.w = 6;  e.h = 6;  break;
      case 'score':    e.w = 32; e.h = 10; break;
    }
    if (e.y == null) e.y = 13 * TILE - e.h; // stand on the ground row
    for (var k in opts) e[k] = opts[k];     // caller overrides win

    switch (type) {
      case 'cop':
      case 'swat':
        if (opts.dir) e.dir = opts.dir > 0 ? 1 : -1;
        break;
      case 'bullet':
        if (e.vx === 0) e.vx = (opts.dir || 1) * BULLET_SPD;
        e.dir = e.vx > 0 ? 1 : -1;
        break;
      case 'gunpower':
      case 'mushroom':
      case 'star':
        // rise out of the block: spawn y = block tile top, climbs 16px
        e.state = 'rise';
        e.riseY = e.y; e.riseT = 0;
        if (e.riseDist == null) e.riseDist = 16;
        if (e.riseFrames == null) e.riseFrames = RISE_FRAMES;
        break;
      case 'coinpop':
        e.startY = e.y;
        if (e.vy === 0) e.vy = -4.3;
        if (!opts.noScore) { addCoin(); addScore(100); }
        break;
      case 'shard':
        if (e.vx === 0) e.vx = (Math.random() * 2 - 1) * 1.6;
        if (e.vy === 0) e.vy = -2.6 - Math.random() * 1.8;
        e.rot = 0; e.vr = (Math.random() * 2 - 1) * 0.3;
        break;
      case 'score':
        e.value = (opts.value != null) ? opts.value : 100;
        if (e.life == null) e.life = 48;
        if (e.vy === 0) e.vy = -0.55;
        break;
    }
    G.ents.push(e);
    return e;
  };

  /* Brick-break debris helper (engine's bumpBlock can call this). */
  G.spawnShards = function (x, y, n) {
    n = n || 4;
    for (var i = 0; i < n; i++) {
      G.spawn('shard', x + (i % 2) * 8, y + (i > 1 ? 8 : 0));
    }
  };

  /* ---------------- per-type behavior ---------------- */

  function updCop(e) {
    if (e.state === 'squash') return;              // flattened, timer culls it
    if (e.state === 'flip') {                      // shot/star kill: tumble off
      e.vy += GRAV; if (e.vy > TERM) e.vy = TERM;
      e.y += e.vy; e.x += e.vx;
      return;
    }
    var d = e.dir || -1;
    e.vx = d * COP_SPD;
    if (wallAhead(e, d)) d = e.dir = -d;           // reverse at wall
    e.x += e.vx;
    fall(e);                                       // no ledge check: falls off edges
  }

  function updSwat(e) {
    if (e.state === 'flip') {
      e.vy += GRAV; if (e.vy > TERM) e.vy = TERM;
      e.y += e.vy; e.x += e.vx;
      return;
    }
    if (e.state === 'shell') {
      fall(e);
      if (e.vx !== 0) {                            // sliding shell
        var d = e.vx > 0 ? 1 : -1;
        if (wallAhead(e, d)) { e.vx = -e.vx; sfx('bump'); }
        e.x += e.vx;
        for (var i = 0; i < G.ents.length; i++) {  // shell kills walkers
          var o = G.ents[i];
          if (o === e || o.dead || o.gone) continue;
          var walker = (o.type === 'cop' && o.state !== 'squash' && o.state !== 'flip') ||
                       (o.type === 'swat' && o.state === 'walk');
          if (walker && overlap(e, o)) killEnemy(o, 500);
        }
      }
      return;
    }
    // walking koopa-analog
    var d2 = e.dir || -1;
    e.vx = d2 * SWAT_SPD;
    if (wallAhead(e, d2)) d2 = e.dir = -d2;
    e.x += e.vx;
    fall(e);
  }

  function updBullet(e) {
    e.vy += BULLET_GRAV; if (e.vy > 4) e.vy = 4;
    e.x += e.vx;
    e.y += e.vy;
    if (e.vy > 0) {                                // slight bounce on the floor
      var r = Math.floor((e.y + e.h) / TILE);
      if (rowSolid(e.x, e.x + e.w, r)) { e.y = r * TILE - e.h; e.vy = -2.0; }
    }
    var d = e.vx > 0 ? 1 : -1;                     // die on wall
    var px = (d > 0) ? e.x + e.w + 0.5 : e.x - 0.5;
    if (solidPt(px, e.y + e.h * 0.5) || solidPt(px, e.y + 1)) { e.gone = true; return; }
    var cx = camX();                               // die off-camera
    if (e.x + e.w < cx - 24 || e.x > cx + vw() + 24 || e.y > vh() + 32 || e.t > 240) {
      e.gone = true; return;
    }
    for (var i = 0; i < G.ents.length; i++) {      // die on enemy touch
      var o = G.ents[i];
      if (o === e || o.dead || o.gone) continue;
      var hittable = (o.type === 'cop' && o.state !== 'squash' && o.state !== 'flip') ||
                     o.type === 'swat';
      if (hittable && overlap(e, o)) { G.shootHit(o, e); break; }
    }
  }

  function updItem(e) {
    if (e.state === 'rise') {
      e.riseT++;
      var k = e.riseT / e.riseFrames; if (k > 1) k = 1;
      e.y = e.riseY - e.riseDist * k;
      if (k >= 1) {
        e.state = 'walk'; e.vy = 0;
        e.dir = (G.player && (G.player.x + 8) < (e.x + 8)) ? -1 : 1;
      }
      return;
    }
    if (e.type === 'star') {                       // star bounces along
      var d = e.dir || -1;
      e.vx = d * STAR_SPD;
      if (wallAhead(e, d)) d = e.dir = -d;
      e.x += e.vx;
      fall(e);
      if (e.onGround) e.vy = -3.6;
      return;
    }
    var d2 = e.dir || -1;                          // mushroom / gunpower walk
    e.vx = d2 * ITEM_SPD;
    if (wallAhead(e, d2)) d2 = e.dir = -d2;
    e.x += e.vx;
    fall(e);
  }

  function updCoinPop(e) {
    e.vy += COIN_GRAV;
    e.y += e.vy;
    if ((e.vy > 0 && e.y >= e.startY) || e.t > 48) e.gone = true;
  }

  function updShard(e) {
    e.vy += 0.32;
    e.x += e.vx;
    e.y += e.vy;
    e.rot = (e.rot || 0) + (e.vr || 0);
    if (e.t > 80) e.gone = true;
  }

  function updScore(e) {
    e.y += e.vy;
    e.life--;
    e.alpha = Math.max(0, Math.min(1, e.life / 20));
    if (e.life <= 0) e.gone = true;
  }

  /* ---------------- main update loop (engine calls each frame) -------- */
  function updateEntity(e, cx) {
    e.t++;
    switch (e.type) {
      case 'cop':      updCop(e); break;
      case 'swat':     updSwat(e); break;
      case 'bullet':   updBullet(e); break;
      case 'gunpower':
      case 'mushroom':
      case 'star':     updItem(e); break;
      case 'coinpop':  updCoinPop(e); break;
      case 'shard':    updShard(e); break;
      case 'score':    updScore(e); break;
    }
    if (e.gone) return;
    // global culling
    if (e.type !== 'score' && e.y > vh() + 56) e.gone = true;
    if (e.x + e.w < cx - 48) e.gone = true;
    if (e.x > cx + vw() + 192) e.gone = true;
  }

  G.updateEntity = function (e) { updateEntity(e, camX()); };

  G.updateEnts = function () {
    var ents = G.ents;
    var cx = camX();
    for (var i = ents.length - 1; i >= 0; i--) {
      var e = ents[i];
      if (e.type === 'player') continue;           // engine owns the player
      if (e.gone) { ents.splice(i, 1); continue; }
      updateEntity(e, cx);
      if (e.gone) { ents.splice(i, 1); continue; }
      if (e.dead && e.deadTimer >= 0) {
        e.deadTimer--;
        if (e.deadTimer <= 0) ents.splice(i, 1);
      }
    }
  };
  G.stepEntities = G.updateEnts;                   // convenience alias

  /* ---------------- combat / pickup hooks ---------------- */

  function killEnemy(e, pts) {
    e.dead = true;
    e.state = 'flip';
    e.vx = (Math.random() < 0.5 ? -1 : 1) * 0.7;
    e.vy = -4;
    e.dir = e.vx > 0 ? 1 : -1;
    addScore(pts);
    scorePop(e.x, e.y - 6, pts);
    sfx('stomp');
  }

  G.kickShell = function (e, d) {
    if (!e || e.gone || e.dead) return;
    e.state = 'shell';
    e.vx = (d > 0 ? 1 : -1) * SHELL_SPD;
    sfx('kick');
  };

  G.stomp = function (ent) {
    if (!ent || ent.dead || ent.gone) return;
    sfx('stomp');
    if (ent.type === 'cop') {
      if (ent.state === 'flip') return;
      ent.state = 'squash';                        // flatten ~0.4s then cull
      ent.dead = true;
      ent.deadTimer = 26;
      ent.vx = 0; ent.vy = 0;
      addScore(100);
      scorePop(ent.x, ent.y - 8, 100);
      return;
    }
    if (ent.type === 'swat') {
      if (ent.state === 'walk') {
        ent.state = 'shell';                       // koopa -> shell
        ent.y += 6; ent.w = 16; ent.h = 14; ent.x -= 1;
        ent.vx = 0; ent.dir = -1;
        addScore(100);
        scorePop(ent.x, ent.y - 8, 100);
        return;
      }
      if (ent.state === 'shell') {
        if (ent.vx === 0) {
          var p = G.player, d = 1;
          if (p) d = ((p.x + 8) < (ent.x + 8)) ? 1 : -1;  // kick away from player
          G.kickShell(ent, d);
        } else {
          ent.vx = 0;                              // stomp stops a sliding shell
          sfx('bump');
        }
        return;
      }
    }
    if (ent.pickup) G.pickupItem(ent);             // lenient: stomp = grab item
  };

  G.shootHit = function (ent, bullet) {
    if (bullet) bullet.gone = true;
    if (!ent || ent.gone || ent.dead) return;
    if (ent.type === 'cop') {
      if (ent.state === 'squash' || ent.state === 'flip') return;
      killEnemy(ent, 100);
    } else if (ent.type === 'swat') {
      if (ent.state === 'walk') {
        killEnemy(ent, 100);
      } else if (ent.state === 'shell') {
        var d = (bullet && bullet.vx > 0) ? 1 : -1;
        G.kickShell(ent, d);
      }
    }
  };

  G.pickupItem = function (ent) {
    if (!ent || ent.gone || ent.dead) return;
    var kind = ent.pickup ||
      (ent.type === 'mushroom' ? 'mushroom' : ent.type === 'star' ? 'star' : 'gun');
    ent.gone = true;
    G.playerPowerup(kind);
  };

  G.playerPowerup = function (kind) {
    sfx('powerup');
    var p = G.player;
    if (!p) return;
    if (kind === 'gun') {
      p.gun = 1;
      if (p.ammo == null) p.ammo = 16;             // fallback; engine owns ammo
    } else if (kind === 'mushroom') {
      if (!p.big) {
        p.big = true;
        p.state = 'grow';                          // engine: pause ~36 frames
        p.growT = 36;                              // for the grow animation
        G.powerPause = 36;
      } else {
        addScore(1000);
      }
    } else if (kind === 'star') {
      p.star = 600;                                // ~10s at 60Hz
    }
    addScore(kind === 'gun' ? 200 : 1000);
  };

  /* ---------------- enemy spawn list (contract: canonical 1-1) --------
   * x values are tile columns; pixel x = col * 16. Activation:
   * spawnEnemiesNear(camX) spawns each entry once when its x enters
   * camX + 272. Cops walk left; the x107 entry is the swat.          */
  var COP_COLS = [22, 40, 51, 52.5, 80, 82, 97, 98.5,
                  114, 115.5, 124, 125.5, 128, 129.5, 170, 171];
  G.ENEMY_SPAWNS = [];
  COP_COLS.forEach(function (t) {
    G.ENEMY_SPAWNS.push({ t: t, x: t * TILE, y: 13 * TILE - 16, type: 'cop', spawned: false });
  });
  G.ENEMY_SPAWNS.push({ t: 107, x: 107 * TILE, y: 13 * TILE - 20, type: 'swat', spawned: false });
  G.ENEMY_SPAWNS.sort(function (a, b) { return a.x - b.x; });

  G.spawnEnemiesNear = function (cx) {
    if (cx == null) cx = camX();
    var lim = cx + 272;
    for (var i = 0; i < G.ENEMY_SPAWNS.length; i++) {
      var s = G.ENEMY_SPAWNS[i];
      if (s.spawned) continue;
      if (s.x > lim) break;                        // list is sorted by x
      s.spawned = true;
      G.spawn(s.type, s.x, s.y);
    }
  };

  G.resetEnemies = function () {
    for (var i = 0; i < G.ENEMY_SPAWNS.length; i++) G.ENEMY_SPAWNS[i].spawned = false;
  };

  /* ---------------- character select ---------------- */
  G.selectChar = function (name) {
    var c = (String(name).toLowerCase() === 'lucia') ? 'lucia' : 'jason';
    G.char = c;
    if (G.player) G.player.char = c;
  };

  /* ---------------- mobile touch controls ---------------- */
  var touch = G.touch = { left: false, right: false, jump: false, shoot: false, run: false };

  function isMobile() {
    try {
      if (window.matchMedia && window.matchMedia('(pointer:coarse)').matches) return true;
    } catch (e) { /* ignore */ }
    return ('ontouchstart' in window) || ((navigator.maxTouchPoints || 0) > 0);
  }
  G.isMobile = isMobile();

  function buildTouchOverlay() {
    if (document.getElementById('g-touch-overlay')) return;

    var root = document.createElement('div');
    root.id = 'g-touch-overlay';
    root.setAttribute('aria-hidden', 'true');
    var S = root.style;
    S.position = 'fixed'; S.left = '0'; S.top = '0';
    S.width = '100%'; S.height = '100%';
    S.pointerEvents = 'none';                      // buttons re-enable below
    S.touchAction = 'none';
    S.zIndex = '9999';
    S.webkitUserSelect = 'none'; S.userSelect = 'none';
    S.webkitTapHighlightColor = 'transparent';
    S.overflow = 'hidden';

    function mkBtn(txt, cap, pos, size, font) {
      var b = document.createElement('div');
      b.style.cssText =
        'position:absolute;pointer-events:auto;touch-action:none;' +
        '-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;' +
        '-webkit-tap-highlight-color:transparent;' +
        'display:flex;flex-direction:column;align-items:center;justify-content:center;' +
        'border-radius:50%;color:rgba(255,255,255,.85);' +
        'font-family:monospace,monospace;' +
        'background:rgba(255,255,255,.10);border:2px solid rgba(255,255,255,.30);' +
        'box-shadow:0 2px 8px rgba(0,0,0,.35);' +
        'width:' + size + 'px;height:' + size + 'px;font-size:' + font + 'px;' + pos;
      var l = document.createElement('div');
      l.textContent = txt;
      l.style.cssText = 'font-weight:bold;line-height:1;pointer-events:none;';
      b.appendChild(l);
      if (cap) {
        var c = document.createElement('div');
        c.textContent = cap;
        c.style.cssText = 'font-size:8px;letter-spacing:1px;opacity:.7;margin-top:2px;pointer-events:none;';
        b.appendChild(c);
      }
      root.appendChild(b);
      return b;
    }

    // multi-touch: each button tracks its own pointer ids, captures them so
    // dragging off the button still delivers pointerup.
    function bind(el, keys) {
      var ids = [];
      function setState(on) {
        for (var i = 0; i < keys.length; i++) touch[keys[i]] = on;
        el.style.background = on ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.10)';
        el.style.borderColor = on ? 'rgba(255,255,255,.7)' : 'rgba(255,255,255,.30)';
      }
      el.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        if (ids.indexOf(ev.pointerId) < 0) ids.push(ev.pointerId);
        try { el.setPointerCapture(ev.pointerId); } catch (e2) { /* ok */ }
        setState(true);
      });
      function release(ev) {
        var i = ids.indexOf(ev.pointerId);
        if (i >= 0) ids.splice(i, 1);
        if (!ids.length) setState(false);
      }
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', release);
      el.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    }

    var padL = mkBtn('\u25C0', null, 'left:18px;bottom:calc(26px + env(safe-area-inset-bottom));', 64, 26);
    var padR = mkBtn('\u25B6', null, 'left:98px;bottom:calc(26px + env(safe-area-inset-bottom));', 64, 26);
    var btnB = mkBtn('B', 'RUN\u00B7FIRE', 'right:110px;bottom:calc(52px + env(safe-area-inset-bottom));', 68, 26);
    var btnA = mkBtn('A', 'JUMP', 'right:20px;bottom:calc(22px + env(safe-area-inset-bottom));', 76, 30);

    bind(padL, ['left']);
    bind(padR, ['right']);
    bind(btnB, ['shoot', 'run']);                  // B = RUN + SHOOT
    bind(btnA, ['jump']);                          // raw held boolean; engine
                                                   // derives the jump edge itself

    // keep page gestures (scroll / pull-to-refresh / double-tap zoom) away
    // from the game surface while allowing normal pointer events elsewhere.
    document.addEventListener('touchmove', function (ev) {
      var t = ev.target;
      var onGame = t && ((t.id === 'g-touch-overlay') ||
        (t.closest && t.closest('#g-touch-overlay')) || t.tagName === 'CANVAS');
      if (onGame && ev.cancelable) ev.preventDefault();
    }, { passive: false });

    /* one-time rotate-to-landscape hint (portrait only) */
    var hintEl = null, hintedOnce = false;
    function isPortrait() {
      try {
        if (window.matchMedia) return window.matchMedia('(orientation:portrait)').matches;
      } catch (e) { /* ignore */ }
      return window.innerHeight > window.innerWidth;
    }
    function showHint() {
      if (hintedOnce) return;
      hintedOnce = true;
      hintEl = document.createElement('div');
      hintEl.textContent = '\u27F3 Rotate to landscape for the best view';
      hintEl.style.cssText =
        'position:absolute;top:calc(10px + env(safe-area-inset-top));left:50%;' +
        'transform:translateX(-50%);pointer-events:none;white-space:nowrap;' +
        'background:rgba(0,0,0,.65);color:#fff;font:12px/1.4 monospace,sans-serif;' +
        'padding:8px 14px;border-radius:16px;opacity:1;transition:opacity .8s;';
      root.appendChild(hintEl);
      setTimeout(function () {
        if (hintEl) {
          hintEl.style.opacity = '0';
          setTimeout(function () {
            if (hintEl && hintEl.parentNode) hintEl.parentNode.removeChild(hintEl);
            hintEl = null;
          }, 900);
        }
      }, 4500);
    }
    function checkOrient() { if (isPortrait()) showHint(); }
    window.addEventListener('orientationchange', function () { setTimeout(checkOrient, 150); });
    try {
      if (window.matchMedia) {
        var mq = window.matchMedia('(orientation:portrait)');
        if (mq.addEventListener) mq.addEventListener('change', checkOrient);
        else if (mq.addListener) mq.addListener(checkOrient);
      }
    } catch (e) { /* ignore */ }
    if (isPortrait()) showHint();

    (document.body || document.documentElement).appendChild(root);
  }

  if (G.isMobile) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', buildTouchOverlay);
    } else {
      buildTouchOverlay();
    }
  }
})();