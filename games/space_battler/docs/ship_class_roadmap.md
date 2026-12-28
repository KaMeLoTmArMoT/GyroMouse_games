# Ship Class Progression Roadmap

Closes the **~30× scale gap** between current strike craft (`mosquito` `5u`, `torpedo_bomber` `11u`, visual `~11–14u`) and capital Giants (`400u`).

## Current Anchor Tiers (`reworkProfiles.ts`)

| Hull | Size | SH / AR / HU | Speed | Turn / LatG | Primary Weapon Range |
|---|---:|---|---:|---|---|
| `mosquito` (piloted / drone) | `5` | `70 / 40 / 90` | `420` | `5.2` / `1100` (`∞`) | `750` (`Light Pulse Blaster`) |
| `torpedo_bomber` | `11` | `160 / 100 / 200` | `315` | `3.1` / `800` | `2600` (`Heavy Siege Torpedo`) |
| `corvette` (Human Escort Gunship) | `32` | `900 / 1200 / 1800` | `228` | `1.7` / `620` | `1450` (`Escort Autocannon`), `1050` (`Escort Flak PD` ×2) |
| `corvette` (Alien Strike Corvette) | `30` | `1100 / 1050 / 1650` | `258` | `2.0` / `700` | `1550` (`Strike Pulse Cannon`), `1050` (`Wing Pulse PD` ×2) |
| `frigate` (Human Siege Frigate) | `78` | `2800 / 4200 / 5800` | `128` | `0.85` / `240` | `1950` (`Frigate Twin Railgun`), `2900` (`Siege Torpedo` ×2), `1250` (`Frigate Flak PD` ×2) |
| `frigate` (Alien Void Destroyer) | `74` | `3400 / 3700 / 5450` | `142` | `0.98` / `275` | `2200` (`Frigate Spinal Lance`), `3000` (`Void Torpedo` ×2), `1250` (`Frigate Pulse PD` ×2) |
| `cruiser` (Human Line Cruiser) | `160` | `8800 / 14500 / 18000` | `82` | `0.55` / `140` | `2700` (`Cruiser Heavy Twin Railgun` ×2), `2900` (`Siege Torpedo` ×2), `1380` (`Cruiser Flak PD` ×4) |
| `cruiser` (Alien Siege Cruiser) | `152` | `12500 / 15500 / 19500` | `90` | `0.62` / `160` | `2800` (`Cruiser Spinal Lance`), `2600` (`Cruiser Heavy Plasma Battery` ×2), `3000` (`Void Torpedo` ×2), `1380` (`Cruiser Pulse PD` ×2) |
| `human_obereg_giant` | `400` | `24000 / 48000 / 80000` | `48` | `0.16` | `2450` (`Broadside Heavy Railgun`), `1550` / `1100` flak PD |
| `alien_monolith_giant` | `400` | `26000 / 48000 / 72000` | `24` | `0.09` | `3900` (`Spinal Lance Laser`), `2400` plasma, `1520` / `750` PD |

## Recommended Bottom-Up Order

