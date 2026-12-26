import { describe, expect, it } from "vitest";
import { DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import { assembleReworkPreset, type ReworkPresetId } from "../src/engine/reworkPresets";
import { shieldEnvelopeRadius } from "../src/engine/shieldGeometry";

const REPULSOR_ZONE = 20;
const CHECKED_PRESETS: readonly ReworkPresetId[] = [
  "fleet_line_battle",
  "giant_escort_vs_mixed_strike",
];

describe("spawn clearance", () => {
  for (const preset of CHECKED_PRESETS) {
    it(`${preset}: keeps every same-team pair clear of shield repulsor zone at t = 0`, () => {
      const ships = assembleReworkPreset(preset, 42);

      for (const ship of ships) {
        expect(Math.hypot(ship.pos[0], ship.pos[1]) + ship.size).toBeLessThan(DEFAULT_ARENA_RADIUS);
      }

      for (let i = 0; i < ships.length; i++) {
        const a = ships[i];
        for (let j = i + 1; j < ships.length; j++) {
          const b = ships[j];
          if (a.team !== b.team) continue;
          const dist = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]);
          const required = shieldEnvelopeRadius(a) + shieldEnvelopeRadius(b) + REPULSOR_ZONE;
          expect(
            dist,
            `${preset}: ${a.id} <-> ${b.id} dist=${dist.toFixed(1)} < required=${required.toFixed(1)}`,
          ).toBeGreaterThanOrEqual(required);
        }
      }
    });
  }
});
