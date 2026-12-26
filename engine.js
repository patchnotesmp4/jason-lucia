/* =====================================================================
 * engine.js — Jason & Lucia: Vice Streets
 * Core engine: input manager, fixed 60Hz G.step(), SMB-tuned physics,
 * AABB tile collision, head-bump blocks, entity physics, camera,
 * player states (small/big/star/gun), damage/death/respawn, flagpole
 * win, HUD, and tiny lazy WebAudio blips.
 *
 * Single IIFE. Writes only to G.*. Reads G.LEVEL / G.QCONTENTS /
 * G.touch at runtime, and calls G.spawn / G.stomp / G.shootHit /
 * G.playerPowerup (defined by entities.js). Entity-specific AI
 * (cop walking, shell kicks, powerup movement) is NOT here — the
 * engine calls a behavior hook per entity, in this priority order:
 *   G.ENTBEHAVE[ent.type](ent)  ->  G.entUpdate(ent)  ->  ent.behave(ent)
 *   ->  ent.update(ent)  ->  ent.step(ent)
 * (first one found wins). The hook runs BEFORE shared physics each
 * frame; the engine then applies gravity, integration, tile
 * collision, and sets ent.onGround / ent.hitWall for the AI to read.
 * ===================================================================== */
(function(){
'use strict';

/* ---------------- constants ---------------- */
var T = 16;
G.TILE = T;
G.VW = 256;
G.VH = 240;

G.PHY = {
  walkMax: 1.5,        /* px/frame */
  runMax: 2.5,
  accel: 0.07,         /* walk accel */
  runAccel: 0.11,      /* run accel */
  skid: 0.2,           /* skid-turn decel */
  friction: 0.09,      /* ground slide-to-stop */
  gravUp: 0.42,        /* rising while jump held (softened for taller jump) */
  gravDown: 0.9,       /* falling or jump released (variable jump) */
  jumpSmall: -7.9,     /* small jump impulse (~74px max rise) */
  runJumpBonus: -0.3,  /* extra while running (running jump -8.2, ~80px) */
  bigJumpBonus: -0.15, /* extra while big */
  terminal: 4.5,
  stompBounce: -4.5,
  stompBounceHeld: -7.0,
  bulletSpeed: 4,
  shootCdFrames: 9     /* ~150ms */
};

var SMALL = { w: 12, h: 15 };
var BIG   = { w: 12, h: 28 };
var GROUND_TOP = 13 * T;          /* rows 13-14 are ground */
var INVULN_FRAMES = 120;          /* 2s after shrink */
var STAR_FRAMES = 600;            /* ~10s */
var DEATH_FRAMES = 130;           /* ~2s respawn delay */
var TIME_TICK = 24;               /* 1 time unit per 0.4s */

/* ---------------- shared state ---------------- */
G.CTRL = {
  left:false, right:false, down:false, run:false, jump:false, shoot:false,
  jumpPressed:false, shootPressed:false,
  _pj:false, _ps:false
};
G.state = 'title';                /* title | play | dead | win */
G.hud = { score:0, coins:0, time:400, lives:3, world:'1-1' };
G.cam = { x:0, y:0 };
G.tiles = [];                     /* [row][col] {ch,contents,used,bumped,bumpT,count} */
G.ents = [];
G.player = null;
G.levelCols = 212;
G.poleX = 198 * T;
G.castleX = 202 * T;
G.winPhase = '';                  /* slide | walk | clear */
G.clearT = 0;
G.shootCd = 0;
G.timeFrames = 0;
G.deathTimer = 0;
G._tiles0 = null;

/* ---------------- audio (lazy WebAudio) ---------------- */
var AC = null;
function ensureAC(){
  if (!AC) {
    var C = window.AudioContext || window.webkitAudioContext;
    if (C) { try { AC = new C(); } catch (e) { AC = null; } }
  }
  if (AC && AC.state === 'suspended' && AC.resume) { try { AC.resume(); } catch (e) {} }
}
function beep(f0, f1, dur, type, vol, delay){
  if (!AC) return;
  try {
    var t0 = AC.currentTime + (delay || 0);
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(Math.max(30, f0), t0);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t0 + dur);
    g.gain.setValueAtTime(vol || 0.11, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  } catch (e) {}
}
function noiseBurst(dur, vol){
  if (!AC) return;
  try {
    var n = Math.max(1, Math.floor(AC.sampleRate * dur));
    var buf = AC.createBuffer(1, n, AC.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = AC.createBufferSource(); s.buffer = buf;
    var g = AC.createGain(); g.gain.value = vol || 0.1;
    s.connect(g); g.connect(AC.destination); s.start();
  } catch (e) {}
}
G.sound = function(name){
  ensureAC();
  if (!AC) return;
  switch (name) {
    case 'jump':    beep(310, 620, 0.16, 'square', 0.10); break;
    case 'coin':    beep(988, 988, 0.06, 'square', 0.10);
                    beep(1319, 1319, 0.30, 'square', 0.10, 0.06); break;
    case 'stomp':   noiseBurst(0.08, 0.12); beep(220, 90, 0.10, 'triangle', 0.12); break;
    case 'powerup': beep(523, 523, 0.05, 'square', 0.10);
                    beep(659, 659, 0.05, 'square', 0.10, 0.05);
                    beep(784, 784, 0.05, 'square', 0.10, 0.10);
                    beep(1047, 1047, 0.14, 'square', 0.10, 0.15); break;
    case 'sprout':  beep(392, 784, 0.25, 'square', 0.10); break;
    case 'shoot':   beep(880, 220, 0.08, 'sawtooth', 0.08); break;
    case 'death':   beep(494, 494, 0.09, 'square', 0.11);
                    beep(370, 370, 0.09, 'square', 0.11, 0.10);
                    beep(311, 311, 0.09, 'square', 0.11, 0.20);
                    beep(262, 80, 0.45, 'square', 0.11, 0.30); break;
    case '1up':     beep(660, 660, 0.07, 'square', 0.10);
                    beep(880, 880, 0.07, 'square', 0.10, 0.08);
                    beep(1047, 1047, 0.07, 'square', 0.10, 0.16);
                    beep(1319, 1319, 0.20, 'square', 0.10, 0.24); break;
    case 'bump':    beep(160, 110, 0.07, 'square', 0.12); break;
    case 'brick':   noiseBurst(0.18, 0.14); beep(140, 60, 0.15, 'triangle', 0.12); break;
    case 'shrink':  beep(700, 180, 0.22, 'square', 0.10); break;
    case 'kick':    beep(260, 130, 0.08, 'square', 0.10); break;
    case 'flag':    beep(520, 1560, 0.35, 'square', 0.09); break;
    case 'win':     beep(523, 523, 0.10, 'square', 0.10);
                    beep(659, 659, 0.10, 'square', 0.10, 0.11);
                    beep(784, 784, 0.10, 'square', 0.10, 0.22);
                    beep(1047, 1047, 0.10, 'square', 0.10, 0.33);
                    beep(784, 784, 0.10, 'square', 0.10, 0.44);
                    beep(1047, 1047, 0.30, 'square', 0.10, 0.55); break;
    default:        beep(200, 150, 0.06, 'square', 0.08); break;
  }
};
function sound(n){ G.sound(n); }

/* ---------------- input ---------------- */
var keys = { left:0, right:0, down:0, run:0, jump:0, shoot:0 };
var KEYMAP = {
  ArrowLeft:'left',  KeyA:'left',  a:'left',  A:'left',
  ArrowRight:'right',KeyD:'right', d:'right', D:'right',
  ArrowDown:'down',  KeyS:'down',  s:'down',  S:'down',
  ShiftLeft:'run',   ShiftRight:'run', Shift:'run',
  Space:'jump',      ArrowUp:'jump', KeyW:'jump', w:'jump', W:'jump', ' ':'jump',
  KeyF:'shoot',      f:'shoot',      F:'shoot'
};
var inputBound = false;
function onKeyDown(ev){
  ensureAC(); /* lazy AudioContext on first input */
  var k = KEYMAP[ev.code] || (ev.key != null ? KEYMAP[ev.key] : null);
  if (k) {
    keys[k] = 1;
    if (ev.code === 'Space' || (ev.code && ev.code.indexOf('Arrow') === 0)) {
      if (ev.preventDefault) ev.preventDefault();
    }
  }
}
function onKeyUp(ev){
  var k = KEYMAP[ev.code] || (ev.key != null ? KEYMAP[ev.key] : null);
  if (k) keys[k] = 0;
}
function bindInput(){
  if (inputBound) return;
  inputBound = true;
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('pointerdown', ensureAC);
}
function mergeInput(){
  var t = G.touch || {}, c = G.CTRL;
  c.left  = !!keys.left  || !!t.left;
  c.right = !!keys.right || !!t.right;
  c.down  = !!keys.down  || !!t.down;
  c.run   = !!keys.run   || !!t.run;
  c.jump  = !!keys.jump  || !!t.jump;
  c.shoot = !!keys.shoot || !!t.shoot;
  /* single-frame edge flags */
  c.jumpPressed  = c.jump  && !c._pj;
  c.shootPressed = c.shoot && !c._ps;
  c._pj = c.jump;
  c._ps = c.shoot;
}

/* ---------------- tiles ---------------- */
function contentsFor(ch){
  if (ch === '?') return (G.QCONTENTS || 'coin');
  if (ch === 'M') return 'gun';
  if (ch === '1') return 'mushroom';
  if (ch === 'S') return 'star';
  if (ch === 'C') return 'coin';
  if (ch === 'H') return '1up';
  return null;
}
function buildTiles(){
  var rows = (G.LEVEL && G.LEVEL.rows) || [];
  var tiles = [], cols = 0, r, c;
  for (r = 0; r < 15; r++) {
    var line = rows[r] || '';
    if (line.length > cols) cols = line.length;
  }
  if (!cols) cols = 212;
  for (r = 0; r < 15; r++) {
    var line2 = rows[r] || '';
    var row = [];
    for (c = 0; c < cols; c++) {
      var ch = line2.charAt(c) || '.';
      row.push({ ch: ch, contents: contentsFor(ch), used: false,
                 bumped: false, bumpT: 0, count: 0 });
    }
    tiles.push(row);
  }
  G.tiles = tiles;
  G.levelCols = cols;
}
function cloneTiles(src){
  return src.map(function(row){
    return row.map(function(t){
      return { ch:t.ch, contents:t.contents, used:t.used,
               bumped:false, bumpT:0, count:t.count };
    });
  });
}
function tileAt(c, r){
  if (r < 0 || r > 14 || c < 0 || c >= G.levelCols || !G.tiles[r]) return null;
  return G.tiles[r][c];
}
G.tileAt = tileAt;
function isSolid(ch){ return !!ch && ch !== '.' && ch !== 'F' && ch !== 'X'; }
function isBumpable(ch){
  return ch === 'B' || ch === '?' || ch === 'M' || ch === 'S' ||
         ch === 'C' || ch === '1' || ch === 'H';
}
function findMarkers(){
  var pf = false, cx = false;
  G.poleX = 198 * T; G.castleX = 202 * T;
  for (var r = 0; r < G.tiles.length; r++) {
    for (var c = 0; c < G.tiles[r].length; c++) {
      var ch = G.tiles[r][c].ch;
      if (ch === 'F' && !pf) { G.poleX = c * T; pf = true; }
      if (ch === 'X' && !cx) { G.castleX = c * T; cx = true; }
    }
  }
}

/* ---------------- helpers ---------------- */
function spawnEnt(type, x, y, opts){
  if (typeof G.spawn === 'function') return G.spawn(type, x, y, opts);
  return null;
}
function addScore(n){
  G.hud.score += n;
  if (G.hud.score > 999999) G.hud.score = 999999;
}
function addCoins(){
  G.hud.coins++;
  addScore(200);
  if (G.hud.coins % 100 === 0) { G.hud.lives++; sound('1up'); }
}
function aabb(a, b){
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y;
}
function countBullets(){
  var n = 0;
  for (var i = 0; i < G.ents.length; i++) {
    var e = G.ents[i];
    if (e.type === 'bullet' && !e.dead) n++;
  }
  return n;
}

/* ---------------- block bumping ---------------- */
function spawnShards(bx, by){
  for (var k = 0; k < 4; k++) {
    spawnEnt('shard', bx + 2 + (k % 2) * 7, by + 2 + ((k >> 1) & 1) * 7, {
      vx: (k < 2 ? -1 : 1) * (0.8 + 0.4 * k),
      vy: -3.5 - (k % 2)
    });
  }
}
function coinFromBlock(bx, by){
  addCoins();
  sound('coin');
  spawnEnt('coinpop', bx + 2, by - 14, {});
}
G.bumpBlock = function(col, row){
  var t = tileAt(col, row);
  if (!t) return;
  var ch = t.ch;
  if (!isBumpable(ch)) return;
  var bx = col * T, by = row * T;

  if (t.used) { /* empty / spent block: little bounce only */
    t.bumped = true; t.bumpT = 10;
    sound('bump');
    return;
  }
  t.bumped = true; t.bumpT = 10;

  switch (ch) {
    case '?':
      t.used = true;
      if (t.contents === 'gun') { spawnEnt('gunpower', bx, by, {}); sound('sprout'); }
      else if (t.contents === 'mushroom') { spawnEnt('mushroom', bx, by, {}); sound('sprout'); }
      else if (t.contents === 'star') { spawnEnt('star', bx, by, {}); sound('sprout'); }
      else { coinFromBlock(bx, by); }
      break;
    case 'M':
      t.used = true;
      spawnEnt('gunpower', bx, by, {});
      sound('sprout');
      break;
    case '1':
      t.used = true;
      if (G.player && G.player.big) coinFromBlock(bx, by);
      else { spawnEnt('mushroom', bx, by, {}); sound('sprout'); }
      break;
    case 'S':
      t.used = true;
      spawnEnt('star', bx, by, {});
      sound('sprout');
      break;
    case 'C':
      t.count++;
      if (t.count <= 4) coinFromBlock(bx, by);
      else { t.used = true; sound('bump'); }
      break;
    case 'H':
      t.used = true;
      G.hud.lives++;
      sound('1up');
      break;
    case 'B':
      if (G.player && G.player.big) {
        /* brick break ONLY when big */
        t.ch = '.'; t.contents = null; t.used = true;
        spawnShards(bx, by);
        addScore(50);
        sound('brick');
      } else {
        sound('bump');
      }
      break;
  }
};

/* ---------------- AABB tile collision ---------------- */
function moveX(e){
  e.hitWall = false;
  if (!e.vx) return;
  e.x += e.vx;
  var r0 = Math.floor(e.y / T);
  var r1 = Math.floor((e.y + e.h - 0.01) / T);
  var r, t;
  if (e.vx > 0) {
    var c = Math.floor((e.x + e.w - 0.001) / T);
    for (r = r0; r <= r1; r++) {
      t = tileAt(c, r);
      if (t && isSolid(t.ch)) {
        e.x = c * T - e.w; e.vx = 0; e.hitWall = true; break;
      }
    }
  } else {
    var c2 = Math.floor(e.x / T);
    for (r = r0; r <= r1; r++) {
      t = tileAt(c2, r);
      if (t && isSolid(t.ch)) {
        e.x = (c2 + 1) * T; e.vx = 0; e.hitWall = true; break;
      }
    }
  }
}
function moveY(e, isPlayer){
  e.onGround = false;
  e.y += e.vy;
  var c0 = Math.floor(e.x / T);
  var c1 = Math.floor((e.x + e.w - 0.01) / T);
  var cc, t;
  if (e.vy > 0) {
    var r = Math.floor((e.y + e.h - 0.001) / T);
    for (cc = c0; cc <= c1; cc++) {
      t = tileAt(cc, r);
      if (t && isSolid(t.ch)) {
        e.y = r * T - e.h; e.vy = 0; e.onGround = true; break;
      }
    }
  } else if (e.vy < 0) {
    var r2 = Math.floor(e.y / T);
    var bestC = -1, bestOv = 0, anySolid = false, row = r2;
    for (cc = c0; cc <= c1; cc++) {
      t = tileAt(cc, r2);
      if (!t || !isSolid(t.ch)) continue;
      anySolid = true;
      if (isBumpable(t.ch)) {
        var ov = Math.min(e.x + e.w, (cc + 1) * T) - Math.max(e.x, cc * T);
        if (ov > bestOv) { bestOv = ov; bestC = cc; }
      }
    }
    /* head-bump grace: apex landed just under a block bottom (row r2 empty
       of solids) — probe the row above (r2-1) so near-misses still connect */
    if (bestC < 0 && !anySolid) {
      var r1 = r2 - 1;
      for (cc = c0; cc <= c1; cc++) {
        t = tileAt(cc, r1);
        if (!t || !isSolid(t.ch) || !isBumpable(t.ch)) continue;
        var ov1 = Math.min(e.x + e.w, (cc + 1) * T) - Math.max(e.x, cc * T);
        if (ov1 > bestOv) { bestOv = ov1; bestC = cc; row = r1; }
      }
    }
    if (bestC >= 0) {
      e.y = (row + 1) * T;
      e.vy = 0.5; /* small downward bounce off the block */
      if (isPlayer && typeof G.bumpBlock === 'function') G.bumpBlock(bestC, row);
    } else if (anySolid) {
      e.y = (r2 + 1) * T;
      e.vy = 0;
    }
  }
}

/* ---------------- player lifecycle ---------------- */
function spawnPlayer(keepGun){
  var old = G.player;
  var p = {
    x: 40, y: GROUND_TOP - SMALL.h,
    w: SMALL.w, h: SMALL.h,
    vx: 0, vy: 0, py: 0,
    type: 'player', onGround: false, hitWall: false, dead: false,
    big: false, star: 0, gun: 0, ammo: 0,
    invuln: 0, facing: 1, state: 'idle'
  };
  if (keepGun && old) { p.gun = old.gun || 0; p.ammo = old.ammo || 0; }
  G.player = p;
  G.ents.push(p);
}
function respawn(){
  G.tiles = cloneTiles(G._tiles0);
  findMarkers();
  G.ents = [];
  spawnPlayer(true);
  G.player.invuln = INVULN_FRAMES;
  G.cam.x = 0;
  G.hud.time = 400;
  G.timeFrames = 0;
  G.state = 'play';
  G.winPhase = '';
  G.shootCd = 0;
  if (typeof G.onRespawn === 'function') {
    try { G.onRespawn(); } catch (e) {}
  }
}
G.respawnLevel = respawn;

G.init = function(){
  bindInput();
  buildTiles();
  G._tiles0 = cloneTiles(G.tiles);
  findMarkers();
  G.ents = [];
  G.hud = { score: 0, coins: 0, time: 400, lives: 3, world: '1-1' };
  G.cam = { x: 0, y: 0 };
  G.state = 'play';
  G.winPhase = '';
  G.clearT = 0;
  G.shootCd = 0;
  G.timeFrames = 0;
  G.deathTimer = 0;
  spawnPlayer(false);
};
G.reset = function(){ G.init(); };

/* ---------------- player step ---------------- */
function stepPlayer(){
  var p = G.player, c = G.CTRL, PH = G.PHY;
  p.py = p.y;

  /* horizontal: momentum, skid turn, friction */
  var maxSp = c.run ? PH.runMax : PH.walkMax;
  var acc = c.run ? PH.runAccel : PH.accel;
  var dir = (c.right ? 1 : 0) - (c.left ? 1 : 0);
  if (dir !== 0) {
    if (p.onGround && dir * p.vx < -0.3 && Math.abs(p.vx) > 0.3) {
      p.vx += dir * PH.skid; /* skidding: turning against momentum */
    } else {
      p.vx += dir * acc;
      if (p.vx > maxSp) p.vx = maxSp;
      if (p.vx < -maxSp) p.vx = -maxSp;
    }
    p.facing = dir;
  } else if (p.onGround && p.vx !== 0) {
    if (p.vx > 0) { p.vx -= PH.friction; if (p.vx < 0) p.vx = 0; }
    else { p.vx += PH.friction; if (p.vx > 0) p.vx = 0; }
  }

  /* jump: variable height via jump-held gravity below */
  if (c.jumpPressed && p.onGround) {
    var imp = PH.jumpSmall;
    if (c.run && Math.abs(p.vx) > PH.walkMax) imp += PH.runJumpBonus;
    if (p.big) imp += PH.bigJumpBonus;
    p.vy = imp;
    p.onGround = false;
    sound('jump');
  }

  /* gravity: 0.45 while rising with jump held, else 0.9 */
  var g = (p.vy < 0 && c.jump) ? PH.gravUp : PH.gravDown;
  p.vy += g;
  if (p.vy > PH.terminal) p.vy = PH.terminal;

  moveX(p);
  moveY(p, true);

  /* camera clamps: never left of camera, never out of level */
  if (p.x < G.cam.x) p.x = G.cam.x;
  var maxX = G.levelCols * T - p.w;
  if (p.x > maxX) p.x = maxX;

  /* animation state (render may read p.state) */
  if (!p.onGround) p.state = 'jump';
  else if (dir !== 0 && p.onGround && dir * p.vx < -0.3 && Math.abs(p.vx) > 0.3) p.state = 'skid';
  else if (dir !== 0 && Math.abs(p.vx) > 0.2) p.state = (Math.abs(p.vx) > PH.walkMax + 0.01) ? 'run' : 'walk';
  else p.state = 'idle';

  /* timers */
  if (p.star > 0) p.star--;
  if (p.invuln > 0) p.invuln--;

  /* shooting: gun + shootPressed, max 2 bullets alive, ~150ms cooldown */
  if (p.gun > 0 && c.shootPressed && G.shootCd <= 0 && countBullets() < 2) {
    var bx = (p.facing > 0) ? p.x + p.w : p.x - 4;
    spawnEnt('bullet', bx, p.y + 4, {
      vx: p.facing * PH.bulletSpeed, dir: p.facing, from: 'player'
    });
    G.shootCd = PH.shootCdFrames;
    sound('shoot');
  }

  /* win: touch flagpole column */
  checkFlag();

  /* fall below screen = death */
  if (G.state === 'play' && p.y > G.VH + 8) die();
}

function checkFlag(){
  var p = G.player;
  var c0 = Math.floor(p.x / T);
  var c1 = Math.floor((p.x + p.w - 0.01) / T);
  var r0 = Math.floor(p.y / T);
  var r1 = Math.floor((p.y + p.h - 0.01) / T);
  for (var r = r0; r <= r1; r++) {
    for (var c = c0; c <= c1; c++) {
      var t = tileAt(c, r);
      if (t && t.ch === 'F') { startWin(c); return; }
    }
  }
}
function startWin(col){
  G.state = 'win';
  G.winPhase = 'slide';
  var p = G.player;
  /* score by grab height: higher = more (up to 5000 near the top) */
  var frac = (GROUND_TOP - (p.y + p.h)) / (GROUND_TOP - 3 * T);
  if (frac < 0) frac = 0;
  if (frac > 1) frac = 1;
  var pts = [100, 200, 400, 800, 1000, 2000, 4000, 5000];
  var idx = Math.floor(frac * 7.99);
  if (idx > 7) idx = 7;
  addScore(pts[idx]);
  p.x = col * T + 8 - p.w / 2;
  p.vx = 0; p.vy = 0;
  p.facing = 1;
  p.state = 'flag';
  sound('flag');
}
function stepWin(){
  var p = G.player;
  p.py = p.y;
  if (G.winPhase === 'slide') {
    p.y += 3;
    if (p.y + p.h >= GROUND_TOP) {
      p.y = GROUND_TOP - p.h;
      G.winPhase = 'walk';
      sound('win');
    }
  } else if (G.winPhase === 'walk') {
    p.vy += G.PHY.gravDown;
    if (p.vy > G.PHY.terminal) p.vy = G.PHY.terminal;
    p.vx = 1.5;
    p.facing = 1;
    p.state = 'walk';
    moveX(p);
    moveY(p, false);
    if (p.x >= G.castleX - p.w - 2) {
      p.x = G.castleX - p.w - 2;
      p.vx = 0;
      p.state = 'idle';
      G.winPhase = 'clear';
      G.clearT = 240;
    }
  } else if (G.winPhase === 'clear') {
    if (G.clearT > 0) G.clearT--;
    p.vy += G.PHY.gravDown;
    if (p.vy > G.PHY.terminal) p.vy = G.PHY.terminal;
    moveY(p, false);
  }
}

/* ---------------- death / damage ---------------- */
function die(){
  if (G.state !== 'play') return;
  G.state = 'dead';
  G.deathTimer = DEATH_FRAMES;
  var p = G.player;
  p.vy = -7;   /* death leap */
  p.vx = 0;
  p.state = 'dead';
  sound('death');
}
function stepDead(){
  var p = G.player;
  p.vy += 0.5; /* fall through the world, no tile collision */
  p.y += p.vy;
  G.deathTimer--;
  if (G.deathTimer <= 0) {
    G.hud.lives--;
    if (G.hud.lives <= 0) {
      /* game over: fresh run */
      G.hud.lives = 3;
      G.hud.score = 0;
      G.hud.coins = 0;
    }
    respawn();
  }
}
function hurtPlayer(){
  var p = G.player;
  if (p.invuln > 0 || p.star > 0 || G.state !== 'play') return;
  if (p.big) {
    p.big = false;
    p.y += (BIG.h - SMALL.h);
    p.w = SMALL.w; p.h = SMALL.h;
    p.invuln = INVULN_FRAMES;
    p.state = 'idle';
    sound('shrink');
  } else {
    die();
  }
}
function killEnt(e, score){
  e.dead = true;
  e.fly = true;
  e.deadTimer = 30;
  e.vy = -4;
  e.vx = (G.player ? G.player.facing : 1) * 1.2;
  if (score) addScore(score);
}
function starKill(e){
  if (typeof G.shootHit === 'function') {
    G.shootHit(e, { x: e.x + e.w / 2, y: e.y + e.h / 2, vx: 0, vy: 0,
                    type: 'star', dead: false });
    if (!e.dead) killEnt(e, 200);
  } else {
    killEnt(e, 200);
  }
  sound('stomp');
}
function doStomp(e){
  if (typeof G.stomp === 'function') {
    G.stomp(e);
    if (e.dead && e.deadTimer === undefined) e.deadTimer = 24;
  } else {
    e.dead = true;
    e.squashed = true;
    e.deadTimer = 24; /* ~0.4s squash anim */
    addScore(100);
    sound('stomp');
  }
}
function kickShell(e){
  var p = G.player;
  e.vx = (p.x + p.w / 2 < e.x + e.w / 2) ? 3.5 : -3.5;
  e.hitWall = false;
  sound('kick');
}

/* ---------------- entity step ---------------- */
function entBehavior(e){
  var beh = null;
  if (G.ENTBEHAVE && G.ENTBEHAVE[e.type]) beh = G.ENTBEHAVE[e.type];
  if (beh) { beh(e); return; }
  if (typeof G.entUpdate === 'function') { G.entUpdate(e); return; }
  if (typeof e.behave === 'function') { e.behave(e); return; }
  if (typeof e.update === 'function') { e.update(e); return; }
  if (typeof e.step === 'function') { e.step(e); return; }
}
function stepEnts(){
  var ents = G.ents;
  var PH = G.PHY;
  for (var i = ents.length - 1; i >= 0; i--) {
    var e = ents[i];
    if (e === G.player) continue;

    if (e.dead) {
      e.deadTimer = (e.deadTimer === undefined ? 0 : e.deadTimer) - 1;
      if (e.fly) { e.vy += 0.45; e.x += e.vx; e.y += e.vy; }
      if (e.deadTimer <= 0) ents.splice(i, 1);
      continue;
    }

    entBehavior(e);

    /* shared gravity (entities may set e.nograv or override vy) */
    if (e.nograv !== true && e.type !== 'score') {
      e.vy += PH.gravDown;
      if (e.vy > PH.terminal) e.vy = PH.terminal;
    }
    if (e.type === 'score') { e.y -= 0.5; } /* floating score text */

    moveX(e);
    moveY(e, false);

    if (e.type === 'bullet' && e.hitWall) {
      e.dead = true;
      e.deadTimer = 5;
    }

    /* cull far offscreen */
    if (e.y > G.VH + 80 || e.x + e.w < G.cam.x - 64 ||
        e.x > G.levelCols * T + 64) {
      ents.splice(i, 1);
    }
  }
}

/* ---------------- player-vs-entity overlaps ---------------- */
function overlaps(){
  var p = G.player, ents = G.ents;
  for (var i = ents.length - 1; i >= 0; i--) {
    var e = ents[i];
    if (e === p || e.dead) continue;

    /* bullets vs enemies */
    if (e.type === 'bullet') {
      for (var j = ents.length - 1; j >= 0; j--) {
        var m = ents[j];
        if (m === e || m.dead) continue;
        var hostile = (m.type === 'cop' || m.type === 'swat' ||
                       m.type === 'shell' || m.shell === true || m.enemy === true);
        if (!hostile) continue;
        if (aabb(e, m)) {
          if (typeof G.shootHit === 'function') G.shootHit(m, e);
          else killEnt(m, 200);
          e.dead = true;
          e.deadTimer = 5;
          break;
        }
      }
      continue;
    }

    var isEnemy = (e.type === 'cop' || e.type === 'swat' ||
                   e.type === 'shell' || e.enemy === true);
    var isItem = (e.type === 'mushroom' || e.type === 'gunpower' ||
                  e.type === 'star');

    if (isItem) {
      if (aabb(p, e)) {
        e.dead = true;
        e.deadTimer = 1;
        var kind = (e.type === 'gunpower') ? 'gun' : e.type;
        if (typeof G.playerPowerup === 'function') G.playerPowerup(kind);
      }
      continue;
    }
    if (!isEnemy) continue;

    var eb = { x: e.x + 1, y: e.y + 1, w: e.w - 2, h: e.h - 2 };
    if (!aabb(p, eb)) continue;

    /* star: kill on touch */
    if (p.star > 0) { starKill(e); continue; }

    var isShell = (e.type === 'shell' || e.shell === true);

    /* stomp: falling and feet were above the enemy last frame */
    if (!isShell && p.vy > 0 && (p.py + p.h) <= e.y + 6) {
      doStomp(e);
      p.vy = G.CTRL.jump ? G.PHY.stompBounceHeld : G.PHY.stompBounce;
      p.py = p.y;
      continue;
    }

    if (isShell) {
      /* fast-moving shell hurts; idle shell gets kicked */
      if (Math.abs(e.vx) > 1) hurtPlayer();
      else kickShell(e);
      continue;
    }

    hurtPlayer();
  }
}

/* ---------------- camera / time / hud ---------------- */
function updateCamera(){
  var p = G.player;
  if (!p) return;
  /* right-only scroll: follow when player passes the 112px mark */
  if (p.x - G.cam.x > 112) G.cam.x = p.x - 112;
  if (G.cam.x < 0) G.cam.x = 0;
  var maxCam = G.levelCols * T - G.VW;
  if (maxCam < 0) maxCam = 0;
  if (G.cam.x > maxCam) G.cam.x = maxCam;
}
function stepTime(){
  G.timeFrames++;
  if (G.timeFrames >= TIME_TICK) {
    G.timeFrames = 0;
    G.hud.time--;
    if (G.hud.time <= 0) {
      G.hud.time = 0;
      die();
    }
  }
}

/* ---------------- main fixed-step ---------------- */
G.step = function(){
  mergeInput();
  if (!G.tiles || !G.tiles.length) return;

  /* block bounce anim timers */
  for (var r = 0; r < G.tiles.length; r++) {
    var row = G.tiles[r];
    for (var c = 0; c < row.length; c++) {
      if (row[c].bumpT > 0) row[c].bumpT--;
    }
  }

  if (G.state === 'play') {
    stepTime();
    if (G.state === 'play') stepPlayer();
  } else if (G.state === 'dead') {
    stepDead();
  } else if (G.state === 'win') {
    stepWin();
  }

  if (G.state === 'play' || G.state === 'dead' || G.state === 'win') {
    stepEnts();
    if (G.state === 'play') overlaps();
    updateCamera();
  }

  if (G.shootCd > 0) G.shootCd--;
};

/* ---------------- powerups (hook called by overlaps / entities) ---------------- */
/* Default implementation; entities.js (loaded first) may define its own
   G.playerPowerup — in that case theirs wins and we don't clobber it. */
function defaultPlayerPowerup(kind){
  var p = G.player;
  if (!p) return;
  if (kind === 'mushroom') {
    if (!p.big) {
      p.y -= (BIG.h - SMALL.h);
      p.big = true;
      p.w = BIG.w; p.h = BIG.h;
    }
    addScore(1000);
    sound('powerup');
  } else if (kind === 'gun') {
    if (p.gun > 0) addScore(200);
    else addScore(1000);
    p.gun = 1;
    sound('powerup');
  } else if (kind === 'star') {
    p.star = STAR_FRAMES;
    sound('powerup');
  } else  if (kind === '1up') {
    G.hud.lives++;
    sound('1up');
  }
}
/* entities.js (loaded before engine.js) may own G.playerPowerup; only
   install the default when nobody else defined it. */
if (typeof G.playerPowerup !== 'function') G.playerPowerup = defaultPlayerPowerup;

})();