1. **Corvette / Gunship (`30–32u`) — IMPLEMENTED**
   - **Role:** Fast anti-swarm screen & flanker bridging strike craft and capitals.
   - **Shipped stats (`reworkProfiles.ts`, cost `750`):**
     - **Human Escort Gunship (`size: 32`):** `900 / 1200 / 1800` SH/AR/HU (`regen: 40`, `delay: 4.5s`, `armorRating: 32`), speed `228`, turn `1.7`, latG `620`, 1× `Escort Autocannon` (AP railgun, `dmg: 38`, `cd: 0.42`, `range: 1450`, `pen: 52`) + 2× `Escort Flak PD` (`dmg: 4`, `cd: 0.28`, `range: 1050`, `missileDamage: 20`).
     - **Alien Strike Corvette (`size: 30`):** `1100 / 1050 / 1650` SH/AR/HU (`regen: 55`, `delay: 4.0s`, `armorRating: 31`), speed `258`, turn `2.0`, latG `700`, 1× `Strike Pulse Cannon` (plasma, `dmg: 50`, `cd: 0.48`, `range: 1550`, `pen: 52`) + 2× `Wing Pulse PD` (`dmg: 4`, `cd: 0.28`, `range: 1050`, `missileDamage: 18`).
   - **Shipped presets (`reworkPresets.ts`):** `corvette_vs_corvette`, `corvettes_vs_80_mosquitoes`, `corvettes_vs_16_bombers`, `giant_escort_vs_mixed_strike`.
   - **Visual pipeline:** Concept sheet (`docs/assets/concepts/corvettes_sheet.jpg`) → `corvetteHull.ts` → `render_ship_preview.mjs` → `reworkHullMounts.test.ts`.
   - **Open balance follow-ups:** `corvettes_vs_80_mosquitoes` slow mop-up (~227s); `giant_escort_vs_mixed_strike` forms a strong 5/0 escort wall vs `130M+28B`.

2. **Frigate / Destroyer (`74–78u`) — IMPLEMENTED**
   - **Role:** Line-combat workhorse (long-range rail/lance + siege torpedoes + medium PD screen) enabling true `fleet_vs_fleet`.
   - **Shipped stats (`reworkProfiles.ts`, cost `2400`):**
     - **Human Siege Frigate (`size: 78`):** `2800 / 4200 / 5800` SH/AR/HU (`regen: 85`, `delay: 5.0s`, `armorRating: 68`), speed `128`, turn `0.85`, latG `240`, 1× `Frigate Twin Railgun` (`dmg: 175`, `cd: 1.95`, `range: 1950`, `pen: 140`) + 2× `Siege Torpedo` (`dmg: 1600`, `cd: 7.5`, `range: 2900`, `hp: 340`) + 2× `Frigate Flak PD` (`dmg: 5`, `cd: 0.26`, `range: 1250`, `missileDamage: 28`).
     - **Alien Void Destroyer (`size: 74`):** `3400 / 3700 / 5450` SH/AR/HU (`regen: 105`, `delay: 4.5s`, `armorRating: 64`), speed `142`, turn `0.98`, latG `275`, 1× `Frigate Spinal Lance` (`dmg: 222`, `cd: 2.25`, `range: 2200`, `pen: 145`) + 2× `Void Torpedo` (`dmg: 1450`, `cd: 7.0`, `range: 3000`, `hp: 310`) + 2× `Frigate Pulse PD` (`dmg: 5`, `cd: 0.26`, `range: 1250`, `missileDamage: 24`).
   - **RPS:** Checks corvettes and pressures capitals with siege torpedoes; punished by cruisers and flanking swarms if unescorted.
   - **Pacing:** Mid-range attrition with distinct salvo/volley rhythms and counter-battery exchanges ("качелі").
   - **Visual pipeline:** Concept-first hull sheet → `render_ship_preview.mjs` → `hullMountValidator.ts`.

