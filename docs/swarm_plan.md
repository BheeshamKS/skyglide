# Skyglide swarm plan

This file is the contract for the 10 parallel worker tasks (t01–t10) that build Skyglide on top of the base scaffold.

- **Base branch:** `main` (never commit feature work directly to `main`).
- **Worker branches:** `swarm/t01` … `swarm/t10`, one git worktree each in `.worktrees/tNN` (ignored by git).
- **Rule:** a worker edits **only** the files listed under its task. Everything else is read-only.
- **Config changes** (`src/config.ts`) and contract changes (`src/types.ts`, lead-owned files) go through the lead in the merge pass, via `docs/requests/tNN.md`.

---

## 1. Ground rules

### 1.1 Shared files: read-only for every worker

These files are owned by the lead and already contain working code or contracts. Do not edit them:

| File | Why it is frozen |
| --- | --- |
| `src/config.ts` | Single source of tuning values and catalogs. Changes are merged by the lead. |
| `src/types.ts` | Shared TypeScript contracts between modules. |
| `src/core/game.ts` | Main orchestrator. It only calls the public APIs declared in the stubs. |
| `src/core/events.ts`, `src/core/loop.ts` | Event bus and RAF loop. |
| `src/main.ts` | Entry point. |
| `src/systems/gameState.ts`, `src/systems/score.ts` | Run state machine, combo and score. Entities mutate it through its methods. |
| `src/systems/save.ts` | Owned by **t09** (not the lead) after the base commit. |
| `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore` | Build/tooling. Ask the lead for new dependencies. No new runtime dependencies are planned; do not add any. |
| `docs/swarm_plan.md` | This file. |

### 1.2 Worktree workflow

```bash
# once, from the repo root (main)
git worktree add .worktrees/t01 -b swarm/t01

# work inside your worktree
cd .worktrees/t01
npm install            # node_modules is per worktree
npm run typecheck
npx vitest run tests/t01
npm run build
git add -A && git commit -m "t01: <short summary>"

# final report (in the last commit message or docs/requests/t01.md)
#  - what changed
#  - public API changes (should be none)
#  - config/contract requests for the lead
```

`.worktrees/` is ignored by git (`.gitignore` + `.git/info/exclude`).

### 1.3 Contract discipline

- Every module already has a stub with the **final public API**. Keep exported class/function names, constructor parameter order, method names and return types unchanged. You may **add** optional methods or exported helpers.
- Other modules and `Game` call your API every frame. Do not require extra wiring in `game.ts`. If new wiring is truly needed, write the request in `docs/requests/tNN.md` and describe it in your final report.
- No per-frame allocations in `update()` paths: reuse vectors, objects and arrays. Pools must not grow without bound.
- Shared geometries/materials. No external assets (no textures, models or audio files).
- Procedural WebAudio only; localStorage only; no network calls.
- Frame-rate independent movement: multiply by `dt` (clamped to 50 ms by the loop).
- TypeScript is strict (`noUnusedLocals` on). `console.log` is not allowed in final code; `console.warn` / `console.error` only for real failures.
- The game must keep working in `npm run dev` and `npm run build` after each task merges.

### 1.4 Module APIs (given by the stubs)

`Game` drives everything in this order each frame while playing:

```
state.tick(dt)                       // timers: invincibility, magnet, shield, boost, slow
speed = ramp(distance) * slow? * boost?
state.addDistance(speed * dt)
player.update(dt, input.state, { speed, speedRatio, boosting, invincible, hasShield })
camera.update(dt, player.position, speedRatio, boosting)
chunks.update(dt, speed, distance)          // calls obstacle/pickup/powerup .spawn(...)
obstacles.update(dt, speed, player)         // move, collide, recycle; states hits via state.applyHit()
pickups.update(dt, speed, player)           // move, magnet, collect, recycle; state.collectOrb/Ring/Shard
powerups.update(dt, speed, player)          // move, collect; state.addPowerUp()
particles.update(dt, speed, player.position, boosting)
islands.update(dt, speed)
clouds.update(dt, speed)
sky.update(dt, elapsed)
audio.update(dt, speedRatio)
quality.sample(frameMs)
hud.update(state.snapshot(save.orbs))
if (state.hearts <= 0) endRun()
```

