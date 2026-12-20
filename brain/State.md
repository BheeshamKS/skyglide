# State

Dated log, newest first.

## 2026-12-20 (final pass: t10 merge, v1.0.0)

- `swarm/t10` merged with `--no-ff` (`18c377b`, t10 commit `c5129fc`), no conflicts. Kept its `renderer.ts` composer-keep perf fix.
- Checks after merge: typecheck exit 0, 19 test files / 330 tests pass, build exit 0 (`index.html` 4.82 kB, CSS 32.68 kB, app JS 191.20 kB, three 593.21 kB).
- Browser pass with real GPU, headless Chrome 159, 1280x720 and 390x844 (mobile emulation, touch events), fresh profile each. Screenshots in `docs/shots/final/`: desktop/phone 01-start, 02-flight, 03-pause, 04-shop, 05-missions, 06-settings, 07-gameover, plus `phone-08-after-drag.jpg`. Phone shots resized to 390x844.
- Audio: 0 AudioContexts before the first gesture; after the first real Play click/tap, one context, state `running`, no suspended context. Phone emulation logs "AudioContext was not allowed to start" during the CDP touch tap only: the synthesized touch sets user activation ~25 ms after pointerdown, and the context is `running` right after. Sound was not listened to.
- Touch: drag from x=110 to x=320 at y=608 (lower half) moved the crane from x=-1.85 to x=9, steerX reached 1.0, max per-frame step 0.44 units (no jump), release cleared steer and touches. Tap on the Boost button gave steer 0 and zero crane movement, touches 0.
- Auto quality (unthrottled headless run): `auto` started `high`; under 20x CPU throttle it stepped down to `medium` at 8.8 s (avg 63.6 ms, fog far 215 -> 202.1); after throttle removal it stepped back up to `high` at 19.5 s. No console error. No scene shader recompiles: programs 28 -> 28 on the switch.
- Fixed: a mid-run drop to Low switched to direct rendering and compiled 18 new scene shader variants. `RenderSystem.render()` now keeps using the existing composer once it is built; Low only turns bloom and vignette off. Re-checked: programs stay 28 across high -> low -> high, same composer and bloom pass.
- README: fixed the touch Pause row (there is no on-screen pause on touch; the run pauses when the tab is hidden), added the repo link and deploy pointer, updated the Low render path text.
- Tag `v1.0.0` on the final commit; `main` and tag pushed to origin. Not deployed.
- Known: headless Chrome with vsync off shows 2-5 frames over 80 ms per 3 s in steady state with no quality switch; this is a headless artifact, not tied to switches.

## 2026-12-20 (pass 2: t08 + t07 merges and browser pass)

- `swarm/t08` merged (`826ed93`) then `swarm/t07` merged (`747de2d`), both with `--no-ff`, no conflicts.
- Applied t07 request: `Game.pause()` passes `state.snapshot(save.orbs)` into `screens.showScreen('pause', ...)` so the pause panel shows live run stats. t08 had no request.
- Player start x is now -1.85 (`FLIGHT.startX`), the centre of lane 1; the camera still follows the player.
- Sun tamed: `SKY.sunSize` 0.03, `SKY.sunGlow` 0.2, sun disc 0.95 in the sky shader, bloom strength 0.24. The crane reads clearly in both desktop and phone shots.
- Fixed from the browser pass: run-end toasts covered the Game Over heading and score. The screen layer now sits above the toast stack while the game-over screen is active (`.screens:has(.screen-gameover.active)`).
- Browser pass with real GPU in headless Chrome (60 fps): desktop 1280x720 and phone 390x844. All 7 shots each size in `docs/shots/pass2/`. Game over reached in both (standing still on lane 1, 3 hits). No console errors or warnings. No horizontal overflow or clipped panels at phone width.
- Checks: typecheck exit 0, 17 test files / 294 tests pass, build exit 0, dev HTTP 200.
- t10 is not started.

## 2026-12-20 (t09 merge and first browser pass)

- `swarm/t09` merged into `main` with `--no-ff` (audio + save hardening). No conflicts.
- `SAVE.version` set to 2 in `src/config.ts` (t09 request). The old v1 save test passes through migration; no test expectation needed a change.
- First browser pass in headless Chromium via CDP at 1280x720: start screen, Play and 10 s of flight, Escape pause. No console errors or warnings.
- Fixed one visual bug found in the pass: the default trail ribbon ran behind the camera and filled the screen as a large beige beam. Trail points farther than `TRAIL_MAX_BEHIND` (6.6 units) behind the player are now dropped in `src/entities/player.ts`.
- Game over not reached in the smoke window (headless software WebGL ran at about 4 fps; one extra 40 s run took only one hit and ended at 2 hearts).
- Screenshots saved in `docs/shots/smoke/`.
- Checks after fixes: typecheck exit 0, 11 test files / 192 tests pass, build exit 0, dev HTTP 200.
- Wave 2 (t07, t08, t10) is not started.

## 2026-12-20 (wave 1 merge pass)

- Wave 1 merged into `main` with `--no-ff` in order t01 to t06, no conflicts. Merges: `5e808f3` (t01), `aa5d3df` (t02), `ed2d551` (t03), `ef59fea` (t04), `abfdcca` (t05), `3a7be02` (t06).
- Lead follow-up commit after the merges applies the worker requests:
  - `SKY.cycleSeconds` is now 150 (`src/config.ts`, t01).
  - `game.ts` calls `camera.setMode()` on menu / play / gameover and `player.setMagnetVisible()` while magnet is active (t02).
  - `RenderSystem.setStormDim()` adds a dark violet-blue screen-edge overlay while `slowTimer > 0` (t05).
  - Ring miss drops the combo once (t06). No double drop existed, so no code change in `pickups.ts`.
  - Clouds now read the cloud tint from the live `Sky` palette (`Sky.copyCloudTint()`, `Clouds.setTintSource()`), so cloud tint stays in sync through theme cross-fades (t03 note).
- Checks: typecheck exit 0, 9 test files / 167 tests pass, build exit 0, dev server HTTP 200.
- Wave 2 (t07 to t10) is not started.

## 2026-12-20

- Base scaffold is on `main`, commit `d7fae3d`.
- Public repo: https://github.com/BheeshamKS/skyglide
- `npm run typecheck` is green.
- `npm run build` is green.
- 47 tests pass.
- Brain vault added under `brain/`.
- No worker branch has started yet.
