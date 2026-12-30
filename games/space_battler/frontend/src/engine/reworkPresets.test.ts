import { describe, expect, it } from "vitest";
import { activeArenaRadius, ARENA_RADIUS } from "./arenaBoundary";
import {
  assembleReworkPreset,
  getPendingReinforcementWaves,
  getReworkPreset,
  REWORK_PRESETS,
} from "./reworkPresets";
import { shieldEnvelopeRadius } from "./shieldGeometry";

describe("reworkPresets warp preview zones", () => {
  it("clamps every pending warp preview zone inside activeArenaRadius for twin_carrier_taskforce_vs_mosquito_tempest", () => {
    const preset = getReworkPreset("twin_carrier_taskforce_vs_mosquito_tempest");
    const reinforcements = preset.reinforcements;
    expect(reinforcements).toBeDefined();
    if (!reinforcements) return;

    for (let wave = 1; wave <= reinforcements.waves; wave++) {
      const waveTimeS = wave * reinforcements.intervalS;
      const arenaRadius = activeArenaRadius(waveTimeS);
      const pending = getPendingReinforcementWaves(preset, 42, waveTimeS - 1);
      expect(pending.length).toBeGreaterThan(0);
      for (const zone of pending) {
        expect(Math.hypot(zone.x, zone.y) + zone.radius).toBeLessThanOrEqual(arenaRadius + 1);
      }
    }
  });

  it("clamps all reinforcement presets' preview zones inside activeArenaRadius", () => {
    for (const id of REWORK_PRESETS) {
      const preset = getReworkPreset(id);
      const reinforcements = preset.reinforcements;
      if (!reinforcements?.previewZone) continue;
      for (let wave = 1; wave <= reinforcements.waves; wave++) {
        const waveTimeS = wave * reinforcements.intervalS;
        const arenaRadius = activeArenaRadius(waveTimeS);
        const teams = reinforcements.teams ?? ([0, 1] as const);
        for (const team of teams) {
          const zone = reinforcements.previewZone(wave, team, 42, arenaRadius);
          expect(Math.hypot(zone.x, zone.y) + zone.radius).toBeLessThanOrEqual(arenaRadius + 1);
        }
      }
    }
  });
});

describe("twin_carrier_taskforce_vs_mosquito_tempest carrier spacing", () => {
  it("separates twin carriers vertically with generous clearance and stays inside arena radius", () => {
    const ships = assembleReworkPreset("twin_carrier_taskforce_vs_mosquito_tempest", 42);
    for (const team of [0, 1] as const) {
      const carriers = ships.filter(
        (s) => s.team === team && (s.id === `carrier_${team}_0` || s.id === `carrier_${team}_1`),
      );
      expect(carriers).toHaveLength(2);
      const [c0, c1] = carriers;
      const sep = Math.hypot(c1.pos[0] - c0.pos[0], c1.pos[1] - c0.pos[1]);
      expect(sep).toBeGreaterThan(1000);
      for (const c of carriers) {
        expect(Math.hypot(c.pos[0], c.pos[1]) + shieldEnvelopeRadius(c)).toBeLessThanOrEqual(
          ARENA_RADIUS,
        );
      }
    }
  });
});