| Module | Owner | Public API used by `Game` / other modules |
| --- | --- | --- |
| `core/renderer.ts` `RenderSystem` | t01 | `new RenderSystem(canvas, quality)`, `scene`, `render(camera)`, `resize(w, h, dpr)`, `setQuality(level)`, `stats`, `dispose()` |
| `world/sky.ts` `Sky` | t01 | `new Sky(theme, scene?)`, `object3D`, `update(dt, elapsed)`, `setTheme(theme)`, `setTimeOfDay(t)`, `timeOfDay`, `dispose()` |
| `core/camera.ts` `ChaseCamera` | t02 | `new ChaseCamera(aspect)`, `camera`, `update(dt, target, speedRatio, boosting)`, `shake(amount)`, `reset()`, `resize(aspect)` |
| `entities/player.ts` `Player` | t02 | `new Player(skin, trail)`, `object3D`, `position`, `update(dt, input, frame)`, `reset()`, `setSkin(skin)`, `setTrail(trail)`, `onHit()`, `dispose()` |
| `world/islands.ts` `Islands` | t03 | `new Islands()`, `object3D`, `update(dt, speed)`, `reset()`, `setQuality(level)`, `dispose()` |
| `world/clouds.ts` `Clouds` | t03 | `new Clouds()`, `object3D`, `update(dt, speed)`, `reset()`, `setQuality(level)`, `setTheme(theme)`, `dispose()` |
| `world/chunks.ts` `ChunkSystem` + `world/spawner.ts` | t04 | `new ChunkSystem({ obstacles, pickups, powerups })`, `update(dt, speed, distance)`, `reset()`, `totalChunks`, `dispose()` |
| `entities/obstacles.ts` `ObstacleManager` | t05 | `new ObstacleManager(events, state, particles, camera, audio)`, `object3D`, `spawn(type, x, y, z, opts?) → id`, `update(dt, speed, player)`, `reset()`, `setQuality(level)`, `activeCount`, `dispose()` |
| `entities/powerups.ts` `PowerUpManager` | t05 | `new PowerUpManager(events, state, particles, audio)`, `object3D`, `spawn(type, x, y, z) → id`, `update(dt, speed, player)`, `reset()`, `setQuality(level)`, `activeCount`, `dispose()` |
| `entities/pickups.ts` `PickupManager` | t06 | `new PickupManager(events, state, particles, audio)`, `object3D`, `spawn(type, x, y, z, opts?) → id`, `update(dt, speed, player)`, `reset()`, `setQuality(level)`, `activeCount`, `dispose()` |
| `entities/particles.ts` `ParticleSystem` | t06 | `new ParticleSystem()`, `object3D`, `burst(kind, position, color?, count?)`, `update(dt, speed, playerPosition, boosting)`, `reset()`, `setQuality(level)`, `dispose()` |
| `systems/audio.ts` `AudioSystem` | t09 | `new AudioSystem(settings)`, `unlock()`, `play(name, { combo? })`, `update(dt, speedRatio)`, `setSettings(settings)`, `setPaused(bool)`, `dispose()` |
| `systems/save.ts` | t09 | `loadSave()`, `persistSave(data)`, `clearSave()`, `parseSave(raw)`, `sanitizeSave(v)`, `defaultSave()`, `localDateKey(d)`, `isNextDay(a, b)` |
| `systems/rewards.ts` `RewardSystem` (+ `missions.ts`, `achievements.ts`) | t08 | `new RewardSystem(save, events)`, `startSession()`, `getMissions()`, `finishRun(input) → RunResult`, `claimDaily(today?)`, `dailyPreview(today?)`, `buy(kind, id)`, `equip(kind, id)` |
| `ui/hud.ts` `Hud` | t07 | `new Hud(root, actions)`, `update(snapshot)`, `setVisible(bool)`, `dispose()` |
| `ui/screens.ts` `ScreenManager` | t07 | `new ScreenManager(root, actions)`, `showScreen(name, result?)`, `refresh()`, `refreshDaily(claim)`, `dispose()` |
| `ui/toast.ts` `ToastHost` | t07 | `new ToastHost(root)`, `show(message, kind?, durationMs?)`, `dispose()` |
| `ui/settings.ts` `SettingsPanel` | t07 | `new SettingsPanel(container, actions)`, `refresh()`, `dispose()` |
| `ui/shop.ts` `ShopPanel` | t08 | `new ShopPanel(container, actions)`, `open()`, `close()`, `refresh()`, `isOpen`, `dispose()` |
| `core/input.ts` `InputSystem` | t10 | `new InputSystem(canvas, onAction)`, `state`, `update(dt)`, `setTiltEnabled(bool)`, `tilt`, `requestTiltPermission()`, `reset()`, `dispose()` |
| `systems/quality.ts` `QualityManager` | t10 | `new QualityManager(setting, onChange)`, `level`, `setting`, `setSetting(setting)`, `sample(frameMs)`, `pixelRatio(dpr)`, `dispose()` |

### 1.5 Integration events (`src/core/events.ts`)

Emit these so audio, UI and rewards stay decoupled:

- Pickups: `orb-collected`, `ring-passed`, `ring-missed`, `shard-collected`, `powerup-collected` — payload `{ position, ... }`.
- Hits: `hit` with `{ obstacle, outcome, position }`. Emit **only** for real outcomes (`shielded` / `hit` / `dead`), never for `ignored`.
- Boost: `boost-start` / `boost-end` are emitted by `GameState` already.
- Toasts: `toast` with `{ message, kind }` (`info | achievement | mission | daily | warning | reward`). `ToastHost` displays them; `RewardSystem`/`MissionSystem`/`AchievementSystem` emit them.
- `phase` is emitted by `GameState.setPhase`.

### 1.6 UI contract

`Game` implements `UIActions` (`src/types.ts`): `play`, `pause`, `resume`, `restart`, `quitToMenu`, `boost`, `updateSettings(patch)`, `buy(kind, id)`, `equip(kind, id)`, `getSave()`.

- UI never mutates `SaveData`; it reads through `actions.getSave()` and changes things through `updateSettings`, `buy`, `equip`.
- Keep DOM ids/classes that `Game` or CSS depends on: `#boot-loading` (with `.boot-sub`, `.boot-bar`), `#ui-root`, `#game-canvas`.
- **t07** owns `index.html`, `src/ui/styles.css`, `hud.ts`, `screens.ts`, `settings.ts`, `toast.ts`.
- **t08** owns `src/ui/shop.ts` (and may add `src/ui/shop.css`, imported from `shop.ts`). `screens.ts` mounts `ShopPanel` inside `.shop-host`.
- Screens show/hide via `ScreenManager.showScreen(name, result?)`; `Game` calls it on every phase change.

