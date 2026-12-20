# Architecture

Short map of the source tree. Full rules live in `docs/swarm_plan.md`.

## Entry and contracts

- `src/main.ts` — entry point. Creates `Game` and boots it. Frozen, lead-owned.
- `src/config.ts` — all tuning values and catalogs: speeds, bounds, spawn rates, combo, colors, quality presets, skins, trails, themes, achievements, missions, daily rewards. Frozen, lead-owned.
- `src/types.ts` — shared TypeScript contracts. Frozen, lead-owned.

## Modules

- `src/core/` — `game.ts` (orchestrator, phase machine, UIActions) and `events.ts`, `loop.ts` are frozen, lead-owned.
- `src/core/` workers — `renderer.ts` (t01), `camera.ts` (t02), `input.ts` (t10).
- `src/world/` — `sky.ts` (t01), `islands.ts` and `clouds.ts` (t03), `chunks.ts` and `spawner.ts` (t04).
- `src/entities/` — `player.ts` (t02), `obstacles.ts` and `powerups.ts` (t05), `pickups.ts` and `particles.ts` (t06).
- `src/systems/` — `gameState.ts` and `score.ts` are frozen, lead-owned.
- `src/systems/` workers — `rewards.ts`, `missions.ts`, `achievements.ts` (t08), `audio.ts` and `save.ts` (t09), `quality.ts` (t10).
- `src/ui/` — `hud.ts`, `screens.ts`, `settings.ts`, `toast.ts`, `styles.css` (t07), `shop.ts` (t08).
- `index.html` — owned by t07 after the base commit.

## Frozen files (lead-owned, workers never edit)

- `src/config.ts`
- `src/types.ts`
- `src/core/game.ts`
- `src/core/events.ts`
- `src/core/loop.ts`
- `src/main.ts`
- `src/systems/gameState.ts`
- `src/systems/score.ts`
- `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`
- `docs/swarm_plan.md`

Config or contract changes go through the lead in the merge pass, via `docs/requests/tNN.md`.
