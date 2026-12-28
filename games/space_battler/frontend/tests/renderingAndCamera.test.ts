import { afterEach, describe, expect, it, vi } from "vitest";
import { traceHeavyHull } from "../src/canvas/capitalHullDepth";
import { engineNozzles, hasFighterHazard, VisualEffectsManager } from "../src/canvas/effects";
import { drawPreviewDeckDetail, previewDeckDetails } from "../src/canvas/previewDeckDetails";
import * as previewDepth from "../src/canvas/previewDepth";
import { previewDepthFactor } from "../src/canvas/previewDepth";
import { projectileCompositeSprite } from "../src/canvas/glowSprites";
import { projectileSeed, renderProjectile } from "../src/canvas/projectileRenderer";
import { projectileAtPoint } from "../src/canvas/projectileSelection";
import { renderShip, renderShipPreview } from "../src/canvas/shipRenderer";
import { ShipSpriteCache } from "../src/canvas/shipSpriteCache";
import {
  clampCameraPitch,
  pitchVerticalScale,
  screenToWorldPoint,
} from "../src/canvas/TacticalCanvas";
import { renderTacticalFrame } from "../src/canvas/tacticalFrameRenderer";
import {
  computeCameraWorldBounds,
  MINIMAP_SIZE,
  minimapShipColor,
  minimapShipRadius,
  minimapToWorldPoint,
  panCameraToWorldPoint,
  renderTacticalMinimap,
  worldToMinimapPoint,
} from "../src/canvas/tacticalMinimap";
import * as turretRenderer from "../src/canvas/turretRenderer";
import { discVisible, segmentVisible, worldViewport } from "../src/canvas/viewport";
import { inspectorFeatures } from "../src/components/inspectorFeatures";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { rotatePoint } from "../src/engine/math2d";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { SENSOR_PROFILES } from "../src/engine/teamIntel";
import type { ProjectileState, ShipState } from "../src/types/combat";

