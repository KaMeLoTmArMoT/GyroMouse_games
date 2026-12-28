// React 2.5D Tactical Canvas Component with click/hover ship selection, pan/zoom, and live range cones

import { useEffect, useMemo, useRef, useState } from "react";
import type { PerformanceSamples } from "../components/PerformanceHud";
import { spaceAudio } from "../engine/audioEngine";
import type { ClientCombatSimulation } from "../engine/simulation";
import type { SimulationWorkerClient } from "../engine/simulationWorkerClient";
import type { IntelView } from "../types/combat";
import { VisualEffectsManager } from "./effects";
import type { RangeLegendKey } from "./shipRenderer";
import { SimulationPresenter } from "./simulationPresenter";
import {
  clampCameraPitch,
  fitCameraToFleet,
  MAX_CAMERA_ZOOM,
  MIN_CAMERA_ZOOM,
  pickProjectileAtClientPoint,
  pickShipAtClientPoint,
  pitchVerticalScale,
  screenToWorldPoint,
  type TacticalCamera,
} from "./tacticalCamera";
import { bindSimulationEvents, renderTacticalFrame } from "./tacticalFrameRenderer";
import {
  MINIMAP_SIZE,
  minimapToWorldPoint,
  panCameraToWorldPoint,
  renderTacticalMinimap,
} from "./tacticalMinimap";
import { dispatchWorkerPresentationEvents } from "./workerPresentationEvents";

export { clampCameraPitch, pitchVerticalScale, screenToWorldPoint };

const RANGE_LEGEND_ITEMS: ReadonlyArray<{ key: RangeLegendKey; label: string; color: string }> = [
  { key: "pd", label: "PD", color: "#f59e0b" },
  { key: "rail", label: "Rail", color: "#38bdf8" },
  { key: "beam", label: "Beam", color: "#e879f9" },
  { key: "plasma", label: "Plasma", color: "#34d399" },
  { key: "torp", label: "Torp", color: "#fb7185" },
  { key: "shield", label: "Shield", color: "#67e8f9" },
];

interface TacticalCanvasProps {
  sim: ClientCombatSimulation;
  // Optional caller-owned transport. With a client, sim supplies only map/crew
  // setup; rendering, hit-testing and effects use an independent presentation.
  // Route tactical commands through client.command and dispose on battle reset.
  workerClient?: SimulationWorkerClient;
  workerPresenter?: SimulationPresenter;
  speed: number;
  ingressRevision: number;
  selectedShipId?: string | null;
  onSelectShip?: (shipId: string | null) => void;
  selectedProjectileId?: string | null;
  onSelectProjectile?: (projectileId: string | null) => void;
  performanceSamples?: PerformanceSamples;
  intelView?: IntelView;
  fogOfWarEnabled?: boolean;
}