---

## 2. Task ownership map

Branch names: `swarm/t01` … `swarm/t10`. Worktree: `.worktrees/t01` … `.worktrees/t10`.

Notation: **Owns** = the only files this task may edit or create. **Tests** = the only new test file names allowed (all under `tests/`).

---

### t01 — Renderer, post-processing & sky / time-of-day

- **Branch:** `swarm/t01` · **Worktree:** `.worktrees/t01`
- **Owns:**
  - `src/core/renderer.ts`
  - `src/world/sky.ts`
  - `tests/t01.sky.test.ts`
  - `docs/requests/t01.md` (only if needed)
- **Must not edit:** everything else, in particular `world/clouds.ts` (t03 reads theme colors; if clouds need palette data from the sky, expose it from `Sky` or request a contract).
- **Deliverables:**
  - `RenderSystem`: WebGL renderer with tone mapping, sRGB output, `EffectComposer` from `three/examples/jsm/postprocessing` with `RenderPass`, `UnrealBloomPass` (subtle) and a vignette pass (`ShaderPass`). Bloom only when `QUALITY_PRESETS[level].bloom` is true; low quality renders directly or with a minimal composer. `setQuality()` toggles bloom, rebuilds/resizes the composer, updates pixel ratio through `resize(w, h, dpr)`. Cap DPR at 2 (already capped by the caller). Scene fog synced with the sky (`THREE.Fog` using `SKY.fogNear/fogFar`). Dispose all passes/geometries/materials.
  - `Sky`: shader dome (radius `SKY.domeRadius`, follows the camera in x/z or is large enough) with a 3-stop vertical gradient (top / horizon / bottom), sun disc + glow following the sun direction, horizon glow, procedural stars fading in with `palette.starAlpha`, subtle dithering to avoid banding. Time-of-day loop over `SKY.cycleSeconds`: sunset → dusk → night → dawn → sunset, smoothly interpolating the 4 key palettes of the active `SkyThemeDef` (`SKY.keyOrder`). `setTheme()` blends to the new theme's palettes. Hemisphere + directional sun/moon light intensities driven by `palette.light`. Sync `scene.fog.color` and optionally `scene.background`/`renderer.toneMappingExposure`. Export at least one pure helper (e.g. `sampleSkyPalette(theme, timeOfDay): SkyPalette`) and test it.
  - No console errors/warnings. Works on Low quality and during the menu (`update` is also called on menu and game over).
- **Tests:** `tests/t01.sky.test.ts` — palette interpolation at key positions 0, 0.25, 0.5, 0.75, 1.0 (wraps), theme switch, star alpha range.
- **Test command:** `npm run typecheck && npx vitest run tests/t01 && npm run build`

---

### t02 — Player model, wing flap, trail, steering & chase camera

- **Branch:** `swarm/t02` · **Worktree:** `.worktrees/t02`
- **Owns:**
  - `src/entities/player.ts`
  - `src/core/camera.ts`
  - `tests/t02.player.test.ts`
  - `docs/requests/t02.md` (only if needed)
- **Deliverables:**
  - `Player`: procedural low-poly origami crane (folded body, long neck/head, tail, two faceted wings, glowing core) with flat-shaded gradient materials driven by `SkinDef` (primary / secondary / accent / glow, and `pattern`: solid, stripes, gradient, facet — implement patterns with vertex colors or small procedural canvas-free shaders; no external assets).
  - Wing flap animation scaled by speed (`PLAYER.flapRateMin/Max`), gentle hover bob, smooth banking (roll) and pitch when steering, squash-and-stretch on pickups (optional: expose `pulsePickup()` if useful, optional methods are allowed), hit feedback in `onHit()` (flash, brief squash), invincibility blink from `PlayerFrame.invincible` (not during boost).
  - Glowing ribbon trail driven by `TrailDef` (`style`: ribbon, comet, sparkle, embers; gradient `colors[0] → colors[1]`, `width`): a pooled ribbon (triangle strip buffer updated in place, no allocations) or additive sprites for sparkle styles. Trail follows the player with lag; brighter/longer when boosting. Must look right with all 5 trail styles in `config.ts`.
  - Shield visual when `PlayerFrame.hasShield` is true (optional additive sphere) — no extra wiring needed, read it from the frame.
  - Steering: frame-rate independent velocity approach (`PLAYER.steerAccel`), clamped to `FLIGHT.bounds` (x in ±halfWidth, y in centerY ± halfHeight). Export pure steering helper(s) for tests (e.g. `clampToBounds`, `approach(current, target, rate, dt)`).
  - `ChaseCamera`: third-person chase with smooth lag (`CAMERA.followLag`, `lookLag`), follow factors, FOV `fovBase + fovSpeedBoost * speedRatio + fovBoost` (boost) with `fovLerp`, trauma-based screen shake (`shake(amount)`, `shakeDecay`, `shakeMaxOffset`, `shakeMaxRoll`), `reset()` snaps cleanly for new runs, `resize(aspect)`.
  - `setSkin` / `setTrail` swap materials/trail live from the shop without leaks.
- **Tests:** `tests/t02.player.test.ts` — bounds clamping, velocity approach, bank target sign, camera FOV clamp math (pure helpers).
- **Test command:** `npm run typecheck && npx vitest run tests/t02 && npm run build`

