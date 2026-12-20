# Skyglide

A dreamy, procedural, endless 3D flyer for the browser. You steer a glowing origami paper-crane through a golden-hour sky of floating islands, drifting clouds, ancient ruins, rings, star shards and storm clouds.

- **Stack:** Vite + TypeScript + Three.js. No game engine, no external 3D assets, no backend.
- **Visuals:** all models are procedural low-poly geometry. Post-processing: subtle bloom, vignette, fog. Sky shader with a looping time-of-day cycle.
- **Audio:** procedural WebAudio only. Starts after the first user interaction.
- **Save data:** localStorage only. Versioned and parsed safely.

> **Status:** base scaffold. The game boots to a placeholder start screen and the core loop runs with stub modules. Feature work is split across 10 parallel tasks — see [docs/swarm_plan.md](docs/swarm_plan.md).

## Run it

Needs Node 20.19+ (or 22.12+) and npm.

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server on `127.0.0.1:5173`. |
| `npm run typecheck` | Type-check the project (`tsc --noEmit`). |
| `npm test` | Run the unit tests (Vitest, pure logic: score, run state, save parsing). |
| `npm run build` | Type-check, then build the production bundle into `dist/`. |
| `npm run preview` | Serve the production build on `127.0.0.1:4173`. |

## Build and deploy to Vercel

```bash
npm run build      # output: dist/ (static files, relative asset paths)
npm run preview    # check the production build locally
```

**Vercel (dashboard):** import the repository, then use:

- Framework preset: **Vite**
- Build command: `npm run build`
- Output directory: `dist`
- Install command: `npm install`

No environment variables and no server functions are needed. `vercel.json` contains the same settings for the CLI:

```bash
npm i -g vercel
vercel             # preview deploy
vercel --prod      # production deploy
```

The build also works on any static host (Netlify, GitHub Pages, Cloudflare Pages, S3) because `base` is `./`.

## Project structure

```
index.html               loading screen shell + Google Font (Outfit) with system fallback
public/favicon.svg       favicon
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
    input.ts             keyboard, mouse, touch drag, gyro tilt, actions
  world/
    sky.ts               sky dome shader, sun, stars, time-of-day cycle, lights
    islands.ts           floating islands, ruins, waterfalls, crystals
    clouds.ts            layered parallax clouds
    chunks.ts            procedural chunk stream
    spawner.ts           pattern library and difficulty-weighted selection
  entities/
    player.ts            paper-crane model, wing flap, banking, trail, skins
    pickups.ts           orbs, rings, star shards
    obstacles.ts         rock pillars, wind-blade rings, storm clouds, collisions
    powerups.ts          magnet, shield, boost pickups
    particles.ts         pooled particles (bursts, dust, wind streaks)
  systems/
    gameState.ts         run state: phase, hearts, combo, power-up timers
    score.ts             pure scoring and combo meter
    rewards.ts           run-end rewards, daily streak, shop transactions
    missions.ts          3 rotating run missions per session
    achievements.ts      16 lifetime achievements with toast unlocks
    save.ts              versioned save data, safe parsing, localStorage
    audio.ts             procedural WebAudio engine
    quality.ts           quality presets, pixel ratio cap, auto-quality
  ui/
    hud.ts               in-run HUD
    screens.ts           start / pause / game over screens
    shop.ts              shop panel (skins, trails, sky themes)
    settings.ts          settings panel (quality, sound, music, tilt)
    toast.ts             toast notifications
    styles.css           glassmorphism UI styles
tests/                   Vitest unit tests for pure logic
docs/swarm_plan.md       worker ownership map, branches, test commands, merge order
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
| Spawning | `SPAWN.*` | Chunk length, spawn distance, difficulty ramp, breather / pickups / power-up chances. |
| Sky | `SKY.cycleSeconds`, `SKY.fogNear`, `SKY.fogFar`, `SKY.clouds.*` | Day-cycle length, fog range, cloud layout and parallax. |
| Quality | `QUALITY_PRESETS`, `QUALITY_AUTO` | Pixel ratio cap, bloom, particle scale, decor density; auto downgrade thresholds. |
| Rewards | `DAILY_REWARDS`, `ACHIEVEMENTS`, `MISSIONS`, `REWARDS` | 7-day login rewards, achievement list, mission pool, new-best bonus. |
| Shop | `SKINS`, `TRAILS`, `SKY_THEMES` | Cosmetic catalog: colors, patterns, prices, sky palettes. |

## Save data

- One localStorage key: `skyglide.save` (see `SAVE` in `config.ts`). `SAVE.version` is the schema version.
- `parseSave()` / `sanitizeSave()` never throw. Invalid JSON, wrong types, unknown ids and out-of-range numbers fall back to defaults, so a corrupted save cannot block boot.
- Cleared with `localStorage.removeItem('skyglide.save')`.

## Workers: where to start

Read [`docs/swarm_plan.md`](docs/swarm_plan.md). It lists the 10 tasks, branches `swarm/t01`..`swarm/t10`, the exact files each task owns, per-task test commands and the merge order.

Rules in short:

1. Create your worktree: `git worktree add .worktrees/tNN -b swarm/tNN`.
2. Edit only the files your task owns. Never edit `src/config.ts`, `src/types.ts`, `src/core/game.ts`, `src/core/events.ts`, `src/core/loop.ts`, `src/main.ts`, `src/systems/gameState.ts`, `src/systems/score.ts`, `package.json` or `vite.config.ts`.
3. Need a new config value or contract change? Write it to `docs/requests/tNN.md`; the lead applies it in the merge pass.
4. Keep the public API of your modules stable. Other modules and `Game` call it.
5. Tests go in `tests/tNN.<name>.test.ts` only.
