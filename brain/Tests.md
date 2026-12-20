# Tests and commands

Run from the repo root (or from a worktree folder).

## Commands

- `npm run typecheck` — `tsc --noEmit`
- `npm test` — `vitest run`
- `npm run build` — typecheck, then production build into `dist/`
- `npm run dev` — dev server on http://127.0.0.1:5173
- `npm run preview` — serve the production build on http://127.0.0.1:4173

## Pass 2 (2026-12-20, after t08 `826ed93` and t07 `747de2d`)

- `npm run typecheck`: exit 0.
- `npm test`: exit 0, 17 test files, 294 tests pass.
  - New: `tests/t07.ui.test.ts` 29, `tests/t08.shop.test.ts` 13, `t08.achievements` 12, `t08.missions` 15, `t08.rewards` 19, `t08.daily` 14.
- `npm run build`: exit 0, no warnings.
  - `dist/index.html`: 4.82 kB (gzip 1.73 kB)
  - CSS: 32.65 kB (gzip 7.55 kB)
  - App JS: 180.41 kB (gzip 54.39 kB)
  - Three.js chunk: 593.21 kB (gzip 147.44 kB)
- Browser pass, headless Chrome 159 with GPU (`--enable-gpu --ignore-gpu-blocklist`), 60 fps, CDP script:
  - 1280x720 and 390x844 (mobile emulation), fresh profile each.
  - Flow: start screen -> Play via mouse click -> 10 s flight (mouse at centre, no steering) -> Escape pause -> Quit -> Shop -> Missions -> Settings -> Play -> hold still to game over.
  - Game over reached in both sizes: desktop 1,665 m / 3 hits, phone 2,125 m / 3 hits.
  - Console: no errors, no warnings, no exceptions in either size.
  - Layout check: no page horizontal overflow, no element past the viewport edge, no clipped text in shop / missions / settings / game over at 390x844.
  - Screenshots: `docs/shots/pass2/desktop-01..07-*.jpg` and `phone-01..07-*.jpg`.

## t09 merge and browser pass (2026-12-20, `SAVE.version` = 2)

- `npm run typecheck`: exit 0, no errors.
- `npm test`: exit 0, 11 test files, 192 tests pass.
  - New: `tests/t09.audio.test.ts` 10 tests, `tests/t09.save.test.ts` 15 tests.
  - Existing tests are unchanged; the v1 save test passes through migration to schema 2.
- `npm run build`: exit 0, no warnings.
  - `dist/index.html`: 2.46 kB (gzip 1.07 kB)
  - CSS: 10.22 kB (gzip 2.97 kB)
  - App JS: 150.02 kB (gzip 46.44 kB)
  - Three.js chunk: 593.21 kB (gzip 147.44 kB)
- Dev server: Vite ready in about 0.2 s, HTTP 200 on `/`.
- Browser pass (headless Chrome 159, CDP script, 1280x720, software WebGL):
  - Start screen loads, loader fades out, Play button works (real mouse click).
  - 10 s of flight: HUD shows score, distance, combo, hearts and BOOST button; crane, islands, clouds and waterfalls render.
  - Escape pauses and the Pause panel shows.
  - Console: no errors, no warnings, no exceptions.
  - Game over: not reached in the window (software WebGL ran at about 4 fps).
  - Extra run at 640x360 (40 s real time, 1399 m game distance): 33 orbs, 5 rings, 1 hit, 3 obstacles active, score 1882, still playing.
  - Screenshots: `docs/shots/smoke/01-start.jpg`, `02-play.jpg`, `03-pause.jpg`.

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