function context() {
  const calls = new Map<string, ReturnType<typeof vi.fn>>();
  const ctx = new Proxy(
    { globalAlpha: 1 },
    {
      get(target, property) {
        if (property in target) return target[property as keyof typeof target];
        const name = String(property);
        if (!calls.has(name))
          calls.set(
            name,
            vi.fn(() => {
              if (name === "getTransform") return { a: 2.5, b: 0, c: 0, d: 2.5 };
              if (name.includes("Gradient")) return { addColorStop: vi.fn() };
            }),
          );
        return calls.get(name);
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cached battlefield hulls", () => {
  it("projects low deck details vertically for every hull and faction", () => {
    for (const team of [0, 1] as const) {
      for (const hullClass of [
        "strike_craft",
        "corvette",
        "missile_frigate",
        "tender",
        "cruiser",
        "battleship",
        "dreadnought",
        "carrier",
      ] as const) {
        const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0);
        const details = previewDeckDetails(ship);
        expect(details.length).toBeGreaterThan(0);
        ship.heading = Math.PI / 3;
        for (const detail of details) {
          expect(detail.height).toBeGreaterThan(0);
          expect(detail.height).toBeLessThanOrEqual(0.08);
          const { ctx, calls } = context();
          const depth = previewDepthFactor(Math.PI / 6);
          drawPreviewDeckDetail(ctx, ship, detail, depth);
          const [ux, uy] = rotatePoint([0, -detail.height * ship.size * depth], -ship.heading);
          const [x, y] = detail.points[0];
          expect(calls.get("moveTo")).toHaveBeenCalledWith(x * ship.size + ux, y * ship.size + uy);
          expect(rotatePoint([ux, uy], ship.heading)[1]).toBeCloseTo(
            -detail.height * ship.size * depth,
          );
        }
      }
    }
  });

  it("keeps the corvette bridge clear of its turrets and occludes by camera depth", () => {
    const [ship] = buildFleetFromSlots(
      [{ id: "corvette-bridge", hullClass: "corvette", groupId: 1 }],
      0,
      0,
      0,
    );
    const bridge = previewDepth.previewBridge(ship);
    for (const turret of ship.turrets) {
      expect(turret.offset[0] + turret.baseRadius).toBeLessThan(bridge.x - ship.size * 0.18);
    }
    const order: string[] = [];
    vi.spyOn(previewDepth, "drawPreviewSuperstructure").mockImplementation(() =>
      order.push("bridge"),
    );
    vi.spyOn(turretRenderer, "renderTurret").mockImplementation((_ctx, _ship, turret) => {
      order.push(String(ship.turrets.indexOf(turret)));
    });
    for (const [heading, expected] of [
      [0, ["0", "bridge", "1"]],
      [Math.PI, ["1", "bridge", "0"]],
    ] as const) {
      ship.heading = heading;
      order.length = 0;
      renderShipPreview(context().ctx, ship, 0, Math.PI / 36);
      expect(order).toEqual(expected);
    }
  });

  it("reuses every hull/team sprite while drawing turrets and HUD at frame time", () => {
    const create = vi.fn();
    const hullSprites = new Set<unknown>();
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          create();
          return context().ctx;
        }
      },
    );
    const hulls: ShipState["hullClass"][] = [
      "strike_craft",
      "corvette",
      "cruiser",
      "battleship",
      "dreadnought",
      "missile_frigate",
      "tender",
      "carrier",
    ];
    for (const team of [0, 1] as const) {
      const ships = buildFleetFromSlots(
        hulls.map((hullClass) => ({ id: hullClass, hullClass, groupId: 1 })),
        team,
        0,
        0,
      );
      for (const ship of ships) {
        const { ctx, calls } = context();
        renderShip(ctx, ship, false, [], 0);
        const first = calls.get("drawImage")?.mock.calls[0]?.[0];
        hullSprites.add(first);
        ship.heading += 0.7;
        ship.velocity = [ship.maxSpeed, 0];
        ship.turrets[0].currentLocalAngle += 0.3;
        renderShip(ctx, ship, false, [], 2);
        expect(calls.get("drawImage")).toHaveBeenCalledTimes(2);
        expect(calls.get("drawImage")?.mock.calls[1]?.[0]).toBe(first);
        expect(calls.get("rotate")).toHaveBeenCalledWith(ship.heading);
        expect(calls.get("rotate")).toHaveBeenCalledWith(
          ship.heading + ship.turrets[0].currentLocalAngle,
        );
        expect(calls.get("fillRect")).toHaveBeenCalled();
        // Static mounts and fixed-width strokes must not be reused after layout/size changes.
        ship.turrets[0].offset[0] += 1;
        ship.size += 0.5;
        renderShip(ctx, ship);
        const resized = calls.get("drawImage")?.mock.calls[2]?.[0];
        expect(resized).not.toBe(first);
        hullSprites.add(resized);
      }
    }
    expect(hullSprites.size).toBe(32);
    expect(create.mock.calls.length).toBeGreaterThanOrEqual(32);
  });

  it("draws light turret and bridge details at both top-down and tilted elevations", () => {
    const offscreens: ReturnType<typeof context>[] = [];
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          const value = context();
          offscreens.push(value);
          return value.ctx;
        }
      },
    );
    const [ship] = buildFleetFromSlots(
      [{ id: "light-depth", hullClass: "strike_craft", groupId: 1 }],
      0,
      0,
      0,
    );
    ship.turrets[0].baseRadius = 2.73;
    const turret = vi.spyOn(turretRenderer, "renderTurret");
    const bridge = vi.spyOn(previewDepth, "drawPreviewSuperstructure");
    const { ctx, calls } = context();
    renderShip(ctx, ship);
    expect(offscreens).toHaveLength(1);
    const deckSprite = calls.get("drawImage")?.mock.calls[0]?.[0];
    expect(turret).toHaveBeenCalledTimes(ship.turrets.length);
    expect(turret.mock.calls.find((call) => call[2] === ship.turrets[0])?.[4]).toBeCloseTo(0);
    expect(bridge.mock.calls[0][2]).toBe(1e-9);
    ship.turrets[0].currentLocalAngle = 0.8;
    ship.heading = Math.PI / 2;
    const elevation = Math.PI / 6;
    const depth = previewDepthFactor(elevation);
    renderShip(ctx, ship, false, [], 0, elevation);
    expect(offscreens).toHaveLength(1);
    expect(calls.get("drawImage")?.mock.calls[1]?.[0]).toBe(deckSprite);
    expect(turret).toHaveBeenCalledTimes(ship.turrets.length * 2);
    expect(turret.mock.calls.slice(ship.turrets.length).every((call) => call[4] === depth)).toBe(
      true,
    );
    expect(bridge.mock.calls[1][2]).toBe(depth);
    expect(calls.get("translate")).toHaveBeenCalledWith(
      0,
      -ship.turrets[0].baseRadius * 0.25 * depth,
    );
    expect(calls.get("rotate")).toHaveBeenCalledWith(ship.heading + 0.8);
  });

  it("projects the preview keel vertically at every heading and elevation", () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    for (const team of [0, 1] as const) {
      for (const hullClass of ["strike_craft", "corvette", "missile_frigate", "tender"] as const) {
        const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0);
        for (const heading of [0, Math.PI / 4, Math.PI / 2]) {
          ship.heading = heading;
          for (const elevation of [Math.PI / 36, Math.PI / 6, Math.PI / 2]) {
            const { ctx, calls } = context();
            renderShipPreview(ctx, ship, 0, elevation);
            const length = ship.size * 0.24 * previewDepthFactor(elevation);
            const x = Math.sin(heading) * length;
            const y = Math.cos(heading) * length;
            if (elevation === Math.PI / 2) {
              expect(Math.abs(length)).toBeLessThan(1e-10);
              continue;
            }
            expect(
              calls.get("translate")?.mock.calls.some(([tx, ty]) => {
                return Math.abs(tx - x) < 1e-10 && Math.abs(ty - y) < 1e-10;
              }),
            ).toBe(true);
            expect(
              (x * Math.sin(heading) + y * Math.cos(heading)) * Math.sin(elevation),
            ).toBeCloseTo(ship.size * 0.24 * Math.cos(elevation));
          }
        }
      }
    }
  });

  it("preserves natural depth and turret collar height at shallow elevations", () => {
    expect(previewDepthFactor(Math.PI / 36)).toBeCloseTo(1 / Math.tan(Math.PI / 36));
    expect(previewDepthFactor(Math.PI / 36)).toBeGreaterThan(2);
    expect(previewDepthFactor(Math.PI / 6)).toBeCloseTo(Math.sqrt(3));
    expect(previewDepthFactor(Math.PI / 2)).toBeCloseTo(0);
    vi.stubGlobal("OffscreenCanvas", undefined);
    const [ship] = buildFleetFromSlots(
      [{ id: "profile", hullClass: "battleship", groupId: 1 }],
      0,
      0,
      0,
    );
    ship.heading = 0.6;
    const turret = ship.turrets[0];
    turret.currentLocalAngle = -0.3;
    for (const r of [2.2, 8, 16]) {
      turret.baseRadius = r;
      for (const depth of [0, 1, 2, 1 / Math.tan(Math.PI / 36)]) {
        const { ctx, calls } = context();
        turretRenderer.renderTurret(ctx, ship, turret, "#38bdf8", depth);
        expect(calls.get("translate")).toHaveBeenCalledWith(0, -r * 0.35 * depth);
      }
    }
  });

  it("aligns inspector targets with the restored turret and bridge heights", () => {
    for (const team of [0, 1] as const) {
      for (const hullClass of [
        "corvette",
        "missile_frigate",
        "tender",
        "cruiser",
        "battleship",
        "dreadnought",
        "carrier",
      ] as const) {
        const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0);
        for (const heading of [0, Math.PI / 4, -Math.PI / 2]) {
          for (const elevation of [Math.PI / 36, Math.PI / 6, (85 * Math.PI) / 180]) {
            const zoom = 1.5;
            const scale = (160 / ship.size) * zoom;
            const features = inspectorFeatures(ship, heading, elevation, zoom);
            for (const [index, turret] of ship.turrets.entries()) {
              const [x, y] = rotatePoint(turret.offset, heading);
              expect(features[index].x).toBeCloseTo(360 + x * scale);
              expect(features[index].y).toBeCloseTo(
                240 +
                  (y * Math.sin(elevation) -
                    (previewDepth.previewTerraceHeight(ship, turret) + turret.baseRadius * 0.35) *
                      Math.cos(elevation)) *
                    scale,
              );
            }
            const bridge = features.find((feature) => feature.id === "bridge");
            if (!bridge) throw new Error("Bridge target missing");
            const bridgeGeometry = previewDepth.previewBridge(ship);
            const [x, y] = rotatePoint([bridgeGeometry.x, bridgeGeometry.y], heading);
            expect(bridge.x).toBeCloseTo(360 + x * scale);
            expect(bridge.y).toBeCloseTo(
              240 + (y * Math.sin(elevation) - bridgeGeometry.height * Math.cos(elevation)) * scale,
            );
          }
        }
      }
    }
  });

  it("paints turrets and the bridge back-to-front as the ship rotates", () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    const [ship] = buildFleetFromSlots(
      [{ id: "sorting", hullClass: "battleship", groupId: 1 }],
      0,
      0,
      0,
    );
    const order: string[] = [];
    vi.spyOn(previewDepth, "drawPreviewSuperstructure").mockImplementation(() => {
      order.push("bridge");
    });
    vi.spyOn(turretRenderer, "renderTurret").mockImplementation((_ctx, _ship, turret) => {
      order.push(String(ship.turrets.indexOf(turret)));
    });
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      for (const elevation of [Math.PI / 36, Math.PI / 6, Math.PI / 2]) {
        ship.heading = heading;
        order.length = 0;
        renderShipPreview(context().ctx, ship, 0, elevation);
        const expected = ship.turrets.map((turret, index) => ({
          name: String(index),
          depth:
            (turret.offset[0] * Math.sin(heading) + turret.offset[1] * Math.cos(heading)) *
              Math.cos(elevation) +
            (previewDepth.previewTerraceHeight(ship, turret) + turret.baseRadius * 0.35) *
              Math.sin(elevation),
        }));
        const bridge = previewDepth.previewBridge(ship);
        expected.push({
          name: "bridge",
          depth:
            (bridge.x * Math.sin(heading) + bridge.y * Math.cos(heading)) * Math.cos(elevation) +
            bridge.height * Math.sin(elevation),
        });
        expected.sort((a, b) => a.depth - b.depth);
        expect(order).toEqual(expected.map((element) => element.name));
      }
    }
  });

  it("flares the preview keel at the chine and exposes aft-facing thruster ports", () => {
    const [ship] = buildFleetFromSlots(
      [{ id: "chine", hullClass: "corvette", groupId: 1 }],
      0,
      0,
      0,
    );
    const front = context();
    ship.heading = Math.PI / 2;
    previewDepth.drawPreviewKeel(front.ctx, ship, 1);
    expect(front.calls.get("scale")?.mock.calls[0][0]).toBeCloseTo(0.84);
    expect(front.calls.get("scale")).toHaveBeenCalledWith(1.03, 1.03);
    const aft = context();
    ship.heading = -Math.PI / 2;
    previewDepth.drawPreviewKeel(aft.ctx, ship, 1);
    expect(aft.calls.get("fill")?.mock.calls.length).toBe(
      (front.calls.get("fill")?.mock.calls.length ?? 0) + 4,
    );
  });

  it("uses the tender's actual deck outline and shaded keel for both factions", () => {
    for (const team of [0, 1] as const) {
      const [ship] = buildFleetFromSlots(
        [{ id: "tender", hullClass: "tender", groupId: 1 }],
        team,
        0,
        0,
      );
      const { ctx, calls } = context();
      previewDepth.drawPreviewKeel(ctx, ship, 1);
      expect(calls.get("createLinearGradient")).toHaveBeenCalledTimes(25);
      if (team === 0)
        expect(calls.get("lineTo")).toHaveBeenCalledWith(-ship.size * 0.82, -ship.size * 0.34);
      else expect(calls.get("bezierCurveTo")).toHaveBeenCalled();
    }
  });

  it("sweeps each heavy deck outline through a deeper shaded chine", () => {
    for (const team of [0, 1] as const) {
      for (const hullClass of ["cruiser", "battleship", "dreadnought", "carrier"] as const) {
        const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0);
        const outline = context();
        traceHeavyHull(outline.ctx, ship);
        const keel = context();
        previewDepth.drawPreviewKeel(keel.ctx, ship, 1);
        expect(previewDepth.previewKeelHeight(ship)).toBeCloseTo(ship.size * 0.32);
        expect(keel.calls.get("createLinearGradient")).toHaveBeenCalledTimes(25);
        for (const method of ["moveTo", "lineTo", "quadraticCurveTo", "bezierCurveTo"]) {
          const deckCalls = outline.calls.get(method)?.mock.calls ?? [];
          const keelCalls = keel.calls.get(method)?.mock.calls ?? [];
          expect(keelCalls.slice(0, deckCalls.length)).toEqual(deckCalls);
        }
      }
    }
  });

  it("aligns aft thruster targets with the recessed stern ports", () => {
    for (const team of [0, 1] as const) {
      for (const hullClass of [
        "strike_craft",
        "corvette",
        "missile_frigate",
        "tender",
        "cruiser",
        "battleship",
        "dreadnought",
        "carrier",
      ] as const) {
        const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0);
        const yaw = -Math.PI / 2;
        const elevation = Math.PI / 6;
        const scale = 160 / ship.size;
        const [, y] = engineNozzles(ship)[0];
        const keelScale = 1.03 - (0.6 - 1 / 3) * 0.285;
        const [x, projectedY] = rotatePoint(
          [previewDepth.sternEdge(ship, y) * ship.size * keelScale, y * ship.size * keelScale],
          yaw,
        );
        const engine = inspectorFeatures(ship, yaw, elevation, 1).find(
          (feature) => feature.id === "engine-0",
        );
        expect(engine?.x).toBeCloseTo(360 + x * scale);
        expect(engine?.y).toBeCloseTo(
          240 +
            (projectedY * Math.sin(elevation) +
              previewDepth.previewKeelHeight(ship) * 0.6 * Math.cos(elevation)) *
              scale,
        );
      }
    }
  });

  it("sweeps low-profile light turrets vertically at any turret bearing", () => {
    for (const hullClass of ["corvette", "missile_frigate", "tender"] as const) {
      for (const team of [0, 1] as const) {
        const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0);
        ship.heading = 0.7;
        const turret = ship.turrets[0];
        turret.currentLocalAngle = -0.3;
        const depth = previewDepthFactor(Math.PI / 36);
        const { ctx, calls } = context();
        turretRenderer.renderTurret(ctx, ship, turret, "#38bdf8", depth);
        const collar = turret.baseRadius * 0.25 * depth;
        const cupola = turret.baseRadius * 0.1 * depth;
        expect(calls.get("translate")).toHaveBeenCalledWith(0, -collar);
        const [ux, uy] = rotatePoint([0, -cupola], -(ship.heading + turret.currentLocalAngle));
        expect(calls.get("translate")).toHaveBeenCalledWith(ux, uy);
        expect((collar + cupola) * Math.sin(Math.PI / 36)).toBeCloseTo(
          turret.baseRadius * 0.35 * Math.cos(Math.PI / 36),
        );
      }
    }
  });

  it("retains the hull clip for Terran capital details after preview lighting", () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    for (const hullClass of ["cruiser", "battleship"] as const) {
      const [ship] = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], 0, 0, 0);
      ship.heading = 0;
      const { ctx, calls } = context();
      renderShipPreview(ctx, ship, 0);

      const moves = calls.get("moveTo");
      const translations = calls.get("translate");
      expect(moves).toBeDefined();
      expect(translations).toBeDefined();
      if (!moves || !translations) throw new Error("Preview did not draw the hull or turret");
      const lightIndex = moves.mock.calls.findIndex(
        ([x, y]) => x === -ship.size * 0.8 && y === ship.size * 0.31,
      );
      const turretIndex = translations.mock.calls.findIndex(([x, y]) =>
        ship.turrets.some((turret) => x === turret.offset[0] && y === turret.offset[1]),
      );
      expect(lightIndex).toBeGreaterThanOrEqual(0);
      expect(turretIndex).toBeGreaterThanOrEqual(0);
      const lightOrder = moves.mock.invocationCallOrder[lightIndex];
      const turretOrder = translations.mock.invocationCallOrder[turretIndex];
      expect(
        calls
          .get("clip")
          ?.mock.invocationCallOrder.filter((order) => order > lightOrder && order < turretOrder),
      ).toEqual([]);
    }
  });

  it("retains procedural hulls when offscreen rendering is unavailable", () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    const [ship] = buildFleetFromSlots(
      [{ id: "fallback", hullClass: "cruiser", groupId: 1 }],
      0,
      0,
      0,
    );
    const { ctx, calls } = context();
    renderShip(ctx, ship);
    expect(calls.get("drawImage")).toBeUndefined();
    expect(calls.get("lineTo")).toHaveBeenCalledWith(ship.size * 0.6, -ship.size * 0.38);
  });
});

