# Open items

Newest first. Close an item with a dated line when it is done.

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