---

### t03 — World decor: islands, ruins, clouds, waterfalls, crystals

- **Branch:** `swarm/t03` · **Worktree:** `.worktrees/t03`
- **Owns:**
  - `src/world/islands.ts`
  - `src/world/clouds.ts`
  - `tests/t03.decor.test.ts`
  - `docs/requests/t03.md` (only if needed)
- **Deliverables:**
  - `Islands`: self-recycling decor stream (spawns behind, scrolls toward +Z at `speed`, recycles past `FLIGHT.recycleZ`). Floating islands with grass tops, faceted rock undersides, hanging vines/trees, ancient ruin pieces (broken columns, arches, floating steps), glowing crystals and **animated waterfalls** (particle streams or scrolling shader strips that fall from island edges and fade). Use `InstancedMesh` for repeated pieces (rocks, crystals, trees, columns) with shared geometries/materials; keep draw calls low. Islands stay outside the flight corridor visually but can pass below/above it: keep them at |x| ≥ 12 or y outside the play bounds so they never hide gameplay objects. Include occasional big centerpiece islands in the distance and islands at varied depths for parallax. Waterfall animation and crystal glow run in `update()`. `setQuality(level)` scales density via `QUALITY_PRESETS[level].decorDensity` (hide extra instances, never reallocate every frame). `reset()` restores an initial spread (menu background).
  - `Clouds`: layered parallax cloud clusters using `InstancedMesh` (or a few shared meshes), soft translucent material (additive or normal alpha, `depthWrite: false`), driven by `SKY.clouds.*` (count, heights, z range, span, parallax, drift). Three depth layers with different parallax factors (far slower, near faster) for depth. `setTheme(theme)` and time-of-day: tint clouds from the active sky palette if a `Sky` reference is not available — use `theme.palettes` and a day cycle clock driven by `SKY.cycleSeconds` / `SKY.startTime` inside `Clouds` (same math as the sky) or keep `setTheme` tinting and let haze/fog do the rest. `setQuality()` controls instance visibility by `QUALITY_PRESETS[level].cloudCount`. Clouds never spawn inside the flight corridor at close range (min z ≥ 20 behind gameplay, or y outside play bounds).
  - Zero per-frame allocations, no memory growth over 10+ minutes, no console warnings.
- **Tests:** `tests/t03.decor.test.ts` — pure placement / recycle math (e.g. wrap z when past recycle point, density → active instance count mapping).
- **Test command:** `npm run typecheck && npx vitest run tests/t03 && npm run build`

---

### t04 — Chunks, spawner, obstacle patterns & pooling rules

- **Branch:** `swarm/t04` · **Worktree:** `.worktrees/t04`
- **Owns:**
  - `src/world/chunks.ts`
  - `src/world/spawner.ts`
  - `tests/t04.spawner.test.ts`
  - `docs/requests/t04.md` (only if needed)
- **Deliverables:**
  - `ChunkSystem`: endless procedural chunk stream. Spawns content ahead at `-SPAWN.aheadZ` every `SPAWN.chunkLength` units of travel, never skips or doubles chunks at any frame rate or after boost / slow changes. Recycles through the entity managers (they free slots when objects pass `FLIGHT.recycleZ`); `ChunkSystem` itself holds no meshes. `reset()` restarts the stream. Deterministic with an injectable RNG (optional constructor param or exported pure planner) so tests can assert pattern output.
  - `spawner.ts`: pattern library with difficulty weighting `difficulty = clamp(distance / SPAWN.difficultyDistance, 0, 1)`:
    - calm **breather** sections (`SPAWN.breatherChance`, only after `SPAWN.introDistance`) with only orbs / a ring,
    - orb trails (straight / sine wave / arc) with `SPAWN.orbTrailLength`, `SPAWN.orbTrailSpacing`,
    - ring gates (rings aligned with orb trails leading into them),
    - pillar rows / corridors (always at least one safe gap ≥ `PLAYER.collisionRadius * 2 + 2`),
    - wind-ring tunnels / gates (pass through the hole; safe lanes exist),
    - storm-cloud banks (never block the whole corridor),
    - star shard arcs (`SPAWN.shardChance`),
    - power-up drops (`SPAWN.powerUpChance`, honour `POWERUPS.spawnCooldown`, at most one on screen).
  - Fairness rules: every chunk must be passable; no obstacle within `SPAWN.introDistance`; all gameplay positions inside `playableBounds()`; no overlapping spawns at the same z that block all lanes; difficulty raises density / speed of patterns, not unfairness.
  - Every spawned object uses `obstacles.spawn(...)`, `pickups.spawn(...)`, `powerups.spawn(...)` from `ChunkDeps`. No per-frame allocations.
- **Tests:** `tests/t04.spawner.test.ts` — with a seeded RNG and fake managers recording spawns: intro distance has no obstacles; every chunk produces at least one safe lane; breathers contain no obstacles; orb trail lengths/spacing; power-up cooldown; chunk cadence over many frames with variable dt equals expected chunk count.
- **Test command:** `npm run typecheck && npx vitest run tests/t04 && npm run build`

---

### t05 — Obstacles, collisions, lives, invincibility & power-ups

- **Branch:** `swarm/t05` · **Worktree:** `.worktrees/t05`
- **Owns:**
  - `src/entities/obstacles.ts`
  - `src/entities/powerups.ts`
  - `tests/t05.obstacles.test.ts`
  - `docs/requests/t05.md` (only if needed)
