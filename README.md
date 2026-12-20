# Skyglide

A dreamy, procedural, endless 3D flyer for the browser. You steer a glowing
origami paper crane through a golden-hour sky of floating islands, drifting
clouds, ancient ruins, rings, star shards, wind rings and storm clouds.

- **Repository:** https://github.com/BheeshamKS/skyglide
- **Deploy:** static Vite build for Vercel (see [Deploy](#deploy) and
  [docs/DEPLOY.md](docs/DEPLOY.md)).

- **Stack:** Vite + TypeScript + Three.js. No game engine, no external 3D assets,
  no backend, no network calls during play.
- **Visuals:** all models are procedural low-poly geometry. Post-processing:
  subtle bloom, vignette and fog. Sky shader with a looping time-of-day cycle
  (sunset → dusk → night → dawn) and 5 unlockable sky themes.
- **Audio:** procedural WebAudio only (ambient pad, wind, chimes, hits). Starts
  after the first tap or key press.
- **Save data:** localStorage only. Versioned and parsed safely.
- **Progression:** orbs, 6 skins, 5 trails, 5 sky themes, daily streak, 16
  achievements, 3 rotating missions per browser session and a local top-5
  high-score table.

## Run it

Needs Node 20.19+ (or 22.12+) and npm.

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server on `127.0.0.1:5173`. |
| `npm run typecheck` | Strict TypeScript check (`tsc --noEmit`). |
| `npm test` | Run all unit tests (Vitest, pure logic). |
| `npm run build` | Type-check, then build the production bundle into `dist/`. |
| `npm run preview` | Serve the production build on `127.0.0.1:4173`. |

## Controls

| Action | Desktop | Mobile / touch | Tilt (mobile, optional) |
| --- | --- | --- | --- |
| Steer | WASD or arrow keys | Drag anywhere on the game view | Tilt the phone left/right to steer sideways, forward/back to climb or dive |
| Boost | Space (or the on-screen Boost button) | Tap the Boost button, or two-finger tap the game view | Boost button |
| Pause / Resume | P or Esc | No on-screen pause; the run pauses when the tab is hidden | No pause control |
| Start / Play again | Enter, or Play button | Tap Play | Tap Play |

Notes:

- Desktop mouse steering also works: move the pointer away from the screen
  center to steer. There is a small dead zone around the center.
- Touch steering is relative: drag from where your finger touched down. Touching
  a HUD button does not steer the crane.
- Tilt is off by default. Turn on **Settings → Tilt controls**. On iPhone (iOS
  13+) the permission prompt appears when you tap the toggle. If you deny it,
  touch drag still works. On desktop tilt is a silent no-op.
- Only one input source steers at a time: keyboard > touch drag > mouse > tilt.
  Pause, tab hide, window blur and run reset clear all held input.

## Quality settings

Open **Settings → Graphics quality**. Choices are **Auto**, **Low**, **Medium**
and **High**.

| Setting | Pixel ratio cap | Bloom / post passes | Particles | Decor density | Clouds | Shadows | Fog far |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 1 | off | 35 % | 45 % | 14 | off | 82 % |
| Medium | 1.5 | on | 70 % | 75 % | 24 | on* | 94 % |
| High | 2 | on | 100 % | 100 % | 34 | on* | 100 % |
| Auto | picks one, then adapts | | | | | | |

\*The scene has no dynamic shadow casters; the flag only keeps shadow maps off
on Low.

- **Auto** starts from the device hints (`navigator.deviceMemory`,
  `navigator.hardwareConcurrency`): 2 GB memory or less starts at Low, 4 cores
  or fewer starts at Medium, otherwise High.
- Auto measures frame time in blocks of 90 frames (`QUALITY_AUTO.sampleFrames`),
  ignores the first 2.5 seconds (warm-up), downgrades one level when the
  average is above 25 ms (~40 fps), and upgrades one level after 4 consecutive
  windows below 12.5 ms (~80 fps). A 10 second cooldown separates changes.
  A window between the two thresholds resets the upgrade streak, so quality
  does not flip every few frames.
- Explicit Low / Medium / High settings never change automatically.
- Quality switches do not recompile scene shaders mid-run. A device that
  starts at Low renders straight to the screen with no post passes. Otherwise
  the bloom composer is built once (on the first Medium/High level) and kept:
  switching to Low only turns the bloom and vignette passes off.
- Target: 60 fps on a mid-range phone, with a steady 30 fps as the floor.
  The game stays frame-rate independent and clamps delta time to 50 ms.

## Deploy

The repository is public at
[https://github.com/BheeshamKS/skyglide](https://github.com/BheeshamKS/skyglide).

```bash
npm run build      # output: dist/ (static files, relative asset paths)
npm run preview    # check the production build locally
```

**Vercel (dashboard):** import the repository, then use:

- Framework preset: **Vite**
- Install command: `npm install`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variables / server functions: none

`vercel.json` contains the same static settings and long-lived caching for
hashed `/assets/*` files. For the CLI:

```bash
npm i -g vercel
vercel             # preview deploy
vercel --prod      # production deploy
```

See [docs/DEPLOY.md](docs/DEPLOY.md) for details. The build also works on any
static host (Netlify, GitHub Pages, Cloudflare Pages, S3) because `base` is
`./`.

## Save and progress

- One localStorage key: `skyglide.save` (see `SAVE` in `src/config.ts`).
  `SAVE.version` is the schema version (currently 2).
- Saved data: orbs, best score, top-5 high scores, lifetime stats, owned and
  equipped cosmetics, settings (quality, sound, music, tilt), unlocked
  achievements, daily streak and the current session's missions.
- `parseSave()` / `sanitizeSave()` never throw. Invalid JSON, wrong types,
  unknown ids, out-of-range or non-finite numbers fall back to defaults, so a
  corrupted save cannot block boot. Older versions are migrated; newer
  versions are parsed best-effort.
- If localStorage is blocked or full, the game keeps running with an in-memory
  save for that session.
- To reset all progress, use **Settings → Reset progress** (tap twice to
  confirm), or run `localStorage.removeItem('skyglide.save')` in the browser
  console and reload.
- Progress is per browser and per device. Nothing is sent to a server.

## Project structure

```
index.html               loading screen shell + Google Font (Outfit) with fallback
public/favicon.svg       favicon
vercel.json              static Vercel config (build command, output dir, asset cache)
docs/DEPLOY.md           Vercel deploy steps
docs/swarm_plan.md       worker ownership map, branches, test commands, merge order
docs/shots/              browser screenshots (smoke tests, mobile check)
src/
  main.ts                entry point: creates Game, boots it
  config.ts              ALL tunable values, shop catalog, achievements, missions, themes
  types.ts               shared TypeScript contracts
  core/
    game.ts              main orchestrator (phase machine, loop wiring, UIActions)
    events.ts            typed EventBus
    loop.ts              requestAnimationFrame loop with clamped delta time
    renderer.ts          WebGL renderer, scene, post-processing, resize
    camera.ts            third-person chase camera (lag, FOV, shake)
    input.ts             keyboard, mouse, touch drag, two-finger boost, gyro tilt
  world/
    sky.ts               sky dome shader, sun, stars, time-of-day cycle, lights
    islands.ts           floating islands, ruins, waterfalls, crystals (instanced)
    clouds.ts            layered parallax clouds (instanced)
    chunks.ts            procedural chunk stream
    spawner.ts           pattern library and difficulty-weighted selection
  entities/
    player.ts            paper-crane model, wing flap, banking, pooled trail, skins
    pickups.ts           pooled instanced orbs, rings, star shards, magnet pull
    obstacles.ts         pooled instanced rock pillars, wind rings, storm clouds
    powerups.ts          pooled magnet, shield, boost pickups
    particles.ts         pooled GPU particles (bursts, dust, wind streaks)
  systems/
    gameState.ts         run state: phase, hearts, combo, power-up timers
    score.ts             pure scoring and combo meter
    rewards.ts           run-end rewards, daily streak, shop transactions
    missions.ts          3 rotating run missions per session
    achievements.ts      16 lifetime achievements with toast unlocks
    save.ts              versioned save data, safe migration, localStorage
    audio.ts             procedural WebAudio engine
    quality.ts           quality presets, pixel ratio cap, auto-quality hysteresis
  ui/
    hud.ts               in-run HUD, boost button
    screens.ts           start / pause / game over screens and sub-screens
    shop.ts              shop panel (skins, trails, sky themes)
    settings.ts          settings panel (quality, sound, music, tilt, reset)
    toast.ts             toast notifications
    styles.css           glassmorphism UI styles
tests/                   Vitest unit tests for pure logic
```

## Tunable values (short list)

Everything is in [`src/config.ts`](src/config.ts). The ones you will touch most:

| Area | Constant | What it controls |
| --- | --- | --- |
| Speed | `SPEED.start`, `SPEED.max`, `SPEED.rampDistance` | Cruise speed at 0 m, top cruise speed, meters needed to reach it. |
| Speed | `SPEED.boostMultiplier`, `SPEED.stormSlowFactor` | Forward speed while boosting / while slowed by a storm cloud. |
| Flight | `FLIGHT.bounds` | Corridor half-width, center height, half-height. |
| Flight | `FLIGHT.spawnZ`, `FLIGHT.recycleZ` | Where world objects appear and where they are recycled. |
| Player | `PLAYER.hearts`, `PLAYER.hitInvincible`, `PLAYER.steerSpeedX/Y` | Lives, invincibility time after a hit, steering speed. |
| Camera | `CAMERA.fovBase`, `CAMERA.followLag`, `CAMERA.shakeHit` | Field of view, follow smoothing, hit shake. |
| Combo | `COMBO.maxMultiplier`, `COMBO.orbStep`, `COMBO.ringStep`, `COMBO.hitDecay` | Combo ceiling, progress per pickup, levels lost on hit. |
| Score | `SCORING.*` | Points per meter / orb / ring / shard, high-score table size. |
| Power-ups | `POWERUPS.*` | Magnet radius and time, shield time, boost seconds per pickup, bank cap. |
| Obstacles | `OBSTACLES.*` | Pillar, wind ring and storm cloud sizes and spin speed. |
| Spawning | `SPAWN.*` | Chunk length, spawn distance, difficulty ramp, breather / pickup / power-up chances. |
| Sky | `SKY.cycleSeconds`, `SKY.fogNear`, `SKY.fogFar`, `SKY.clouds.*` | Day-cycle length, fog range, cloud layout and parallax. |
| Quality | `QUALITY_PRESETS`, `QUALITY_AUTO` | Pixel ratio cap, bloom, particle scale, decor density, cloud count; auto thresholds. |
| Rewards | `DAILY_REWARDS`, `ACHIEVEMENTS`, `MISSIONS`, `REWARDS` | 7-day login rewards, achievement list, mission pool, new-best bonus. |
| Shop | `SKINS`, `TRAILS`, `SKY_THEMES` | Cosmetic catalog: colors, patterns, prices, sky palettes. |

## Performance notes

- No per-frame allocations in the update paths: steering, camera, player trail
  (fixed ring of ribbon / sparkle buffers), particles (fixed 480-point pool),
  pickups, obstacles, power-ups, islands and clouds (instanced meshes) all
  reuse buffers and scratch objects.
- Static decor geometry is merged per island / cloud cluster where cheap, and
  repeated pieces use `InstancedMesh` with shared geometries and materials.
- Particle counts, cloud counts, decor density, bloom/vignette passes, shadow
  flag, fog range and pixel ratio are driven by the quality preset.
- The composer is never disposed and the render path does not alternate on a
  quality change, so switching profiles causes no scene shader recompiles.
- Unit tests cover the pure logic: scoring, run state, save migration, sky
  palette, player helpers, decoration math, spawner fairness, collisions,
  pickups, rewards, shop, audio, quality profiles / auto hysteresis and input
  mapping.

## Credits

All art and audio are procedural and original: the origami crane, islands,
ruins, waterfalls, crystals, clouds, sky shader, particle effects, UI and
icons are generated in code (Three.js geometry, shaders and CSS), and all
sound effects and music are synthesized at runtime with the Web Audio API. No
external models, textures, sprites or audio files are used. The only external
resource is the **Outfit** font from Google Fonts (SIL Open Font License),
with a system font fallback. Built with [Three.js](https://threejs.org/),
[Vite](https://vite.dev/) and TypeScript.