describe("ship sprite cache", () => {
  it("lazily caches separately by hull and team and regenerates after clearing", () => {
    const context = {};
    const create = vi.fn(() => context);
    class Canvas {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext = create;
    }
    vi.stubGlobal("OffscreenCanvas", Canvas);
    const draw = vi.fn();
    const cache = new ShipSpriteCache(128, draw);
    expect(draw).not.toHaveBeenCalled();
    const first = cache.get("cruiser", 0);
    expect(cache.get("cruiser", 0)).toBe(first);
    expect(cache.get("cruiser", 1)).not.toBe(first);
    expect(cache.get("carrier", 0)).not.toBe(first);
    expect(draw).toHaveBeenCalledTimes(3);
    expect(draw).toHaveBeenCalledWith(context, "cruiser", 0, 128);
    expect(first).toMatchObject({ width: 128, height: 128 });
    cache.clear();
    expect(cache.get("cruiser", 0)).not.toBe(first);
    expect(draw).toHaveBeenCalledTimes(4);
  });

  it("falls back without caching when offscreen rendering is unavailable", () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    const draw = vi.fn();
    const cache = new ShipSpriteCache(128, draw);
    expect(cache.get("cruiser", 0)).toBeNull();
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => null;
      },
    );
    expect(cache.get("cruiser", 0)).toBeNull();
    expect(draw).not.toHaveBeenCalled();
  });

  it("lazily generates and caches step-down mipmaps and uses high-quality smoothing when zoomed out", () => {
    const offscreenDrawImages: Array<{
      targetWidth: number;
      source: unknown;
      smoothingEnabled: unknown;
      smoothingQuality: unknown;
    }> = [];
    class Canvas {
      private ctx2d: Record<string, unknown>;
      constructor(
        public width: number,
        public height: number,
      ) {
        const calls = new Map<string, ReturnType<typeof vi.fn>>();
        this.ctx2d = new Proxy(
          {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: "low",
          } as Record<string, unknown>,
          {
            get(target, property) {
              if (typeof property === "symbol") return Reflect.get(target, property);
              if (property in target) return target[property as string];
              const name = String(property);
              if (!calls.has(name)) {
                calls.set(
                  name,
                  vi.fn((...args: unknown[]) => {
                    if (name === "drawImage") {
                      offscreenDrawImages.push({
                        targetWidth: width,
                        source: args[0],
                        smoothingEnabled: target.imageSmoothingEnabled,
                        smoothingQuality: target.imageSmoothingQuality,
                      });
                    }
                    if (name.includes("Gradient")) return { addColorStop: vi.fn() };
                    return undefined;
                  }),
                );
              }
              return calls.get(name);
            },
          },
        );
      }
      getContext = vi.fn(() => this.ctx2d);
    }
    vi.stubGlobal("OffscreenCanvas", Canvas);

    const draw = vi.fn();
    const cache = new ShipSpriteCache(128, draw);
    const base = cache.get("cruiser", 0);
    expect(base).toMatchObject({ width: 128, height: 128 });
    expect(offscreenDrawImages).toHaveLength(0);

    const mipHalf = cache.getMip("cruiser", 0, "half");
    expect(mipHalf).toMatchObject({ width: 64, height: 64 });
    expect(cache.getMip("cruiser", 0, "half")).toBe(mipHalf);
    expect(offscreenDrawImages).toHaveLength(1);
    expect(offscreenDrawImages[0]).toMatchObject({
      targetWidth: 64,
      source: base,
      smoothingEnabled: true,
      smoothingQuality: "high",
    });

    const mipQuarter = cache.getMip("cruiser", 0, "quarter");
    expect(mipQuarter).toMatchObject({ width: 32, height: 32 });
    expect(cache.getMip("cruiser", 0, "quarter")).toBe(mipQuarter);
    expect(offscreenDrawImages).toHaveLength(2);
    expect(offscreenDrawImages[1]).toMatchObject({
      targetWidth: 32,
      source: mipHalf,
      smoothingEnabled: true,
      smoothingQuality: "high",
    });

    cache.clear();
    expect(cache.getMip("cruiser", 0, "half")).not.toBe(mipHalf);
    expect(draw).toHaveBeenCalledTimes(2);

    const [ship] = buildFleetFromSlots(
      [{ id: "zoomed-out-cruiser", hullClass: "cruiser", groupId: 1 }],
      0,
      0,
      0,
    );
    const { ctx: halfCtx, calls: halfCalls } = context();
    expect(() => renderShip(halfCtx, ship, false, [], 0, Math.PI / 2, 0.2, 0.2)).not.toThrow();
    expect(halfCtx.imageSmoothingEnabled).toBe(true);
    expect(halfCtx.imageSmoothingQuality).toBe("high");
    const halfDrawCall = halfCalls.get("drawImage")?.mock.calls[0];
    const halfImage = halfDrawCall?.[0];
    expect(halfImage).toBeInstanceOf(Canvas);
    if (!(halfImage instanceof Canvas)) throw new Error("Expected Canvas drawImage target");
    expect(halfImage.width).toBe(Math.round(Math.ceil((ship.size * 1.6 + 4) * 2 * 3) * 0.5));

    const { ctx: quarterCtx, calls: quarterCalls } = context();
    expect(() => renderShip(quarterCtx, ship, false, [], 0, Math.PI / 2, 0.1, 0.2)).not.toThrow();
    expect(quarterCtx.imageSmoothingEnabled).toBe(true);
    expect(quarterCtx.imageSmoothingQuality).toBe("high");
    const quarterDrawCall = quarterCalls.get("drawImage")?.mock.calls[0];
    const quarterImage = quarterDrawCall?.[0];
    expect(quarterImage).toBeInstanceOf(Canvas);
    if (!(quarterImage instanceof Canvas)) throw new Error("Expected Canvas drawImage target");
    expect(quarterImage.width).toBe(
      Math.round(Math.round(Math.ceil((ship.size * 1.6 + 4) * 2 * 3) * 0.5) * 0.5),
    );

    const { ctx: iconCtx, calls: iconCalls } = context();
    expect(() => renderShip(iconCtx, ship, false, [], 0, Math.PI / 2, 0.1, 0.1)).not.toThrow();
    expect(iconCalls.get("drawImage")).toBeUndefined();
    expect(iconCalls.get("fill")).toHaveBeenCalled();
  });
});

