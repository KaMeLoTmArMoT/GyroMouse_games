# Space Battler Ship Visual Pipeline

Concise workflow for adding, previewing, and verifying Space Battler rework hulls (`human_obereg_giant`, `alien_monolith_giant`, `mosquito`, `torpedo_bomber`).

## End-to-End Workflow

1. **Concept & silhouette** — establish bow (+X right), deck zones, and team palette (`#38bdf8 / #0f172a / #0284c7` for team 0, `#f87171 / #450a0a / #dc2626` for team 1).
2. **Procedural TS hull** — implement Canvas 2D geometry in `frontend/src/canvas/` (`humanGiantHull.ts`, `alienGiantHull.ts`, or `reworkHullRenderer.ts`). Keep hulls centered on the local origin oriented along `+X`.
3. **Sprite cache baking** — static hull geometry is baked by `ShipSpriteCache` (see [rendering_pipeline.md](./rendering_pipeline.md)); turrets, muzzle flashes, plumes, and shields remain live per-frame layers.
4. **Headless preview PNG** — render multi-panel visual verification screenshots directly from the real TS profiles and renderer (command below).
5. **Deterministic mount validation** — run Vitest checks for rework turret mounts/bounds alongside the legacy Python validator when legacy hulls change.

## Headless Preview Script

`games/space_battler/frontend/scripts/render_ship_preview.mjs` bundles `reworkProfiles.ts` and `reworkHullRenderer.ts` in memory via `esbuild` and screenshots an HTML Canvas using headless Edge or Chrome (no extra npm/Python packages required).

```bash
node games/space_battler/frontend/scripts/render_ship_preview.mjs \
  --ship all \
  --show-mounts \
  --out path/to/preview.png
```

Options:

- `--ship <hullModel|all|a,b>` — one or more of `mosquito`, `torpedo_bomber`, `human_obereg_giant`, `alien_monolith_giant`, or `all` (default).
- `--show-mounts` — overlays turret mount circles and facing ticks color-coded by weapon type (`railgun`, `beam_laser`, `plasma`, `missile`, `point_defense`).
- `--out <path>` — output PNG path (default: `./ship_preview.png`).

Each ship row renders three panels:

1. **1.0× Hero** — full hull with reference crosshair and dimensions.
2. **1.45× Close-Up** — zoomed hull detail with turret mount offsets and facing ticks.
3. **Tactical Scale** — hull at 48 px / 24 px / 11 px plus the `TACTICAL_ICON_PX = 5.5` icon shape (`dart`, `delta`, or `arrow`).

## Validators: Legacy vs Rework

- **Legacy hulls** (`lightHullDepth.ts`, `capitalHullDepth.ts`, `shipRenderer.ts`): validated by `games/space_battler/backend/src/balance/hull_geometry.py` (`uv run pytest -q` in `games/space_battler/backend`). It parses literal Canvas path statements and does not cover the rework procedural hulls.
- **Rework hulls** (`human_obereg_giant`, `alien_monolith_giant`, `mosquito`, `torpedo_bomber`): validated in TypeScript via Vitest (`npm run test:fast`) and visually verified with `render_ship_preview.mjs --show-mounts`.

## Reference Concepts

Compressed final concept references (`max 1024 px` long edge, JPEG quality 80):

| Ship / Sheet | Reference Image |
| --- | --- |
| Human Giant (`human_obereg_giant`) | [human_obereg_giant.jpg](./assets/concepts/human_obereg_giant.jpg) |
| Alien Giant (`alien_monolith_giant`) | [alien_monolith_giant.jpg](./assets/concepts/alien_monolith_giant.jpg) |
| Mosquito Interceptor (`mosquito`, Human top / Alien bottom) | [mosquito_sheet.jpg](./assets/concepts/mosquito_sheet.jpg) |
| Torpedo Bomber (`torpedo_bomber`, Human top / Alien bottom) | [torpedo_bomber_sheet.jpg](./assets/concepts/torpedo_bomber_sheet.jpg) |
| Corvette (`corvette`, Human left / Alien right) | [corvettes_sheet.jpg](./assets/concepts/corvettes_sheet.jpg) |
| Frigate / Destroyer (`frigate`, Human left / Alien right) | [frigates_sheet.jpg](./assets/concepts/frigates_sheet.jpg) |
| Cruiser (`cruiser`, Human left / Alien right) | [cruisers_sheet.jpg](./assets/concepts/cruisers_sheet.jpg) |
| Asteroids (`megaboulder`, `asteroids`, variations sheet) | [asteroids_sheet.jpg](./assets/concepts/asteroids_sheet.jpg) |
| Orbital Station (`orbital_station`, Haven concept) | [orbital_station.jpg](./assets/concepts/orbital_station.jpg) |
