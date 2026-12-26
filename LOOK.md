# LOOK v2 — "VICE NEON" visual overhaul contract

Goal: transform the current muted/dead look into a vivid, modern Miami neon night. Character SILHOUETTES
and proportions must NOT change (same 12x15 / 12x28 pixel bodies, same cop/swat shapes — recolor + relight only).

## Architecture (decided, do not redesign)
Two stacked canvases, both 256x240 internal, scaled together:
1. `#bg` — WebGL2, driven by px-scene.js (pixelcore engine). Renders EVERYTHING behind the play plane:
   sky gradient bands (dusk purple -> hot horizon), low sun/moon, 3 parallax skyline planes (far silhouettes,
   mid buildings with lit windows + NEON SIGNS, near deco facades), palm trees (animated sway), street lamps
   with computed light pools, wet-road reflection band at the horizon line, bloom on emissives.
   API: `G.PXS.init(bgCanvas)` once; `G.PXS.draw(camX, timeSeconds)` each frame.
2. `#game` — existing 2D canvas made transparent (clearRect, no bg fill). render.js draws tiles/entities/
   player/HUD/overlays on top, restyled to the neon palette below.

Load order in index.html: pixelcore engine modules are ES modules — px-scene.js must be built as a SINGLE
self-contained classic script that inlines/bundles what it needs from the engine (or uses the engine's
pixelcore.js bundle if one exists — check assets/engine/pixelcore.js). NO import maps, no type=module in the
final single-file build. If bundling is infeasible, fall back to: px-scene.js implements the same LOOK with
2D canvas (gradient bands, layered silhouettes, 'lighter'-composite neon glow, lamp pools via radial gradients)
— the LOOK is the contract, pixelcore is the preferred means.

## Palette (vivid Miami neon night — this fixes "dead colors")
- Sky: top #1a0b3d (deep violet) -> #4a1560 -> #8a2a6e -> horizon #ff5e5b/#ff8a5c glow band
- Sun/moon: big low #ffd23f disc with horizontal scanline gaps (synthwave), reflection streak below horizon
- Neon signs: HOT PINK #ff2e88, CYAN #2de2e6, amber #ffb703 — emissive, with computed glow
- Skyline far: #2a1440 silhouettes; mid: #3d1e5c buildings, windows #ffd23f lit / #2de2e6 some; near: #55246e
- Palms: near-black #14092b silhouettes against the glow
- Ground/road: wet asphalt #241a38 with pink/cyan lamp REFLECTIONS (vertical smeared streaks under each light)
- Tiles (2D fg): bricks #b06ab0/#7a3f8f w/ pink mortar highlight; ground: asphalt w/ neon-pink curb line + cyan
  edge; ? blocks: #ffd23f body, HOT PINK '?' glyph, white-hot core pixel, additive halo; pipes: cyan #2de2e6
  body, deep #0f6f7a shade, white specular stripe; used blocks: #3a2a55; flagpole: chrome #e8e8ff w/ PINK flag
- Player Jason: keep shape; tank #f5f2ff (bright), shorts #ffd23f, skin warm, hair #d4913f, rim-light 1px
  cyan on the leading edge. Lucia: top #ff2e88, jeans #2de2e6-tinted denim, gold hoops brighter.
- Cop: navy #1d2a5c w/ cyan badge glint, red-blue emergency glow tint alternately (subtle, 2-frame).
- HUD: white -> #f8f8ff w/ pink drop shadow (1px offset), coin icon gold w/ glow.
- Title screen: big "JASON & LUCIA" in #ff2e88 w/ cyan offset shadow, "VICE STREETS" in #2de2e6, palm +
  skyline behind, scanline shimmer.

## Foreground glow rules (2D layer)
- Use `ctx.globalCompositeOperation='lighter'` + radial gradients for halos on: ? blocks, coins, lamp heads
  (drawn in fg? no — lamps live in bg), player gun muzzle flash, star pickup, flagpole top.
- Keep halos 2-6px, subtle; sprite cores stay crisp (no blur on character bodies).
- Optional global fg overlay: 6% scanlines + vignette via CSS on the wrap (child C).

## Files & ownership
- px-scene.js — child A (bg world, WebGL2-pixelcore or 2D-fallback, API above, seeded rng only)
- render.js — child B (full rewrite of visual style; KEEP every exported symbol and call signature:
  G.draw(ctx) same behavior/order, same overlay states, reads same G.* fields)
- index.html + main.js — child C (stacked canvases, transparent fg, CSS glow/vignette/scanlines, resize
  scaling BOTH canvases identically; keep all game glue logic untouched)
- px-fx.js — child D (particle/lighting FX layer over the 2D fg, scan-based triggers, G.FX API below)
- stage shell — child E (after C): full-window 16:9 presentation at >=1920x1080 output:
  the 256x240 game frame scales to fill viewport HEIGHT (non-integer scale allowed, crisp edges via
  image-rendering:pixelated), the side letterbox areas become animated ambience: stretched neon skyline
  glow, floating bokeh/ember particles, slow palm silhouettes, magenta/cyan gradient wash — NOT black.
  'F' key or button toggles fullscreen (requestFullscreen on the stage). All three canvases (stage, bg,
  game) scale together; the stage canvas is the 1920x1080+ output surface that everything composites into.
- CONTRACT.md (gameplay API) unchanged. Engine local at pixelcore-repo/skills/pixelcore/.

## G.FX API (child D)
G.FX.init() once; G.FX.update(dt) + G.FX.drawOver(ctx, camX) called from main loop (wrapped defensively).
Scan-based triggers (compare ents snapshot each frame — no engine edits): bullet spawn -> muzzle flash +
shell casing spark; cop/shot death -> neon spark burst (pink/cyan); stomp -> dust puff; block bump ->
small chip particles; star active -> trailing sparkles on player; powerup collect -> rising glow motes.
Plus ALWAYS-ON ambience: sparse floating dust/bokeh drifting in lamp glow, occasional passing car light
streak on the road band. Whole-px motion, seeded rng, pooled (max ~200 particles), zero allocations in
steady state. Particles respect neon palette (pink #ff2e88, cyan #2de2e6, amber #ffb703, white-hot).

## Verification (each child)
node -e "new Function(require('fs').readFileSync('<file>','utf8'))" for syntax. Parent integrates and
screenshots in a real browser; expect one look-iteration round after.