3. **Cruiser (`152–160u`) — IMPLEMENTED**
   - **Role:** Pocket capital bridging frigates and Giants with heavy long-range batteries, siege torpedoes, and 4/2 PD coverage.
   - **Shipped stats (`reworkProfiles.ts`, cost `6000`):**
     - **Human Line Cruiser (`size: 160`):** `8800 / 14500 / 18000` SH/AR/HU (`regen: 170`, `delay: 5.5s`, `armorRating: 105`), speed `82`, turn `0.55`, latG `140`, 2× `Cruiser Heavy Twin Railgun` (`dmg: 310`, `cd: 1.95`, `range: 2700`, `pen: 180`) + 2× `Siege Torpedo` (`dmg: 1600`, `cd: 7.5`, `range: 2900`, `hp: 340`) + 4× `Cruiser Flak PD` (`dmg: 6`, `cd: 0.27`, `range: 1380`, `missileDamage: 30`, incl. 2 forward blister mounts).
     - **Alien Siege Cruiser (`size: 152`):** `12500 / 15500 / 19500` SH/AR/HU (`regen: 210`, `delay: 5.0s`, `armorRating: 100`), speed `90`, turn `0.62`, latG `160`, 1× `Cruiser Spinal Lance` (`dmg: 620`, `cd: 1.85`, `range: 2800`, `pen: 180`) + 2× `Cruiser Heavy Plasma Battery` (`dmg: 185`, `cd: 1.9`, `range: 2600`, `pen: 130`) + 2× `Void Torpedo` (`dmg: 1450`, `cd: 7.0`, `range: 3000`, `hp: 310`) + 2× `Cruiser Pulse PD` (`dmg: 5`, `cd: 0.27`, `range: 1380`, `missileDamage: 30`).
   - **Shipped presets (`reworkPresets.ts`):** `cruiser_vs_cruiser`, `cruisers_vs_frigates`, `fleet_line_battle`.
   - **Visual pipeline:** Concept sheet (`docs/assets/concepts/cruisers_sheet.jpg`) → `cruiserHull.ts` → `render_ship_preview.mjs` → `reworkHullMounts.test.ts`.

4. **Support / Tender / Carrier (`~120–200u`)**
   - **Role:** Fleet multiplier built once line classes exist (Shield Haven aura, repair, `mosquito` / `torpedo_bomber` launch).
   - **RPS:** Sustains line ships and projects strike power; fragile if caught by flankers or cruisers.
   - **Pacing:** High-value objective that creates push/counter-push tempo ("качелі") around protection vs. sniping.
   - **Visual pipeline:** Concept-first hull sheet → `render_ship_preview.mjs` → `hullMountValidator.ts`.

## PD Scaling Table (`reworkProfiles.ts`)

| Class | Human PD Weapon | Range | `missileDamage / cd` | Anti-Missile DPS / Turret | Alien PD Weapon | Range | `missileDamage / cd` | Anti-Missile DPS / Turret |
|---|---|---:|---:|---:|---|---:|---:|---:|
| **Corvette** (light CIWS, ×2) | `Escort Flak PD` | `1050` | `20 / 0.28` | `71.4` (`142.9`/ship) | `Wing Pulse PD` | `1050` | `18 / 0.28` | `64.3` (`128.6`/ship) |
| **Frigate** (medium screen, ×2) | `Frigate Flak PD` | `1250` | `28 / 0.26` | `107.7` (`215.4`/ship) | `Frigate Pulse PD` | `1250` | `24 / 0.26` | `92.3` (`184.6`/ship) |
| **Cruiser** (heavy screen, ×4 / ×2) | `Cruiser Flak PD` | `1380` | `30 / 0.27` | `111.1` (`444.4`/ship) | `Cruiser Pulse PD` | `1380` | `30 / 0.27` | `111.1` (`222.2`/ship) |
| **Giant** (long-range screen, ×6) | `Long-Range Suppression Flak` | `1550` | `26 / 0.23` | `113.0` (`678.3`/ship) | `Pulse Intercept Array` | `1520` | `16 / 0.30` | `53.3` (`320.0`/ship) |
| **Giant** (perimeter PD, ×32 / ×24) | `Heavy Flak PD` | `1100` | `45 / 1.10` | `40.9` | `Precision Laser PD` | `750` | `1 / 0.70` | `1.4` |

## RPS Counter Ladder

- `Mosquito > Bomber` (fast interceptors catch unescorted torpedo bombers)
- `Corvette > Mosquito` (light CIWS and autocannons shred swarms)
- `Frigate > Corvette & pressures Capitals` (line guns punish escorts; armored siege torpedoes threaten Giants)
- `Bomber > Capitals if unscreened` (heavy salvo damage overwhelms lone capital PD)
- `Cruiser > Frigate/Corvette` (verified: `2H Cruisers` beat `5A Frigates` `5/5`, `87.7s`, `43.5%` HU left)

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
