# Open items

Newest first. Close an item with a dated line when it is done.

## 2026-12-20 (after pass 2)

- Audio still not heard: the browser pass is headless, so chimes, music and the first-gesture unlock are unchecked by ear.
- Touch drag, two-finger boost, gyro tilt and iOS motion permission are unchecked (only mouse and keyboard input were driven).
- Real phone frame rate is unchecked; the desktop GPU run held 60 fps in headless Chrome.
- Sun still reads as a large soft glow on the phone start screen, but the crane is clear during flight.
- t10 (quality manager, input system, README, Vercel) not started. `vercel.json` deploy pending.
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
