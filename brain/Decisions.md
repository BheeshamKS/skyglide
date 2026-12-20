# Decisions

Dated list of choices that are meant to stay.

## 2026-12-20

- Stack: Vite + TypeScript + Three.js. No game engine. No backend.
- Assets: procedural only. Geometry, materials, sky, particles and audio are all made in code.
- No external 3D models, textures or audio files.
- No new runtime dependencies are planned.
- Workers work on `swarm/tNN` branches in `.worktrees/tNN` folders. `.worktrees/` is ignored by git.
- The lead merges each task with `git merge --no-ff`.
- One tuning file, `src/config.ts`, owned by the lead. Workers request changes via `docs/requests/tNN.md`.
- Save data lives in localStorage under `skyglide.save`, versioned and parsed safely.
- Audio starts only after the first user gesture.
