# Tests and commands

Run from the repo root (or from a worktree folder).

## Commands

- `npm run typecheck` — `tsc --noEmit`
- `npm test` — `vitest run`
- `npm run build` — typecheck, then production build into `dist/`
- `npm run dev` — dev server on http://127.0.0.1:5173
- `npm run preview` — serve the production build on http://127.0.0.1:4173

## Wave 1 merge pass (2026-12-20, after merges `5e808f3` to `3a7be02`)

- `npm run typecheck`: exit 0, no errors.
- `npm test`: exit 0, 9 test files, 167 tests pass.
  - `tests/t01.sky.test.ts`: 17 tests
  - `tests/t02.player.test.ts`: 15 tests
  - `tests/t03.decor.test.ts`: 14 tests
  - `tests/t04.spawner.test.ts`: 37 tests
  - `tests/t05.obstacles.test.ts`: 23 tests
  - `tests/t06.pickups.test.ts`: 14 tests
  - `tests/score.test.ts`: 14 tests
  - `tests/save.test.ts`: 18 tests
  - `tests/gameState.test.ts`: 15 tests
- `npm run build`: exit 0, no warnings.
  - `dist/index.html`: 2.46 kB (gzip 1.07 kB)
  - CSS: 10.22 kB (gzip 2.97 kB)
  - App JS: 139.67 kB (gzip 43.27 kB)
  - Three.js chunk: 593.21 kB (gzip 147.44 kB)
- Dev server: Vite ready in about 0.2 s, HTTP 200 on `/`.

## Baseline (2026-12-20, commit `d7fae3d`)

- `npm run typecheck`: exit 0, no errors.
- `npm test`: exit 0, 3 test files, 47 tests pass.
  - `tests/score.test.ts`: 14 tests
  - `tests/save.test.ts`: 18 tests
  - `tests/gameState.test.ts`: 15 tests
- `npm run build`: exit 0, no warnings.
  - `dist/index.html`: 2.46 kB (gzip 1.07 kB)
  - CSS: 10.22 kB (gzip 2.97 kB)
  - App JS: 80.14 kB (gzip 24.72 kB)
  - Three.js chunk: 539.49 kB (gzip 133.12 kB)
- `npm run build` time: about 1.7 s.
- Dev server: starts in about 0.2 s, HTTP 200 on `/`.

## Worker test pattern

- `npx vitest run tests/tNN` matches only that task's tests.
- Per-task test commands are listed in `docs/swarm_plan.md`.
