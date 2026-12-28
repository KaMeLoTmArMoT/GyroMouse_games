# AGENTS.md

## Commands

| Task | Command |
|---|---|
| Dev server (LAN, port 5175) | `npm run dev` |
| Build (typecheck + bundle) | `npm run build` |
| Preview production build | `npm run preview` |
| Type-check only | `npx tsc --noEmit` (root) |
| Lint / Format | `npm run lint` / `npm run format` (Biome, root) |
| Space Battler | `npm run test:fast` (vitest) / `npm run lint:space-battler` (oxlint) (root) |

## Rules

- Do not run `npm run build` or `npm run dev` unless explicitly asked.
- **STRICTLY FORBIDDEN (gyro/keyboard-driven games):** Never add mouse/cursor tilt controls (`mouseEnabled`, `pointermove` steering) unless explicitly requested; controls must remain strictly keyboard-driven (WASD / Arrow keys / Space). Does not apply to `space_battler`'s `TacticalCanvas` camera pan/tilt/selection.
- **CAB Delegation (`cab.cmd`):**
  `cab.cmd --engine opencode --model <model> --effort <effort> --repo . --mode execute --timeout <seconds> --prompt-file scratch/<task_file>.md`
  - **Astra** (`azure/gpt-6-astra`): simulation balance, math specs, economic modeling
  - **Sol** (`azure/gpt-6.1-sol`): core engine refactoring, physics, math algorithms
  - **Terra** (`azure/gpt-6.1-terra`): frontend UI, React components, canvas rendering, SVG design

### Space Battler
- Never change calibrated combat/simulation hyperparameters (damage, fire rates, cooldowns, speeds, turn rates, hull/armor/shield values, ship/shield sizes, `ARENA_RADIUS`, timestep) without prior discussion, analytical justification, and user approval. Solve placement/navigation with geometry, compaction, and algorithms.
- No nested full-population scans in 60 Hz loops; share phase-local blackboards, team worklists, or spatial grids with current indexes and conservative bounds.
- Preserve deterministic tie-breaking and floating-point accumulation order (stable IDs, ascending source indices); verify equivalent combat state.
- Use targeted benchmarks or bisection/golden-section search for balance exploration (`games/space_battler/docs/profiling_and_optimization.md`), avoiding long brute-force sweeps.
- **Gamedev Best-Practices First:** Before writing or rewriting complex spatial, pathfinding, steering, or rendering logic, research proven gamedev algorithms/libraries (evaluate 2–3 options on determinism, complexity, and ROI) rather than inventing ad-hoc heuristics; always benchmark before/after with `npm run bench:scenarios`.
- **Step-Over-Step Benchmarking:** Benchmark every optimization wave/sub-step against its immediate predecessor (`Wave N-1 -> Wave N`) on identical presets, seeds, and hardware. Report a cumulative `Baseline -> Wave N` summary only at the end.
- **Tests & Validators:** When refactoring hull paths or shield geometry in `frontend/src/canvas/` or `shieldGeometry.ts`, update and run `games/space_battler/backend` (`uv run pytest -q`). Avoid brittle `.split()` parsing (raise explicit `ValueError` on missing anchors) and deduplicate identical weapon fixtures in unit tests rather than duplicating long 60 Hz simulations that risk 5s Vitest timeouts.

### Cyber Air Hockey Controls (STRICT)
- **Player 1 (Left Paddle / Blue):** `W` / `S` or `Up` / `Down`
- **Player 2 (Right Paddle / Red):** `A` / `D` or `Left` / `Right`

## Structure & Architecture

- **Vite multi-page app:** `/index.html` (hub), `games/{marble_maze,subway_runner,crane_tower,artillery_siege,cyber_pong,wormix,void_dungeon}/index.html`, and `games/space_battler/frontend/index.html`.
- **Not an npm workspaces monorepo:** `shared/` is imported via relative paths from `games/`.
- **Physics tilt:** Gravity vector rotation on Rapier3D (not board rotation); marble body requires `setSleeping(false)` or it freezes on low input.
- **Input (`shared/inputManager.ts`, `SharedInputManager`):** WASD/Arrows with `blur` cleanup; auto-connects to `ws://127.0.0.1:5006`; `GyroInputState`, `reCenter()` via `KeyC` (never `Space` — used in games) or `calibrate` payload, `getSteeringValue()`.
- **Settings (`shared/settingsOverlay.ts`, `.css`):** `SettingsOverlay` opens on `ESC` or gear icon; persists `mode`, `sensitivity`, `invertX`, `invertY` to `localStorage` (`gyromouse_settings_<game_id>`).
- **Menus (`shared/menuNav.ts`, `MenuNav`):** 2D spatial grid navigation via bounding client rects.
- **Audio / RNG:** `SharedAudioManager.isMuted = true` by default; `SeededRandom` (FNV hash + LCG) for reproducible mazes.
