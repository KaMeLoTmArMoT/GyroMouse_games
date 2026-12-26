# Ship Class Progression Roadmap

Closes the **~30× scale gap** between current strike craft (`mosquito` `5u`, `torpedo_bomber` `11u`, visual `~11–14u`) and capital Giants (`400u`).

## Current Anchor Tiers (`reworkProfiles.ts`)

| Hull | Size | SH / AR / HU | Speed | Turn / LatG | Primary Weapon Range |
|---|---:|---|---:|---|---|
| `mosquito` (piloted / drone) | `5` | `70 / 40 / 90` | `420` | `5.2` / `1100` (`∞`) | `750` (`Light Pulse Blaster`) |
| `torpedo_bomber` | `11` | `160 / 100 / 200` | `315` | `3.1` / `800` | `2600` (`Heavy Siege Torpedo`) |
| `human_obereg_giant` | `400` | `24000 / 48000 / 80000` | `48` | `0.16` | `2450` (`Broadside Heavy Railgun`), `1550` / `1100` flak PD |
| `alien_monolith_giant` | `400` | `26000 / 48000 / 72000` | `24` | `0.09` | `3900` (`Spinal Lance Laser`), `2400` plasma, `1520` / `750` PD |

## Recommended Bottom-Up Order

1. **Corvette / Gunship (`~28–38u`)**
   - **Role:** Fast anti-swarm screen & flanker bridging strike craft and capitals.
   - **RPS:** Hunts `mosquito` / `torpedo_bomber`; vulnerable to focused frigate/destroyer fire and capital main batteries.
   - **Pacing:** Fast intercepts and local flank swings ("качелі") without melting capitals solo.
   - **Visual pipeline:** Concept-first hull sheet → `render_ship_preview.mjs` → `hullMountValidator.ts`.

2. **Frigate / Destroyer (`~60–95u`)**
   - **Role:** Line-combat workhorse (long-range rail/missiles or heavy PD/flak screen) enabling true `fleet_vs_fleet`.
   - **RPS:** Checks corvettes and screens capitals from bombers; punished by cruisers and flanking swarms if unescorted.
   - **Pacing:** Mid-range attrition with distinct salvo/volley rhythms and counter-battery exchanges ("качелі").
   - **Visual pipeline:** Concept-first hull sheet → `render_ship_preview.mjs` → `hullMountValidator.ts`.

3. **Cruiser (`~130–180u`)**
   - **Role:** Pocket capital with 8-sector directional armor, fewer turrets, and higher maneuverability than Giants.
   - **RPS:** Breaks frigate/destroyer lines and threatens exposed Giant flanks; countered by concentrated bombers or Giants.
   - **Pacing:** Directional armor angling and subsystem damage create mid-fight momentum reversals ("качелі").
   - **Visual pipeline:** Concept-first hull sheet → `render_ship_preview.mjs` → `hullMountValidator.ts`.

4. **Support / Tender / Carrier (`~120–200u`)**
   - **Role:** Fleet multiplier built once line classes exist (Shield Haven aura, repair, `mosquito` / `torpedo_bomber` launch).
   - **RPS:** Sustains line ships and projects strike power; fragile if caught by flankers or cruisers.
   - **Pacing:** High-value objective that creates push/counter-push tempo ("качелі") around protection vs. sniping.
   - **Visual pipeline:** Concept-first hull sheet → `render_ship_preview.mjs` → `hullMountValidator.ts`.

## Shared Acceptance Criteria

- Distinct RPS counter-role verified in `npm run bench:rework` with dynamic back-and-forth pacing ("качелі") and zero timeouts.
- Visuals follow [ship_visual_pipeline.md](./ship_visual_pipeline.md): concept sheet, `render_ship_preview.mjs` inspection, and green `hullMountValidator.ts`.