describe("echelon visuals", () => {
  it("marks recovering or below 40% hull fighters, but not healthy, dead or capital ships", () => {
    const ships = buildFleetFromSlots(
      [
        { id: "fighter", hullClass: "strike_craft", groupId: 1 },
        { id: "capital", hullClass: "cruiser", groupId: 1 },
      ],
      0,
      -800,
      0,
    );
    const fighter = ships.find((ship) => ship.hullClass === "strike_craft");
    const capital = ships.find((ship) => ship.hullClass === "cruiser");
    if (!fighter || !capital) throw new Error("Expected fighter and capital fixtures");
    fighter.fighterPhase = "egress";
    fighter.hullCurrent = fighter.hullMax * 0.4;
    expect(hasFighterHazard(fighter)).toBe(false);
    fighter.hullCurrent -= 0.01;
    expect(hasFighterHazard(fighter)).toBe(true);
    fighter.hullCurrent = fighter.hullMax;
    fighter.fighterPhase = "recover";
    expect(hasFighterHazard(fighter)).toBe(true);
    fighter.isAlive = false;
    expect(hasFighterHazard(fighter)).toBe(false);
    capital.hullCurrent = 1;
    expect(hasFighterHazard(capital)).toBe(false);
  });

  it("reports group-relative waves, living phases and isolated membership snapshots", () => {
    const slots = Array.from({ length: 14 }, (_, i) => ({
      id: `${i}`,
      hullClass: "strike_craft" as const,
      groupId: i < 10 ? 1 : 2,
    }));
    const fighters = buildFleetFromSlots(slots, 0, -800, 0);
    const [target] = buildFleetFromSlots(
      [{ id: "target", hullClass: "battleship", groupId: 1 }],
      1,
      1000,
      Math.PI,
    );
    const sim = new ClientCombatSimulation();
    for (const ship of [...fighters, target]) sim.addShip(ship);
    sim.update(1 / 60);
    const wings = sim.getFighterWingVisuals();
    expect(wings.map((wing) => [wing.groupId, wing.wave, wing.members.length])).toEqual([
      [1, 1, 5],
      [1, 2, 5],
      [2, 1, 4],
    ]);
    expect(wings.slice(0, 2).map((wing) => wing.phase)).toEqual(["attack", "attack"]);
    expect(wings.every((wing) => wing.targetId === target.id)).toBe(true);
    (wings[0].members as string[]).length = 0;
    expect(sim.getFighterWingVisuals()[0].members).toHaveLength(5);
  });
});

