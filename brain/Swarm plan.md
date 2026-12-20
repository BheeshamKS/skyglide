# Swarm plan

10 workers build in parallel. Full details (deliverables, APIs, exact test commands) are in `docs/swarm_plan.md`.

## Rules

- Workers never edit frozen files. See [[Architecture]].
- One branch per task: `swarm/tNN`, in worktree `.worktrees/tNN`.
- Tests go in `tests/tNN.<name>.test.ts` only.
- Config or contract needs go to `docs/requests/tNN.md`; the lead applies them in the merge pass.
- Public API of each stub stays stable.

## Tasks

| Task | Branch | Worktree | Title | Owned files |
| --- | --- | --- | --- | --- |
| t01 | `swarm/t01` | `.worktrees/t01` | Renderer, post-processing and sky / time-of-day | `src/core/renderer.ts`, `src/world/sky.ts`, `tests/t01.sky.test.ts` |
| t02 | `swarm/t02` | `.worktrees/t02` | Player model, wing flap, trail, steering, chase camera | `src/entities/player.ts`, `src/core/camera.ts`, `tests/t02.player.test.ts` |
| t03 | `swarm/t03` | `.worktrees/t03` | World decor: islands, ruins, clouds, waterfalls, crystals | `src/world/islands.ts`, `src/world/clouds.ts`, `tests/t03.decor.test.ts` |
| t04 | `swarm/t04` | `.worktrees/t04` | Chunks, spawner, obstacle patterns, pooling rules | `src/world/chunks.ts`, `src/world/spawner.ts`, `tests/t04.spawner.test.ts` |
| t05 | `swarm/t05` | `.worktrees/t05` | Obstacles, collisions, lives, invincibility, power-ups | `src/entities/obstacles.ts`, `src/entities/powerups.ts`, `tests/t05.obstacles.test.ts` |
| t06 | `swarm/t06` | `.worktrees/t06` | Pickups (orbs, rings, star shards), combo, particles | `src/entities/pickups.ts`, `src/entities/particles.ts`, `tests/t06.pickups.test.ts` |
| t07 | `swarm/t07` | `.worktrees/t07` | UI: loading, start, HUD, pause, game over, settings, toasts, styles | `index.html`, `src/ui/styles.css`, `src/ui/hud.ts`, `src/ui/screens.ts`, `src/ui/settings.ts`, `src/ui/toast.ts` |
| t08 | `swarm/t08` | `.worktrees/t08` | Shop, skins, trails, themes, daily streak, achievements, missions | `src/systems/rewards.ts`, `src/systems/missions.ts`, `src/systems/achievements.ts`, `src/ui/shop.ts` (+ optional `src/ui/shop.css`), `tests/t08.*.test.ts` |
| t09 | `swarm/t09` | `.worktrees/t09` | Audio (procedural WebAudio) and save persistence hardening | `src/systems/audio.ts`, `src/systems/save.ts`, `tests/t09.audio.test.ts`, `tests/t09.save.test.ts` |
| t10 | `swarm/t10` | `.worktrees/t10` | Auto-quality, mobile / touch / gyro / resize / perf, verification, README, Vercel config | `src/core/input.ts`, `src/systems/quality.ts`, `README.md`, `vercel.json`, `tests/t10.input.test.ts`, `tests/t10.quality.test.ts` |

Each worker may also add `docs/requests/tNN.md`.

## Merge order

1. t09 — audio and save
2. t01 — renderer and sky
3. t02 — player and camera
4. t03 — islands and clouds
5. t04 — chunks and spawner
6. t05 — obstacles and power-ups
7. t06 — pickups and particles
8. t08 — rewards, missions, achievements, shop
9. t07 — UI
10. t10 — quality, input, verification, README, Vercel

Lead merges each branch with `git merge --no-ff swarm/tNN`, applies `docs/requests/tNN.md`, then runs typecheck, tests and build.
