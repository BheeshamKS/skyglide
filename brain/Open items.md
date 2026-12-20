# Open items

Newest first. Close an item with a dated line when it is done.

## 2026-12-20 (final pass, v1.0.0) — what still needs a human or a real phone

- Sound by ear: audio context is confirmed `running` after the first gesture, but nobody has listened to the pad, wind, chimes, hits or music.
- Real phone frame rate and heat: only headless Chrome on the desktop GPU (60 fps) and a CPU-throttled auto-quality run were measured.
- Real touch hardware: touch drag and HUD tap were driven through CDP touch events. Two-finger boost, gyro tilt and the iOS motion permission prompt are not driven.
- Real phone audio unlock: the phone emulation showed Chrome's "AudioContext was not allowed to start" warning during the synthesized touch (activation arrives after pointerdown in CDP); the context is `running` right after the tap. Confirm no such warning on a real phone browser.
- Deploy: Vercel steps are in README and `docs/DEPLOY.md`; the lead deploys. HTTPS is needed for tilt permission on a real phone.
- No on-screen pause control on touch (keyboard P / Esc only); the run pauses when the tab is hidden. Spec does not ask for a touch pause.
- Auto quality upgrades only when the frame time stays under 12.5 ms (~80 fps), so on a 60 Hz screen a run that drops a level will not step back up. By design; mention to the user.
- Game-over panel scrolls on 720 px desktop height (Retry at the bottom; Shop/Menu cut at the fold). Usable; could be tightened.
- Headless Chrome with vsync off shows occasional 250-300 ms frames in steady state with no quality switch; not seen on the 60 fps pass.

## 2026-12-20 (after pass 2)

- Audio still not heard: the browser pass is headless, so chimes, music and the first-gesture unlock are unchecked by ear.
- Touch drag, two-finger boost, gyro tilt and iOS motion permission are unchecked (only mouse and keyboard input were driven).
- Real phone frame rate is unchecked; the desktop GPU run held 60 fps in headless Chrome.
- Sun still reads as a large soft glow on the phone start screen, but the crane is clear during flight.
- t10 (quality manager, input system, README, Vercel) not started. `vercel.json` deploy pending. (Closed in final pass: t10 merged; Vercel deploy left to the lead.)
- Game-over panel scrolls on short desktop heights (Retry at the bottom edge); usable, could be tightened.

## 2026-12-20 (after first browser pass)

- Game over screen not seen yet in a browser. Headless software WebGL is too slow; check on a real GPU.
- Audio not heard or checked yet (headless run, no real speaker output).
- Real frame rate not measured (software WebGL). Check 60 fps on a mid-range phone and up to 144 fps on desktop.
- Sun looks very large and bright in flight and washes out the white crane at screen center. Tune sun size, bloom or player glow.
- Lane centres are at x = -5.55, -1.85, 1.85, 5.55, so flying at dead centre (x = 0) sits in the gap between lanes and collects or hits nothing. Decide if the start position should be on a lane.
- Shop, settings, HUD polish and README are wave 2 (t07, t08, t10).

## 2026-12-20 (wave 1 merge pass)

- Browser look still unchecked after wave 1: Play start, pause and game over screens, camera modes, shield and magnet visuals, storm edge dim, cloud tint against the sky, and the console for errors.
- Wave 2 workers (t07 UI, t08 rewards/shop, t09 audio/save, t10 quality/input) are not started.

## 2026-12-20

- Not deployed to Vercel yet. `vercel.json` exists, deploy is pending.
- No playtest in a real browser yet. The Play button and the browser console are unchecked.
- 10 worker tasks pending: t01 to t10 (see [[Swarm plan]]).