describe("canvas viewport culling", () => {
  it("inverts camera translation and zoom and adds world-space padding", () => {
    expect(worldViewport(800, 600, { x: 100, y: -50, zoom: 2 })).toEqual({
      minX: -430,
      maxX: 330,
      minY: -305,
      maxY: 355,
    });
  });

  it("keeps intersecting discs and crossing beams, including their margins", () => {
    const view = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    expect(discVisible(view, [-10, 50], 10)).toBe(true);
    expect(discVisible(view, [-11, 50], 10)).toBe(false);
    expect(segmentVisible(view, [-100, 50], [200, 50], 0)).toBe(true);
    expect(segmentVisible(view, [-100, -11], [200, -11], 10)).toBe(false);
    expect(segmentVisible(view, [-100, -10], [200, -10], 10)).toBe(true);
  });
});

describe("tactical camera projection", () => {
  it("clamps pitch and projects the vertical axis", () => {
    expect(clampCameraPitch(-50)).toBe(25);
    expect(clampCameraPitch(120)).toBe(90);
    expect(clampCameraPitch(45)).toBe(45);
    expect(pitchVerticalScale(90)).toBe(1);
    expect(pitchVerticalScale(30)).toBeCloseTo(0.5);
  });

  it.each([90, 60, 30, 25])("inverts a panned and zoomed %s° projection", (pitchDeg) => {
    const camera = { x: 50, y: -80, zoom: 1.7, pitchDeg };
    const scale = pitchVerticalScale(pitchDeg);
    const world = [230, -140];
    const x = 400 + camera.x + world[0] * camera.zoom;
    const y = 300 + (camera.y + world[1] * camera.zoom) * scale;
    const result = screenToWorldPoint(x, y, 800, 600, camera);
    expect(result[0]).toBeCloseTo(world[0]);
    expect(result[1]).toBeCloseTo(world[1]);
  });

  it("includes the visible world at the tilted viewport edges", () => {
    const camera = { x: 80, y: -50, zoom: 0.8, pitchDeg: 30 };
    const viewport = worldViewport(800, 600 / pitchVerticalScale(camera.pitchDeg), camera);
    const top = screenToWorldPoint(0, 0, 800, 600, camera);
    const bottom = screenToWorldPoint(800, 600, 800, 600, camera);
    expect(viewport.minX).toBeLessThan(top[0]);
    expect(viewport.minY).toBeLessThan(top[1]);
    expect(viewport.maxX).toBeGreaterThan(bottom[0]);
    expect(viewport.maxY).toBeGreaterThan(bottom[1]);
  });

  it("uses projected pixel distances for missile selection", () => {
    const camera = { x: 20, y: -30, zoom: 2, pitchDeg: 30 };
    const scale = pitchVerticalScale(camera.pitchDeg);
    const missile = {
      id: "missile",
      pos: [100, 200],
      weaponType: "missile",
      hp: 1,
      lifetime: 1,
    } as ProjectileState;
    const x = 400 + camera.x + missile.pos[0] * camera.zoom;
    const y = 300 + (camera.y + missile.pos[1] * camera.zoom) * scale;
    const [worldX, worldY] = screenToWorldPoint(x, y + 24, 800, 600, camera);
    expect(
      projectileAtPoint([missile], worldX, worldY, camera.zoom, camera.zoom * scale, false),
    ).toBe("missile");
    const [outsideX, outsideY] = screenToWorldPoint(x, y + 26, 800, 600, camera);
    expect(
      projectileAtPoint([missile], outsideX, outsideY, camera.zoom, camera.zoom * scale, false),
    ).toBeNull();
  });
});

