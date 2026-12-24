import { describe, expect, it } from "vitest";
import { computeEffectiveTurnRate } from "../src/engine/shipNavigationSystem";

describe("computeEffectiveTurnRate", () => {
  it("clamps piloted mosquito turn rate by lateral G-limit at speed", () => {
    expect(computeEffectiveTurnRate(5.0, 400, 1000)).toBeCloseTo(2.5, 6);
  });

  it("caps turn rate at baseTurnRate at low speed", () => {
    expect(computeEffectiveTurnRate(5.0, 0.2, 1000)).toBeCloseTo(5.0, 6);
  });

  it("leaves unmanned bot turn rate unchanged when maxLateralG is Infinity", () => {
    expect(computeEffectiveTurnRate(5.0, 400, Number.POSITIVE_INFINITY)).toBeCloseTo(5.0, 6);
  });

  it("leaves turn rate unchanged when maxLateralG is omitted", () => {
    expect(computeEffectiveTurnRate(5.0, 400)).toBeCloseTo(5.0, 6);
  });

  it("applies subsystem multiplier to turn rate before G-limit clamp", () => {
    expect(computeEffectiveTurnRate(5.0, 400, Number.POSITIVE_INFINITY, 0.6)).toBeCloseTo(3.0, 6);
    expect(computeEffectiveTurnRate(5.0, 400, 1000, 0.4)).toBeCloseTo(2.0, 6);
    expect(computeEffectiveTurnRate(5.0, 400, 1000, 0.8)).toBeCloseTo(2.5, 6);
  });
});
