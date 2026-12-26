# Jason & Lucia: Vice Streets

A pixel-art side-scroller in the shape of Super Mario Bros. World 1-1, rebuilt from scratch as one self-contained browser game — re-themed as a Miami neon night with two playable silhouettes, Jason and Lucia.

No frameworks, no build step, no external assets. Every sprite is drawn programmatically into a 256×240 canvas and scaled up with nearest-neighbour. The backdrop is a separate WebGL2 layer (sunset bands, three parallax skyline planes, neon signs, swaying palms, lamp light pools, wet-road reflection, bloom).

## Run it

Open `index.html` in a browser — that is the whole install. `jason-lucia-vice-streets.html` is the same game flattened into a single file.

A local server is optional but recommended so the WebGL backdrop loads without `file://` restrictions:

    python -m http.server 8000    # then open http://localhost:8000/

## Controls

| Action | Key |
|---|---|
| Move | ← → |
| Run / fire | Shift (run), F (shoot, once the pistol power-up is held) |
| Jump | Space / ↑ |
| Backdrop on/off | B |
| Fullscreen | F11 or the corner button |

Touch devices get an on-screen D-pad plus A/B buttons automatically.

## How it is put together

Plain script files, each one an IIFE writing into a single global namespace `G`; the level, renderer, entity system and fixed-timestep engine stay decoupled behind that contract (`CONTRACT.md` specifies the API and the physics curve — SMB-style momentum, skid, variable jump height). `LOOK.md` specifies the neon palette and the two-layer render split. The loop runs at a fixed 60 Hz with catch-up clamping; the WebGL scene renders behind a transparent foreground canvas, and both are blitted to the visible stage.

Contents: `level.js` (1-1 layout as 15 character-mapped rows), `render.js` (tiles, sprites, HUD), `entities.js` (enemies, power-ups, touch controls), `engine.js` (input, physics, collision, audio blips), `main.js` (boot, loop, scaling), `px-scene.js` + `px-fx.js` (backdrop and effects).

## Credits

Backdrop machinery follows the [pixelcore](https://github.com/xikhar/pixelcore) approach to layered lit pixel scenes; the game code here is original.