describe("tactical minimap", () => {
  it("maps world coordinates to minimap pixels and back across arena bounds", () => {
    const radius = 1900;
    const extent = radius * 1.1;
    expect(worldToMinimapPoint(-extent, -extent, MINIMAP_SIZE, radius)).toEqual([0, 0]);
    expect(worldToMinimapPoint(0, 0, MINIMAP_SIZE, radius)).toEqual([
      MINIMAP_SIZE / 2,
      MINIMAP_SIZE / 2,
    ]);
    expect(worldToMinimapPoint(extent, extent, MINIMAP_SIZE, radius)).toEqual([
      MINIMAP_SIZE,
      MINIMAP_SIZE,
    ]);

    const [wx, wy] = minimapToWorldPoint(44, 132, MINIMAP_SIZE, radius);
    const [mx, my] = worldToMinimapPoint(wx, wy, MINIMAP_SIZE, radius);
    expect(mx).toBeCloseTo(44);
    expect(my).toBeCloseTo(132);
  });

  it("computes visible world viewport bounds accounting for camera pitch", () => {
    const camera = { x: -100, y: 50, zoom: 1, pitchDeg: 30 };
    const bounds = computeCameraWorldBounds(camera, 800, 600);
    expect(bounds.minX).toBeCloseTo(-300);
    expect(bounds.maxX).toBeCloseTo(500);
    // At 30 deg pitch, verticalScale = 0.5 so vertical world span is doubled (600 -> 1200)
    expect(bounds.minY).toBeCloseTo(-650);
    expect(bounds.maxY).toBeCloseTo(550);
  });

  it("pans camera directly to a clicked world coordinate", () => {
    const camera = { x: 0, y: 0, zoom: 1.5, pitchDeg: 45 };
    panCameraToWorldPoint(camera, 420, -280);
    const center = screenToWorldPoint(400, 300, 800, 600, camera);
    expect(center[0]).toBeCloseTo(420);
    expect(center[1]).toBeCloseTo(-280);
  });

  it("scales ship dot radius and color by hull class and allegiance", () => {
    expect(minimapShipRadius("strike_craft")).toBe(0.8);
    expect(minimapShipRadius("corvette")).toBe(1.4);
    expect(minimapShipRadius("cruiser")).toBe(2.2);
    expect(minimapShipRadius("dreadnought")).toBe(2.2);
    expect(minimapShipColor({ team: 0, isDebris: false })).toBe("#38bdf8");
    expect(minimapShipColor({ team: 1, isDebris: false })).toBe("#f87171");
    expect(minimapShipColor({ team: 0, isDebris: true })).toBe("#64748b");
  });

  it("renders intel-filtered ships, ghost positions, and viewport rect", () => {
    const { ctx, calls } = context();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;

    const blue = {
      id: "b1",
      team: 0,
      hullClass: "cruiser",
      pos: [0, 0],
      isAlive: true,
      isDocked: false,
    } as ShipState;
    const redUnseen = {
      id: "r1",
      team: 1,
      hullClass: "corvette",
      pos: [500, 500],
      isAlive: true,
      isDocked: false,
      intelBlueStatus: 0,
    } as ShipState;
    const redGhost = {
      id: "r2",
      team: 1,
      hullClass: "strike_craft",
      pos: [900, 900],
      ghostPos: [-400, 200],
      isAlive: true,
      isDocked: false,
      intelBlueStatus: 1,
    } as ShipState;

    renderTacticalMinimap(
      fakeCanvas,
      { ships: [blue, redUnseen, redGhost], mapObstacles: [], timeElapsed: 0 },
      { x: 0, y: 0, zoom: 1, pitchDeg: 90 },
      800,
      600,
      "b1",
      "blue",
      true,
      1900,
    );

    const arcs = calls.get("arc")?.mock.calls ?? [];
    // 1 arena circle + 1 blue ship + 1 selection ring + 1 ghost ship = 4 arcs (unseen is skipped)
    expect(arcs).toHaveLength(4);
    const [ghostX, ghostY] = worldToMinimapPoint(-400, 200, MINIMAP_SIZE, 1900);
    expect(arcs[3][0]).toBeCloseTo(ghostX);
    expect(arcs[3][1]).toBeCloseTo(ghostY);
    expect(calls.get("strokeRect")).toHaveBeenCalledTimes(1);
  });
});