- **Deliverables:**
  - `ObstacleManager` with pooled / `InstancedMesh` rendering (no per-frame allocations, pool never grows past a fixed bound):
    - **Rock pillars**: faceted floating stone columns with glowing crystal/crack accents, tall vertical obstacles (collision = horizontal distance + z-depth, spans full height unless `opts.radius`/bounds say otherwise).
    - **Wind-blade rings**: spinning ring with blades rotating in `update()` (`opts.spin`, `OBSTACLES.windRingSpinSpeed`); passing through the hole is safe, touching the rim/blades hits. Collision must match the visuals (use current rotation for blade tips).
    - **Storm clouds**: dark translucent clouds that slow the player via `state.applySlow(SPEED.stormSlowDuration)` on contact and visually pulse; `ignored` hits (invincibility) never slow.
  - Collision resolution: broad phase on z, then per-type check; on contact call `state.applyHit()`. `ignored` → nothing. `shielded` → `audio.play('shield')`, cyan particle burst, small camera shake (`CAMERA.shakeHit * 0.5`), emit `hit` with outcome. `hit` / `dead` → `audio.play('hit')`, red/orange burst at hit position, `camera.shake(CAMERA.shakeHit)`, `player.onHit()`, emit `hit` with outcome and a cloned position. Storm slow applies on `hit` / `dead` / `shielded`.
  - `activeCount`, `reset()` frees everything, `setQuality(level)` reduces visual extras (particles / storm detail) via `QUALITY_PRESETS`.
  - `PowerUpManager`: three distinct floating pickups — Magnet (pink horseshoe/magnet icon), Shield (cyan bubble/diamond), Boost (gold lightning/chevron) — shared geometry + emissive materials, bobbing and spinning in `update()`. Collect when within reach: `state.addPowerUp(type)`, `particles.burst('powerup', pos, color)`, `audio.play('powerup')`, emit `powerup-collected` `{ type, position }`. Pooled, fixed bound, `reset()`, `setQuality()`.
- **Tests:** `tests/t05.obstacles.test.ts` — collision predicates per obstacle type (pillar hit/miss, wind ring rim vs hole, storm sphere), shield → `shielded` + no heart loss + slow applied, invincible → `ignored` and no event emitted, death at 0 hearts emits `dead`, power-up pickup calls `state.addPowerUp` and emits the event.
- **Test command:** `npm run typecheck && npx vitest run tests/t05 && npm run build`

---

### t06 — Pickups (orbs, rings, star shards), combo & particles

- **Branch:** `swarm/t06` · **Worktree:** `.worktrees/t06`
- **Owns:**
  - `src/entities/pickups.ts`
  - `src/entities/particles.ts`
  - `tests/t06.pickups.test.ts`
  - `docs/requests/t06.md` (only if needed)
- **Deliverables:**
  - `PickupManager` using `InstancedMesh` pools (fixed capacity, per-instance color / matrix updates, no per-frame allocations):
    - **Orbs**: glowing golden orbs with pulse + shimmer; collect radius as in the stub (`PICKUPS.orbRadius`, `orbCollectZ`); collected → `state.collectOrb()`, burst, `audio.play('chime', { combo })`, emit `orb-collected` with `{ position, points, combo }`.
    - **Magnet**: while `state.magnet > 0`, pull orbs (and shards) inside `POWERUPS.magnetRadius` toward the player at `PICKUPS.orbMagnetPullSpeed` and collect them on contact; outside the radius they behave normally. Pull must be smooth and frame-rate independent.
    - **Rings**: golden spinning rings; fly **through** the opening to pass. Detect the player's crossing of the ring plane and the 2D distance from the center (`PICKUPS.ringPassRadius`). Pass → `state.collectRing()`, ring burst, `audio.play('ring', { combo })`, emit `ring-passed`. Cross outside the opening or pass by without crossing → `state.missRing()` once + emit `ring-missed` (stub already does this; make sure it can never fire twice for one ring).
    - **Star shards**: rare bright star-shaped shards with a sparkle aura; collect → `state.collectShard()`, burst, `audio.play('shard', { combo })`, emit `shard-collected`.
    - Pop animation on collection (squash-and-stretch or scale-out in place before the slot is recycled).
  - `ParticleSystem`: pooled GPU particles, custom shader or `Points` with additive blending, per-particle size/alpha fade, no allocations in `update()`. Kinds: `collect`, `ring`, `shard`, `hit`, `powerup` (instant bursts), plus ambient `dust` motes and speed-scaled `wind` streaks while flying / boosting. `setQuality(level)` scales counts with `QUALITY_PRESETS[level].particleScale`. Keep `burst()` signature.
  - Particles drift with the world (`+z * speed * dt`) so they stay near where they were emitted relative to the world. `reset()` clears everything.
- **Tests:** `tests/t06.pickups.test.ts` — with a real `GameState`/`EventBus` and stub audio/particles: orb collection increments combo and emits once with the right points; ring pass vs miss (no double miss); magnet pull moves orbs toward the player and collects; shard collection; pool never grows past capacity after 10× spawn/reset cycles.
- **Test command:** `npm run typecheck && npx vitest run tests/t06 && npm run build`

---

### t07 — UI: loading, start, HUD, pause, game over, settings, toasts, styles

