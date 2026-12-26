# Ship Class Progression Roadmap

Closes the **~30× scale gap** between current strike craft (`mosquito` `5u`, `torpedo_bomber` `11u`, visual `~11–14u`) and capital Giants (`400u`).

## Current Anchor Tiers (`reworkProfiles.ts`)

| Hull | Size | SH / AR / HU | Speed | Turn / LatG | Primary Weapon Range |
|---|---:|---|---:|---|---|
| `mosquito` (piloted / drone) | `5` | `70 / 40 / 90` | `420` | `5.2` / `1100` (`∞`) | `750` (`Light Pulse Blaster`) |
| `torpedo_bomber` | `11` | `160 / 100 / 200` | `315` | `3.1` / `800` | `2600` (`Heavy Siege Torpedo`) |
| `corvette` (Human Escort Gunship) | `32` | `900 / 1200 / 1800` | `215` | `1.45` / `520` | `1450` (`Escort Autocannon`), `1150` (`Escort Flak PD` ×2) |
| `corvette` (Alien Strike Corvette) | `30` | `1100 / 1050 / 1650` | `245` | `1.75` / `600` | `1550` (`Strike Pulse Cannon`), `1200` (`Wing Pulse PD` ×2) |
| `human_obereg_giant` | `400` | `24000 / 48000 / 80000` | `48` | `0.16` | `2450` (`Broadside Heavy Railgun`), `1550` / `1100` flak PD |
| `alien_monolith_giant` | `400` | `26000 / 48000 / 72000` | `24` | `0.09` | `3900` (`Spinal Lance Laser`), `2400` plasma, `1520` / `750` PD |

## Recommended Bottom-Up Order

1. **Corvette / Gunship (`30–32u`) — IMPLEMENTED**
   - **Role:** Fast anti-swarm screen & flanker bridging strike craft and capitals.
   - **Shipped stats (`reworkProfiles.ts`, cost `750`):**
     - **Human Escort Gunship (`size: 32`):** `900 / 1200 / 1800` SH/AR/HU (`regen: 40`, `delay: 4.5s`, `armorRating: 32`), speed `215`, turn `1.45`, latG `520`, 1× `Escort Autocannon` (AP railgun, `dmg: 38`, `cd: 0.42`, `range: 1450`, `pen: 52`) + 2× `Escort Flak PD` (`dmg: 4`, `cd: 0.26`, `range: 1150`, `missileDamage: 32`).
     - **Alien Strike Corvette (`size: 30`):** `1100 / 1050 / 1650` SH/AR/HU (`regen: 55`, `delay: 4.0s`, `armorRating: 31`), speed `245`, turn `1.75`, latG `600`, 1× `Strike Pulse Cannon` (plasma, `dmg: 46`, `cd: 0.5`, `range: 1550`, `pen: 52`) + 2× `Wing Pulse PD` (`dmg: 4`, `cd: 0.28`, `range: 1200`, `missileDamage: 28`).
   - **Shipped presets (`reworkPresets.ts`):** `corvette_vs_corvette`, `corvettes_vs_80_mosquitoes`, `corvettes_vs_16_bombers`, `giant_escort_vs_mixed_strike`.
   - **Visual pipeline:** Concept sheet (`docs/assets/concepts/corvettes_sheet.jpg`) → `corvetteHull.ts` → `render_ship_preview.mjs` → `reworkHullMounts.test.ts`.
   - **Open balance follow-ups:** `corvettes_vs_80_mosquitoes` slow mop-up (~227s); `giant_escort_vs_mixed_strike` forms a strong 5/0 escort wall vs `130M+28B`.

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

## 3-Tier Missile / Torpedo System (`weaponType: "missile"`)

No new `weaponType` is introduced; all three tiers are parameterized on `WeaponDefinition` with deterministic fallbacks to legacy `isHeavyTorpedo(p)` behavior when optional fields are omitted.

| Tier | Typical Carrier | Speed / Accel Profile | Turn Rate | `hitRadius` / PD Profile |
|---|---|---|---|---|
| **Light Missile** | Corvette, Frigate, Interceptor | Fast launch, short boost to high `missileMaxSpeed` | High (`missileTurnRate` > `2.5 rad/s`) | Small casing; agile, lower HP, susceptible to dispersion & rotary PD |
| **Medium Bomber Torpedo** | `torpedo_bomber` | Moderate launch, sustained `missileAccel` ramp | Medium (`~1.2–2.0 rad/s`) | Medium casing; balanced durability vs. flak & rotary intercept |
| **Heavy Siege Torpedo** | Capital / Siege Frigate | Slow launch, long heavy `missileAccel` burn | Low (`~0.8 rad/s` or explicit override) | Large casing; high HP, no flak dispersion cap, honest larger intercept radius |

### New Optional `WeaponDefinition` Fields (`src/types/combat.ts`)

| Field | Type | Behavior |
|---|---|---|
| `missileAccel` | `number?` | Linear acceleration (`u/s²`) applied each step while flying when `> 0`. |
| `missileMaxSpeed` | `number?` | Speed cap (`u/s`) for `missileAccel` (defaults to current speed if omitted). |
| `missileTurnRate` | `number?` | Turn rate override (`rad/s`) replacing hardcoded `0.8` (heavy) / `2.5` (light). |
| `hitRadius` | `number?` | Physical projectile radius added to PD/rotary/flak intercept radius checks (defaults to `0`). |