describe("selected ship vision zones", () => {
  const frameContext = () => {
    const { ctx, calls } = context();
    (ctx as unknown as { measureText: () => { width: number } }).measureText = () => ({
      width: 40,
    });
    return { ctx, calls };
  };

  it("renders radar circle and optics cone for a selected spotted ship", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    const { ctx, calls } = frameContext();
    const fakeCanvas = {
      clientWidth: 800,
      clientHeight: 600,
      width: 800,
      height: 600,
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;

    const sim = new ClientCombatSimulation();
    const [ship] = buildFleetFromSlots(
      [{ id: "b1", hullClass: "corvette", groupId: 1 }],
      0,
      100,
      Math.PI / 4,
    );
    ship.pos = [100, -50];
    ship.heading = Math.PI / 4;
    sim.addShip(ship);

    renderTacticalFrame(
      fakeCanvas,
      sim,
      new VisualEffectsManager(),
      { x: 0, y: 0, zoom: 1, pitchDeg: 90 },
      ship.id,
      null,
      "blue",
      true,
    );

    const profile = SENSOR_PROFILES.corvette;
    const halfAngle = Math.acos(profile.opticsCosHalfAngle);
    const arcs = calls.get("arc")?.mock.calls ?? [];
    const radarArc = arcs.find(
      (args) =>
        Math.abs(args[2] - profile.radarRadius) < 1e-6 &&
        Math.abs(args[3] - 0) < 1e-6 &&
        Math.abs(args[4] - Math.PI * 2) < 1e-6,
    );
    const opticsArc = arcs.find(
      (args) =>
        Math.abs(args[2] - profile.opticsRadius) < 1e-6 &&
        Math.abs(args[3] - (ship.heading - halfAngle)) < 1e-6 &&
        Math.abs(args[4] - (ship.heading + halfAngle)) < 1e-6,
    );
    expect(radarArc).toBeDefined();
    expect(radarArc?.[0]).toBeCloseTo(100);
    expect(radarArc?.[1]).toBeCloseTo(-50);
    expect(opticsArc).toBeDefined();
    expect(opticsArc?.[0]).toBeCloseTo(100);
    expect(opticsArc?.[1]).toBeCloseTo(-50);
  });

  it("skips vision zones when selected ship is unseen or debris", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    const sim = new ClientCombatSimulation();
    const [ship] = buildFleetFromSlots([{ id: "r1", hullClass: "cruiser", groupId: 1 }], 1, 0, 0);
    sim.addShip(ship);
    ship.intelBlueStatus = 0; // INTEL_UNSEEN
    const profile = SENSOR_PROFILES.cruiser;

    const { ctx: unseenCtx, calls: unseenCalls } = frameContext();
    const unseenCanvas = {
      clientWidth: 800,
      clientHeight: 600,
      width: 800,
      height: 600,
      getContext: () => unseenCtx,
    } as unknown as HTMLCanvasElement;
    renderTacticalFrame(
      unseenCanvas,
      sim,
      new VisualEffectsManager(),
      { x: 0, y: 0, zoom: 1, pitchDeg: 90 },
      ship.id,
      null,
      "blue",
      true,
    );
    const unseenArcs = unseenCalls.get("arc")?.mock.calls ?? [];
    expect(unseenArcs.some((args) => Math.abs(args[2] - profile.radarRadius) < 1e-6)).toBe(false);
    expect(unseenArcs.some((args) => Math.abs(args[2] - profile.opticsRadius) < 1e-6)).toBe(false);

    ship.intelBlueStatus = 2; // INTEL_SPOTTED
    ship.isDebris = true;
    const { ctx: debrisCtx, calls: debrisCalls } = frameContext();
    const debrisCanvas = {
      clientWidth: 800,
      clientHeight: 600,
      width: 800,
      height: 600,
      getContext: () => debrisCtx,
    } as unknown as HTMLCanvasElement;
    renderTacticalFrame(
      debrisCanvas,
      sim,
      new VisualEffectsManager(),
      { x: 0, y: 0, zoom: 1, pitchDeg: 90 },
      ship.id,
      null,
      "blue",
      true,
    );
    const debrisArcs = debrisCalls.get("arc")?.mock.calls ?? [];
    expect(debrisArcs.some((args) => Math.abs(args[2] - profile.radarRadius) < 1e-6)).toBe(false);
    expect(debrisArcs.some((args) => Math.abs(args[2] - profile.opticsRadius) < 1e-6)).toBe(false);
  });
});