- **Branch:** `swarm/t07` · **Worktree:** `.worktrees/t07`
- **Owns:**
  - `index.html`
  - `src/ui/styles.css`
  - `src/ui/hud.ts`
  - `src/ui/screens.ts`
  - `src/ui/settings.ts`
  - `src/ui/toast.ts`
  - `docs/requests/t07.md` (only if needed)
- **Must not edit:** `src/ui/shop.ts` (t08) — mount it through `ShopPanel` exactly as the stub does.
- **Deliverables:**
  - **Visual direction:** warm sunset glassmorphism (peach, magenta, deep violet, teal and gold accents), elegant modern typography (Outfit with system fallback), balanced spacing, safe-area insets on every fixed element, responsive from 320 px wide phones to ultrawide desktops, landscape and portrait.
  - **Loading screen** (`index.html` `#boot-loading`): branded, lightweight, fades out when `Game.boot()` adds `.hidden` (keeps `.boot-sub` and `.boot-bar` for the error fallback in `main.ts`). Keep the Google Font link plus fallback and the favicon link.
  - **Start screen:** animated 3D background shows through; title, tagline, orbs, best score, daily streak, Play / Shop / Settings buttons, short control hint (desktop + touch).
  - **HUD:** score, distance, combo multiplier + progress bar, hearts (lost hearts dimmed), orb count, active power-up timers (magnet / shield / boost), boost-ready indicator, on-screen boost button (pointer-friendly, only prominent on touch devices, calls `actions.boost()`). Lightweight DOM updates: only write when values change; no layout thrash each frame. `setVisible(false)` hides it from screen readers too.
  - **Pause screen:** Resume, Restart, Quit to menu. **Game-over screen:** animated count-up for score and orbs (`UI.countUpMs`), new-best badge, distance, time, best combo, mission progress rows, new achievements, local top-5 high scores, Play again / Menu.
  - **Settings panel:** quality (Auto/Low/Medium/High), sound, music, tilt controls; calls `actions.updateSettings(...)`, shows a hint for tilt (iOS permission). **Toasts:** animated stack, kinds from `ToastKind`, max 4, auto-dismiss `UI.toastMs`, `aria-live`.
  - **Motion & input:** smooth screen transitions (fade/slide/scale, transform + opacity only), `prefers-reduced-motion` respected, no text selection, no tap highlight, buttons `type="button"`, visible focus states. Prevent page scroll / zoom / pull-to-refresh on the game surface (CSS + `touch-action`), pinch-zoom blocked on the canvas. `pointer-events: none` on `#ui-root`, auto on interactive layers.
  - No console errors or warnings; no external assets beyond the Google Font.
- **Tests:** no unit test file (DOM). Gate = `npm run typecheck && npm run build` plus a manual pass in the browser at desktop and phone sizes: start → play → pause → resume → game over → play again → shop → settings → reload (persistence).
- **Test command:** `npm run typecheck && npm run build`

---

### t08 — Shop, skins, trails, sky themes, daily streak, achievements & missions

- **Branch:** `swarm/t08` · **Worktree:** `.worktrees/t08`
- **Owns:**
  - `src/systems/rewards.ts`
  - `src/systems/missions.ts`
  - `src/systems/achievements.ts`
  - `src/ui/shop.ts` (and optional new `src/ui/shop.css`, imported from `shop.ts`)
  - `tests/t08.rewards.test.ts`, `tests/t08.shop.test.ts`, `tests/t08.daily.test.ts`, `tests/t08.missions.test.ts`, `tests/t08.achievements.test.ts`
  - `docs/requests/t08.md` (only if needed)
- **Must not edit:** `src/config.ts` (catalogs live there; request additions via `docs/requests/t08.md`), `src/ui/styles.css` (t07), `src/ui/screens.ts` (t07).
- **Deliverables:**
  - `RewardSystem.finishRun(input)`: mission evaluation, lifetime stats, best score + top-5 high scores, orb payout (collected orbs + new-best bonus + mission rewards), achievements. Returns a complete `RunResult`. Must be idempotent-safe for stats (one call per run).
  - `claimDaily(today?)`: 7-day cycle from `DAILY_REWARDS` using local dates (`localDateKey`, `isNextDay` from `save.ts`); same day → `null`; next day → streak + 1; gap → streak resets to 1; streak wraps over the 7-day cycle with a continuous streak counter; updates `dailyStreakBest`, pays orbs, emits a `daily` toast, checks achievements. `dailyPreview(today?)` for UI.
  - `MissionSystem`: `MISSIONS_PER_SESSION` distinct missions per browser session (stored in `save.missionSession`), progress from `RunEndInput`, completion pays `rewardOrbs` exactly once per session (even across several runs and page reloads in the same session), emits a `mission` toast. `RewardSystem.startSession()` reselects each boot.
  - `AchievementSystem`: checks all `ACHIEVEMENTS` against `save.stats`, stores unlock timestamps, emits `achievement` toast, `list()` progress helper, `unlockedCount`.
  - `buy(kind, id)` / `equip(kind, id)`: validate catalog id and ownership, deduct orbs, auto-equip after buying, emit `achievement` toasts if an unlock triggers, never mutate invalid ids. `Game` persists and re-applies cosmetics.
  - `ShopPanel` (`src/ui/shop.ts`): tabs for Skins / Trails / Sky Themes (`SHOP_LABELS`), orb balance, item cards with previews built from the catalog data (skin color swatches / mini crane preview, trail gradient, sky palette gradient), price, Owned / Equipped / Locked states, disabled buy when orbs are too low, clear feedback message for `insufficient` / `owned` / `unknown`, keyboard accessible buttons. May add `src/ui/shop.css` (glass style consistent with the theme, imported from `shop.ts`).