export function TacticalCanvas({
  sim,
  workerClient,
  workerPresenter,
  speed,
  ingressRevision,
  selectedShipId,
  onSelectShip,
  selectedProjectileId,
  onSelectProjectile,
  performanceSamples,
  intelView = "god",
  fogOfWarEnabled = false,
}: TacticalCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapDraggingRef = useRef(false);
  const [hoveredLegendKey, setHoveredLegendKey] = useState<RangeLegendKey | null>(null);
  const hoveredLegendKeyRef = useRef<RangeLegendKey | null>(null);
  const intelViewRef = useRef(intelView);
  const fogOfWarRef = useRef(fogOfWarEnabled);
  const selectedShipIdRef = useRef(selectedShipId);
  useEffect(() => {
    intelViewRef.current = intelView;
    fogOfWarRef.current = fogOfWarEnabled;
    selectedShipIdRef.current = selectedShipId;
  }, [intelView, fogOfWarEnabled, selectedShipId]);
  const effectsRef = useRef<VisualEffectsManager>(new VisualEffectsManager());
  const pendingIngressRef = useRef(false);
  const pendingWarpIngressRef = useRef(false);
  const userMovedCameraRef = useRef(false);
  const presenter = useMemo(
    () => workerPresenter ?? new SimulationPresenter(sim, workerClient),
    [sim, workerClient, workerPresenter],
  );
  const presentation = presenter.state;

  useEffect(() => {
    performanceSamples?.resetSimulationClock();
  }, [performanceSamples]);

  useEffect(() => () => presenter.frame(performance.now(), 0, 0), [presenter]);

  const cameraRef = useRef<TacticalCamera>({ x: 0, y: 0, zoom: 0.85, pitchDeg: 90 });
  const [pitchDeg, setPitchDeg] = useState(90);
  const dragModeRef = useRef<"pan" | "tilt" | null>(null);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOriginRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hasDraggedRef = useRef(false);
  const followRef = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: A continued battle reuses the same simulation.
  useEffect(() => {
    effectsRef.current = new VisualEffectsManager();
    pendingIngressRef.current = sim.timeElapsed === 0;
    pendingWarpIngressRef.current = sim.timeElapsed === 0;
    if (sim.timeElapsed === 0) {
      userMovedCameraRef.current = false;
    }
  }, [sim, ingressRevision]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        e.key.toLowerCase() !== "f" ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
      ) {
        return;
      }
      const ship = presentation.ships.find((s) => s.id === selectedShipId && s.isAlive);
      if (ship) {
        cameraRef.current.x = -ship.pos[0] * cameraRef.current.zoom;
        cameraRef.current.y = -ship.pos[1] * cameraRef.current.zoom;
        followRef.current = true;
        userMovedCameraRef.current = true;
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [presentation, selectedShipId]);

  useEffect(() => {
    const directSimulation = sim;
    const unbindEvents = bindSimulationEvents(
      sim,
      effectsRef.current,
      intelView,
      fogOfWarEnabled,
    );

    let animId: number;
    let lastTime: number | null = null;
    let skipPerfFrames = 6;
    let focused = document.hasFocus();
    const handleBlur = () => {
      focused = false;
      lastTime = null;
      performanceSamples?.resetSimulationClock();
      presenter.frame(performance.now(), 0, 0);
    };
    const handleFocus = () => {
      focused = true;
      lastTime = null;
      skipPerfFrames = 6;
      performanceSamples?.resetSimulationClock();
    };
    const handleVisibilityChange = () => {
      lastTime = null;
      if (!document.hidden) {
        skipPerfFrames = 6;
      }
      performanceSamples?.resetSimulationClock();
      if (document.hidden) presenter.frame(performance.now(), 0, 0);
    };
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const renderLoop = (now: number) => {
      const renderStart = performance.now();
      const rawDt = lastTime === null ? 0 : (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.max(0, Math.min(rawDt, 0.033));
      if (performanceSamples && focused && !document.hidden && rawDt > 0) {
        if (skipPerfFrames > 0) {
          skipPerfFrames--;
        } else {
          performanceSamples.addFrame(rawDt * 1000);
        }
      }

      const previousProjectiles = presenter.state.projectiles.slice();
      const previousTime = presenter.state.timeElapsed;
      const activeSpeed = focused && !document.hidden ? speed : 0;
      spaceAudio.beginFrame();
      if (workerClient) {
        presenter.frame(
          renderStart,
          Math.max(0, rawDt),
          activeSpeed,
          performanceSamples,
          (events) =>
            dispatchWorkerPresentationEvents(
              events,
              (id) => presenter.shipById(id),
              effectsRef.current,
              spaceAudio,
              intelView,
              fogOfWarEnabled,
            ),
        );
      }
      const simState = presenter.state;

      if (pendingIngressRef.current && simState.ships.length > 0) {
        const canvas = canvasRef.current;
        if (userMovedCameraRef.current) {
          pendingIngressRef.current = false;
        } else if (canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
          pendingIngressRef.current = false;
          if (
            fitCameraToFleet(
              cameraRef.current,
              simState.ships,
              canvas.clientWidth,
              canvas.clientHeight,
            )
          ) {
            followRef.current = false;
          }
        }
      }

      if (speed > 0 && focused && !document.hidden) {
        if (pendingWarpIngressRef.current && simState.ships.length > 0) {
          if (!workerClient) {
            effectsRef.current.triggerFleetWarpIn(simState.ships);
            if (
              directSimulation.drainAudioEvents().some((event) => event.type === "warp_ingress")
            ) {
              spaceAudio.playCombatEvent("warp_ingress");
            }
          }
          pendingWarpIngressRef.current = false;
        }
        if (!workerClient) presenter.frame(now, Math.max(0, rawDt), speed, performanceSamples);
        const simulationDelta = Math.max(0, simState.timeElapsed - previousTime);
        effectsRef.current.update(
          simulationDelta,
          simState.ships,
          simState.projectiles,
          intelView,
          fogOfWarEnabled,
        );
        effectsRef.current.captureExpiredProjectiles(previousProjectiles, simState.projectiles);
        effectsRef.current.updateWarpGates(simulationDelta);
        effectsRef.current.syncBeams(simState.activeBeams);
      }
      spaceAudio.flushFrame(
        -cameraRef.current.x / cameraRef.current.zoom,
        -cameraRef.current.y / cameraRef.current.zoom,
      );

      const measuredTime = workerClient
        ? workerClient.latestSnapshot?.timeElapsed
        : simState.timeElapsed;
      if (measuredTime !== undefined && focused && !document.hidden) {
        performanceSamples?.addSimulationTime(now, measuredTime);
      }

      const targetShip =
        followRef.current && simState.ships.find((s) => s.id === selectedShipId && s.isAlive);
      if (targetShip) {
        const camera = cameraRef.current;
        const followAlpha = 1 - (1 - 0.08) ** (dt * 60);
        camera.x += (-targetShip.pos[0] * camera.zoom - camera.x) * followAlpha;
        camera.y += (-targetShip.pos[1] * camera.zoom - camera.y) * followAlpha;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        renderTacticalFrame(
          canvas,
          simState,
          effectsRef.current,
          cameraRef.current,
          selectedShipId,
          selectedProjectileId,
          intelView,
          fogOfWarEnabled,
          hoveredLegendKeyRef.current,
        );
        const minimapCanvas = minimapCanvasRef.current;
        if (minimapCanvas) {
          renderTacticalMinimap(
            minimapCanvas,
            simState,
            cameraRef.current,
            canvas.clientWidth,
            canvas.clientHeight,
            selectedShipIdRef.current,
            intelViewRef.current,
            fogOfWarRef.current,
          );
        }
      }

      performanceSamples?.addRender(performance.now() - renderStart);
      animId = requestAnimationFrame(renderLoop);
    };

    animId = requestAnimationFrame(renderLoop);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unbindEvents();
    };
  }, [
    sim,
    workerClient,
    presenter,
    speed,
    selectedShipId,
    selectedProjectileId,
    performanceSamples,
    intelView,
    fogOfWarEnabled,
  ]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button === 0 || e.button === 1) {
      if (e.button === 1) e.preventDefault();
      dragModeRef.current = e.button === 1 || e.ctrlKey ? "tilt" : "pan";
      hasDraggedRef.current = false;
      dragStartRef.current = { x: e.clientX, y: e.clientY };
      dragOriginRef.current = { x: e.clientX, y: e.clientY };
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragModeRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (Math.hypot(e.clientX - dragOriginRef.current.x, e.clientY - dragOriginRef.current.y) > 3) {
      hasDraggedRef.current = true;
    }
    const camera = cameraRef.current;
    if (dragModeRef.current === "tilt") {
      camera.pitchDeg = clampCameraPitch(camera.pitchDeg + dy * 0.35);
      setPitchDeg(camera.pitchDeg);
    } else {
      if (dx !== 0 || dy !== 0) {
        followRef.current = false;
        userMovedCameraRef.current = true;
      }
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      camera.x += dx * (canvas && rect ? canvas.clientWidth / rect.width : 1);
      camera.y +=
        (dy * (canvas && rect ? canvas.clientHeight / rect.height : 1)) /
        pitchVerticalScale(camera.pitchDeg);
    }
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseUp = (e: React.MouseEvent) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    dragModeRef.current = null;
    if (mode === "pan" && !hasDraggedRef.current && canvasRef.current) {
      const clickedShip = pickShipAtClientPoint(
        canvasRef.current,
        e.clientX,
        e.clientY,
        cameraRef.current,
        presentation.ships,
        intelView,
        fogOfWarEnabled,
      );
      const projectile = pickProjectileAtClientPoint(
        canvasRef.current,
        e.clientX,
        e.clientY,
        cameraRef.current,
        presentation.projectiles,
        Boolean(clickedShip),
        presentation.ships,
        intelView,
        fogOfWarEnabled,
      );
      if (projectile) {
        followRef.current = false;
        onSelectProjectile?.(projectile);
        return;
      }
      followRef.current = false;
      onSelectShip?.(clickedShip);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const shipId = pickShipAtClientPoint(
      canvas,
      e.clientX,
      e.clientY,
      cameraRef.current,
      presentation.ships,
      intelView,
      fogOfWarEnabled,
    );
    const ship = presentation.ships.find((s) => s.id === shipId && s.isAlive && !s.isDocked);
    if (ship) {
      cameraRef.current.x = -ship.pos[0] * cameraRef.current.zoom;
      cameraRef.current.y = -ship.pos[1] * cameraRef.current.zoom;
      followRef.current = true;
      userMovedCameraRef.current = true;
      onSelectShip?.(ship.id);
    } else if (
      !pickProjectileAtClientPoint(
        canvas,
        e.clientX,
        e.clientY,
        cameraRef.current,
        presentation.projectiles,
        false,
        presentation.ships,
        intelView,
        fogOfWarEnabled,
      )
    ) {
      if (cameraRef.current.pitchDeg < 90) {
        cameraRef.current.pitchDeg = 90;
        setPitchDeg(90);
      } else {
        followRef.current = false;
        userMovedCameraRef.current = true;
        cameraRef.current.x = 0;
        cameraRef.current.y = 0;
      }
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const x =
        ((e.clientX - rect.left) * canvas.clientWidth) / rect.width - canvas.clientWidth / 2;
      const y =
        (((e.clientY - rect.top) * canvas.clientHeight) / rect.height - canvas.clientHeight / 2) /
        pitchVerticalScale(cameraRef.current.pitchDeg);
      const camera = cameraRef.current;
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      const zoom = Math.max(MIN_CAMERA_ZOOM, Math.min(MAX_CAMERA_ZOOM, camera.zoom * zoomFactor));
      const ratio = zoom / camera.zoom;
      camera.x = x - (x - camera.x) * ratio;
      camera.y = y - (y - camera.y) * ratio;
      camera.zoom = zoom;
      userMovedCameraRef.current = true;
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const panToMinimapPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const minimap = e.currentTarget;
    const rect = minimap.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const mx = Math.max(0, Math.min(MINIMAP_SIZE, ((e.clientX - rect.left) * MINIMAP_SIZE) / rect.width));
    const my = Math.max(0, Math.min(MINIMAP_SIZE, ((e.clientY - rect.top) * MINIMAP_SIZE) / rect.height));
    const [worldX, worldY] = minimapToWorldPoint(mx, my, MINIMAP_SIZE);
    panCameraToWorldPoint(cameraRef.current, worldX, worldY);
    followRef.current = false;
    userMovedCameraRef.current = true;
  };

  const handleMinimapPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    minimapDraggingRef.current = true;
    panToMinimapPointer(e);
  };

  const handleMinimapPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!minimapDraggingRef.current) return;
    e.stopPropagation();
    panToMinimapPointer(e);
  };

  const handleMinimapPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!minimapDraggingRef.current) return;
    e.stopPropagation();
    minimapDraggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden select-none cursor-grab active:cursor-grabbing">
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          dragModeRef.current = null;
        }}
        onDoubleClick={handleDoubleClick}
        className="w-full h-full block"
      />
      <canvas
        ref={minimapCanvasRef}
        width={MINIMAP_SIZE}
        height={MINIMAP_SIZE}
        aria-label="Tactical minimap"
        onPointerDown={handleMinimapPointerDown}
        onPointerMove={handleMinimapPointerMove}
        onPointerUp={handleMinimapPointerUp}
        onPointerCancel={handleMinimapPointerUp}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-3 w-[176px] h-[176px] rounded-lg border border-zinc-800/90 bg-zinc-950/85 backdrop-blur-sm shadow-lg touch-none cursor-crosshair"
      />
      <div
        aria-label="Weapon range legend"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onMouseLeave={() => {
          hoveredLegendKeyRef.current = null;
          setHoveredLegendKey(null);
        }}
        className="absolute bottom-3 right-3 flex flex-col gap-1 rounded-lg border border-zinc-800/90 bg-zinc-950/85 backdrop-blur-sm shadow-lg px-2 py-2 text-[15px] leading-tight font-mono text-zinc-300 pointer-events-auto"
      >
        {RANGE_LEGEND_ITEMS.map((item) => {
          const isHovered = hoveredLegendKey === item.key;
          const isDimmed = hoveredLegendKey !== null && !isHovered;
          return (
            <span
              key={item.key}
              onMouseEnter={() => {
                hoveredLegendKeyRef.current = item.key;
                setHoveredLegendKey(item.key);
              }}
              onMouseLeave={() => {
                hoveredLegendKeyRef.current = null;
                setHoveredLegendKey(null);
              }}
              className={`inline-flex items-center gap-2 whitespace-nowrap cursor-pointer rounded px-1.5 py-0.5 transition-colors ${
                isHovered
                  ? "bg-zinc-800/85 text-white"
                  : isDimmed
                    ? "opacity-50"
                    : "hover:bg-zinc-800/60"
              }`}
            >
              <span
                className="h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: item.color }}
              />
              {item.label}
            </span>
          );
        })}
      </div>
      {pitchDeg < 89.5 && (
        <button
          type="button"
          className="absolute bottom-3 left-[200px] rounded-full border border-cyan-700 bg-slate-950/90 px-3 py-1 text-xs text-cyan-200 cursor-pointer"
          onClick={() => {
            cameraRef.current.pitchDeg = 90;
            setPitchDeg(90);
          }}
        >
          2.5D Tilt: {Math.round(pitchDeg)}° · Reset (90°)
        </button>
      )}
    </div>
  );
}