describe("projectile renderer optimizations", () => {
  it("caches deterministic projectileSeed per ProjectileState instance", () => {
    const a = { id: "proj-42" } as ProjectileState;
    const b = { id: "proj-42" } as ProjectileState;
    const seedA = projectileSeed(a);
    expect(seedA).toBeGreaterThanOrEqual(0);
    expect(seedA).toBeLessThan(1);
    expect(projectileSeed(b)).toBe(seedA);
    // Subsequent lookup hits WeakMap cache even if id were mutated in a synthetic test.
    a.id = "mutated";
    expect(projectileSeed(a)).toBe(seedA);
  });

  it("uses setTransform without per-projectile save/restore when baseTransform is supplied", () => {
    const { ctx, calls } = context();
    ctx.globalAlpha = 0.75;
    const base = { a: 2, b: 0, c: 0, d: 1.5, e: 400, f: 300 } as DOMMatrix;
    const proj = {
      id: "rail-1",
      pos: [10, 20],
      velocity: [0, 100],
      ownerTeam: 0,
      weaponType: "railgun",
      damage: 260,
    } as ProjectileState;

    renderProjectile(ctx, proj, 1, 2, base, 0.5);

    expect(calls.get("save")).toBeUndefined();
    expect(calls.get("restore")).toBeUndefined();
    const setTransformCall = calls.get("setTransform")?.mock.calls[0];
    expect(setTransformCall).toBeDefined();
    expect(setTransformCall?.[0]).toBeCloseTo(0);
    expect(setTransformCall?.[1]).toBeCloseTo(0.75);
    expect(setTransformCall?.[2]).toBeCloseTo(-1);
    expect(setTransformCall?.[3]).toBeCloseTo(0);
    expect(setTransformCall?.[4]).toBeCloseTo(420);
    expect(setTransformCall?.[5]).toBeCloseTo(330);
    expect(ctx.globalAlpha).toBeCloseTo(0.75);
  });

  it("falls back cleanly to save/translate/rotate/restore on headless contexts without baseTransform", () => {
    const { ctx, calls } = context();
    const proj = {
      id: "plasma-1",
      pos: [15, -5],
      velocity: [100, 0],
      ownerTeam: 1,
      weaponType: "plasma",
      damage: 130,
    } as ProjectileState;

    renderProjectile(ctx, proj, 1, 2);

    expect(calls.get("save")).toHaveBeenCalledTimes(1);
    expect(calls.get("translate")).toHaveBeenCalledWith(15, -5);
    expect(calls.get("rotate")).toHaveBeenCalledWith(0);
    expect(calls.get("restore")).toHaveBeenCalledTimes(1);
  });

  it("collapses micro-salvo tracers to one drawImage per bolt when composite sprites are available", () => {
    const createdCanvases: unknown[] = [];
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => context().ctx,
        };
        createdCanvases.push(canvas);
        return canvas;
      },
    });
    const sprite = projectileCompositeSprite("rail_blue");
    expect(sprite).not.toBeNull();
    expect(projectileCompositeSprite("rail_blue")).toBe(sprite);

    const { ctx, calls } = context();
    const base = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } as DOMMatrix;
    const mainRail = {
      id: "rail-main",
      pos: [0, 0],
      velocity: [100, 0],
      ownerTeam: 0,
      weaponType: "railgun",
      damage: 260,
    } as ProjectileState;

    renderProjectile(ctx, mainRail, 1, 1, base);
    // Triple main-caliber micro-salvo uses 3 composite drawImage calls and zero vector fills.
    expect(calls.get("drawImage")).toHaveBeenCalledTimes(3);
    expect(calls.get("fill")).toBeUndefined();
  });
});