- **Tests (Vitest, node env, pure logic with `defaultSave()`):**
  - `tests/t08.missions.test.ts` — session picks 3 distinct missions; progress clamps; completion pays once; second run does not pay again.
  - `tests/t08.achievements.test.ts` — unlock on threshold, no duplicates, timestamp stored.
  - `tests/t08.daily.test.ts` — first claim, same-day null, consecutive streaks across month boundary, gap reset, 7-day wrap, `dailyPreview`.
  - `tests/t08.shop.test.ts` + `tests/t08.rewards.test.ts` — buy/equip flows, insufficient orbs, finishRun payouts, high-score table order, new-best bonus.
- **Test command:** `npm run typecheck && npx vitest run tests/t08 && npm run build`

---

### t09 — Audio (procedural WebAudio) & save persistence hardening

- **Branch:** `swarm/t09` · **Worktree:** `.worktrees/t09`
- **Owns:**
  - `src/systems/audio.ts`
  - `src/systems/save.ts`
  - `tests/t09.audio.test.ts`, `tests/t09.save.test.ts`
  - `docs/requests/t09.md` (only if needed)
- **Deliverables:**
  - **AudioSystem** (no audio files, no network):
    - Lazy `AudioContext` created/resumed only inside `unlock()` (called from the first pointer/key gesture by `Game`). No context is created at construction. Handle `suspended` state and autoplay policy.
    - Persistent ambient pad (`settings.music`): 2–3 detuned oscillators + lowpass filter + slow LFO, chord progression changing every `AUDIO.padChordSeconds`, gentle stereo/pan movement. Master gain → compressor/limiter to avoid clipping. `setPaused(true)` ducks/pauses the pad and wind; `setSettings()` crossfades sound/music toggles over `AUDIO.fadeSeconds`.
    - `play(name, opts?)`: `chime` (bright bell, pitch rises with `combo`), `ring` (two-tone arpeggio), `shard` (sparkling shimmer), `hit` (low thud + noise burst), `shield` (glassy absorb), `powerup` (rising arp), `boost` (whoosh + sweep), `click` (soft UI tick), `gameover` (descending chord), `achievement`, `daily`, `mission` (short jingles). Each voice is short-lived and disconnected when finished (no node leaks).
    - `update(dt, speedRatio)`: filtered noise wind layer whose gain/cutoff follows speed; smooth changes, no per-frame node creation. Silent / no-op when not unlocked or muted.
    - All nodes created at `ctx.sampleRate`-safe values; guard every WebAudio call so a missing API never throws (e.g. in tests).
  - **save.ts hardening:** keep the public API and existing behavior (`tests/save.test.ts` must still pass). Add explicit `SAVE_VERSION` migration path (unknown fields kept out, older versions upgraded, newer versions parsed best-effort), robust handling of corrupted/non-JSON/partial/wrong-type data, storage quota / `SecurityError` handling, optional memory fallback when localStorage is unavailable, `updatedAt` maintenance, and unit tests. Expose a pure `migrateSave(raw: unknown): SaveData` if you restructure `sanitizeSave`.
- **Tests:**
  - `tests/t09.save.test.ts` — migration from version 0 / missing version, future version, localStorage throwing (mock a throwing `localStorage`), huge/NaN/Infinity numbers, deep garbage, round-trip `persistSave` → `loadSave` with an in-memory storage mock.
  - `tests/t09.audio.test.ts` — pure helpers (e.g. mapping `combo` → frequency, settings → gain targets), and `AudioSystem` methods are safe no-ops without `AudioContext`.
- **Test command:** `npm run typecheck && npx vitest run tests/t09 tests/save.test.ts && npm run build`

---

### t10 — Auto-quality, mobile / touch / gyro / resize / perf, verification, README & Vercel config

- **Branch:** `swarm/t10` · **Worktree:** `.worktrees/t10`
- **Owns:**
  - `src/core/input.ts`
  - `src/systems/quality.ts`
  - `README.md`
  - `vercel.json`
  - `docs/requests/t10.md` (only if needed)
  - `tests/t10.input.test.ts`, `tests/t10.quality.test.ts`
- **Deliverables:**
  - **QualityManager:** `detectInitialQuality()` (cores / `devicePixelRatio` / `navigator.deviceMemory` / `QUALITY_AUTO`), auto mode downgrades one level at a time when the rolling average frame time over `QUALITY_AUTO.sampleFrames` exceeds `QUALITY_AUTO.downgradeFrameMs` (after `warmupSeconds`, with `cooldownSeconds` between changes), optional upgrade after `upgradeWindows` good windows below `upgradeFrameMs` when in auto mode, `setSetting()` for explicit levels (explicit levels never auto-change), `pixelRatio(dpr)` capped per preset (max 2), invokes `onChange(level)` when the effective level changes. `Game.applyQuality` already propagates the level to renderer, bloom, particles, decor and pixel ratio.
  - **InputSystem:** keyboard (WASD + arrows, Space boost, P/Esc pause), desktop mouse steering (relative to viewport center with a dead zone, smoothed), **touch drag** anywhere on the canvas (relative drag, smoothed, multi-touch safe, pointer capture, no scroll/zoom), **two-finger tap** → `boost` action, on-screen boost handled by HUD. Gyro tilt steering: `setTiltEnabled(true)` requests permission (`DeviceOrientationEvent.requestPermission()` on iOS 13+, called from the settings toggle click through `Game.updateSettings`), handles denial gracefully, calibrates neutral orientation, clamps and smooths tilt, falls back silently when unsupported. `reset()` clears all live state on pause/focus loss/visibility change; keys never stick. No actions leak from typing in form fields. Export pure mapping helpers (e.g. `applyDeadzone`, `mapTiltToSteer`, `applyTouchDrag`) for tests.
  - **Verification pass** after all merges: `npm run typecheck`, `npm test`, `npm run build`, `npm run preview`; browser check on desktop (keyboard + mouse) and a phone-sized touch profile. Confirm: no console errors or warnings; 10+ minute run with stable FPS and no memory growth (DevTools performance monitor / `renderer.info.memory`); touch and keyboard both responsive; rewards, shop purchases/equips, daily streak and settings persist after reload; resize and orientation change keep the canvas sharp and the HUD inside safe areas; tab hidden pauses the run; auto-quality downgrades under throttling (DevTools CPU 6× throttle).
  - **README.md:** finalize — accurate run/build/deploy instructions, controls (desktop + mobile + tilt), feature list, short tunables table, save format note, project structure, verification notes, credits.
  - **vercel.json:** final static settings for Vite (`framework: vite`, `buildCommand`, `outputDirectory: dist`, headers/caching only if needed). No server functions.
- **Tests:**
  - `tests/t10.quality.test.ts` — downgrade after sustained slow frames, no downgrade during warm-up or cooldown, explicit setting overrides auto, pixel ratio caps per level, upgrade hysteresis after enough good windows.
  - `tests/t10.input.test.ts` — dead zone, touch drag relative mapping + clamp, tilt mapping + neutral offset, keyboard combination mapping.
- **Test command:** `npm run typecheck && npx vitest run tests/t10 && npm test && npm run build`

---

## 3. Merge order

Workers start in parallel from the base commit. The lead merges finished branches into `main` in this order:

| Order | Branch | Task | Why this position |
| --- | --- | --- | --- |
| 1 | `swarm/t09` | Audio + save hardening | Leaf module. `save.ts` is imported by `game.ts`; early merge stabilizes persistence. |
| 2 | `swarm/t01` | Renderer + sky | Foundational visuals; nothing else depends on its internals. |
| 3 | `swarm/t02` | Player + camera | Leaf module; `obstacles.ts` calls `camera.shake()` and `player.onHit()`, so it should land before t05. |
| 4 | `swarm/t03` | Islands + clouds | Pure decor; only reads config and theme data. |
| 5 | `swarm/t04` | Chunks + spawner | Calls the spawn APIs of t05/t06 stubs; lands before their rewrites so those tasks adapt to real patterns. |
| 6 | `swarm/t05` | Obstacles + power-ups | Depends on camera (t02) and uses audio (t09), particles (t06 stub API). |
| 7 | `swarm/t06` | Pickups + particles | Usable by t05 tests and by t04 patterns. |
| 8 | `swarm/t08` | Rewards, missions, achievements, shop | Logic + `ShopPanel`; must land before t07’s screens integrate it. |
| 9 | `swarm/t07` | UI (HUD, screens, settings, toasts, styles) | Integrates every screen over the finished systems and shop panel. |
| 10 | `swarm/t10` | Quality, input, verification, README, Vercel | Touches the two remaining leaf modules and verifies the merged result end to end. |

### Merge procedure (lead, per task)

```bash
git switch main
git merge --no-ff swarm/tNN -m "merge: tNN <title>"
npm run typecheck && npm test && npm run build
```

- If `docs/requests/tNN.md` exists, the lead applies the config/contract requests to the frozen files in the same merge, then re-runs the checks.
- Conflicts should not happen because ownership is disjoint. If a file outside the task’s list was edited, the lead resolves it in favour of the owner task (or reverts the stray edit) and notes it in the merge commit.
- After t10 merges, the lead runs the final verification and a production deploy check (`vercel --prod` or the dashboard).

## 4. Definition of done (whole project)

- [ ] `npm install && npm run dev` boots to the start screen with no console errors or warnings.
- [ ] `npm run typecheck`, `npm test`, `npm run build` pass on `main`.
- [ ] Full gameplay loop: steer, boost, collect orbs/rings/shards/power-ups, hit obstacles, lose 3 hearts, game over, play again.
- [ ] Shop purchases and equips change the crane, trail and sky live and persist after refresh.
- [ ] Daily streak, achievements (16) and 3 session missions pay out and show toasts.
- [ ] Sky cycles sunset → dusk → night (stars) → dawn and loops seamlessly; 5 sky themes work.
- [ ] Audio starts only after the first user gesture; mute and music toggles work.
- [ ] 60 fps on mid-range phones, up to 144 fps on desktop; auto-quality downgrades under load; pixel ratio capped at 2.
- [ ] 10+ minutes of play with no FPS drop and no steady memory growth.
- [ ] Keyboard, mouse, touch drag, two-finger tap / boost button and gyro tilt all work; resize and orientation are handled; safe areas respected.
- [ ] Production build runs on Vercel from `dist/`.
