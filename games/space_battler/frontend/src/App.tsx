import { useEffect, useRef, useState } from "react";
import { TacticalCanvas } from "./canvas/TacticalCanvas";
import { type CrewVeterancy, FleetBuilder } from "./components/FleetBuilder";
import { clampBudgetLimit } from "./components/fleet/fleetBuilderHelpers";
import { BattleHeader } from "./components/hud/BattleHeader";
import { BattleSidebar } from "./components/hud/BattleSidebar";
import {
  loadInitialActiveTab,
  loadInitialBlueSlots,
  loadInitialBuilderSide,
  loadInitialCrewVeterancy,
  loadInitialEnemyPreset,
  loadInitialFogOfWar,
  loadInitialIntelView,
  loadInitialPerformanceHud,
  loadInitialRedSlots,
  loadInitialSelectedMap,
  STORAGE_KEYS,
  slotsFromComposition,
  writeStorage,
} from "./components/hud/storage";
import { useBattleHotkeys } from "./components/hud/useBattleHotkeys";
import { useWorkerSimulation } from "./components/hud/useWorkerSimulation";
import { VictoryModal } from "./components/hud/VictoryModal";
import { PerformanceHud, PerformanceSamples } from "./components/PerformanceHud";
import { configureArena, DEFAULT_ARENA_RADIUS } from "./engine/arenaBoundary";
import { spaceAudio } from "./engine/audioEngine";
import type { BattleMapId } from "./engine/battleMaps";
import { FleetBreakdown } from "./engine/fleetBreakdown";
import {
  buildFleetFromSlots,
  computeDynamicArenaRadius,
  type FleetSlot,
} from "./engine/fleetBuilder";
import { FLEET_PRESETS } from "./engine/fleetPresets";
import {
  assembleReworkPreset,
  getReworkPreset,
  REWORK_PRESETS,
  type ReworkPresetId,
  reinforcementsDue,
} from "./engine/reworkPresets";
import { SCENARIOS } from "./engine/scenarios";
import { isCapitalShip } from "./engine/shieldGeometry";
import { ClientCombatSimulation } from "./engine/simulation";
import { INTEL_UNSEEN, shipIntelStatus } from "./engine/teamIntel";
import type { IntelView } from "./types/combat";

function parseReworkPresetId(id: string): ReworkPresetId | undefined {
  if (!id.startsWith("rework:")) return undefined;
  const candidate = id.slice("rework:".length);
  return REWORK_PRESETS.find((preset) => preset === candidate);
}

export function assembleSimulation(
  blueSlots: FleetSlot[],
  redSlots: FleetSlot[],
  selectedMap: BattleMapId,
  crewVeterancy: Record<"blue" | "red", CrewVeterancy>,
  intelEnabled = false,
  reworkPresetId?: ReworkPresetId,
): ClientCombatSimulation {
  if (reworkPresetId) {
    configureArena(DEFAULT_ARENA_RADIUS);
    const s = new ClientCombatSimulation(selectedMap, { intelEnabled });
    s.crewVeterancy = { 0: crewVeterancy.blue, 1: crewVeterancy.red };
    const reinforcements = getReworkPreset(reworkPresetId).reinforcements;
    if (reinforcements) {
      const maxWaveTime = reinforcements.waves * reinforcements.intervalS;
      s.hasPendingReinforcements = () => s.timeElapsed < maxWaveTime;
    }
    for (const ship of assembleReworkPreset(reworkPresetId)) {
      s.addShip(ship);
    }
    s.observer = new FleetBreakdown(s);
    return s;
  }

  const arenaRadius = computeDynamicArenaRadius(blueSlots, redSlots);
  configureArena(arenaRadius);
  const baseX = Math.round(1100 * (arenaRadius / DEFAULT_ARENA_RADIUS));
  const s = new ClientCombatSimulation(selectedMap, { intelEnabled });
  s.crewVeterancy = { 0: crewVeterancy.blue, 1: crewVeterancy.red };

  for (const ship of buildFleetFromSlots(blueSlots, 0, -baseX, 0, false, s.mapObstacles))
    s.addShip(ship);
  for (const ship of buildFleetFromSlots(redSlots, 1, baseX, Math.PI, false, s.mapObstacles))
    s.addShip(ship);

  s.observer = new FleetBreakdown(s);
  return s;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<"builder" | "battle">(loadInitialActiveTab);
  const [speed, setSpeed] = useState<number>(0);
  const [builderActiveSide, setBuilderActiveSide] = useState<"blue" | "red">(
    loadInitialBuilderSide,
  );
  const [lastActiveSpeed, setLastActiveSpeed] = useState<number>(1);
  const [muted, setMuted] = useState(() => spaceAudio.isMuted());
  const [copiedNotification, setCopiedNotification] = useState<boolean>(false);
  const [breakdownNotification, setBreakdownNotification] = useState("");
  const [sidebarTab, setSidebarTab] = useState<"vessel" | "telemetry" | "log">("vessel");
  const [showVictoryModal, setShowVictoryModal] = useState<boolean>(true);
  const [ingressRevision, setIngressRevision] = useState(0);
  const [showPerformance, setShowPerformance] = useState(loadInitialPerformanceHud);
  const [fogOfWar, setFogOfWar] = useState(loadInitialFogOfWar);
  const [intelView, setIntelView] = useState<IntelView>(loadInitialIntelView);
  const performanceSamples = useRef(new PerformanceSamples());
  const [tick, setTick] = useState<number>(0);

  const [blueSlots, setBlueSlots] = useState<FleetSlot[]>(loadInitialBlueSlots);
  const [budgetLimit, setBudgetLimit] = useState<number>(30000);
  const [selectedMap, setSelectedMap] = useState<BattleMapId>(loadInitialSelectedMap);
  const [crewVeterancy, setCrewVeterancy] =
    useState<Record<"blue" | "red", CrewVeterancy>>(loadInitialCrewVeterancy);
  const [enemyPresetId, setEnemyPresetId] = useState<string>(loadInitialEnemyPreset);
  const [redSlots, setRedSlots] = useState<FleetSlot[]>(() => loadInitialRedSlots(enemyPresetId));

  const [sim, setSim] = useState<ClientCombatSimulation>(() =>
    assembleSimulation(
      blueSlots,
      redSlots,
      selectedMap,
      crewVeterancy,
      fogOfWar,
      parseReworkPresetId(enemyPresetId),
    ),
  );
  const [selectedShipId, setSelectedShipId] = useState<string | null>(
    () => sim.ships[0]?.id ?? null,
  );
  const [selectedProjectileId, setSelectedProjectileId] = useState<string | null>(null);

  useEffect(() => {
    if (speed > 0) setLastActiveSpeed(speed);
  }, [speed]);

  const prevWinnerRef = useRef<number | null>(sim.winner);
  useEffect(() => {
    const prev = prevWinnerRef.current;
    prevWinnerRef.current = sim.winner;
    if (prev === null && sim.winner !== null) {
      setSpeed(0);
    }
  }, [sim, sim.winner, tick]);

  useEffect(() => {
    const unlockAudio = () => spaceAudio.unlock();
    document.addEventListener("pointerdown", unlockAudio);
    document.addEventListener("keydown", unlockAudio);
    return () => {
      document.removeEventListener("pointerdown", unlockAudio);
      document.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  useEffect(() => {
    if (speed <= 0) return;
    const interval = setInterval(() => {
      setTick((t) => (t + 1) % 10000);
    }, 100);
    return () => clearInterval(interval);
  }, [speed]);

  useEffect(() => writeStorage(STORAGE_KEYS.activeTab, activeTab), [activeTab]);
  useEffect(
    () => writeStorage(STORAGE_KEYS.builderActiveSide, builderActiveSide),
    [builderActiveSide],
  );
  useEffect(
    () => writeStorage(STORAGE_KEYS.performanceHud, String(showPerformance)),
    [showPerformance],
  );
  useEffect(() => writeStorage(STORAGE_KEYS.fogOfWar, String(fogOfWar)), [fogOfWar]);
  useEffect(() => writeStorage(STORAGE_KEYS.intelView, intelView), [intelView]);
  useEffect(() => writeStorage(STORAGE_KEYS.userSlots, JSON.stringify(blueSlots)), [blueSlots]);
  useEffect(() => writeStorage(STORAGE_KEYS.redSlots, JSON.stringify(redSlots)), [redSlots]);
  useEffect(() => writeStorage(STORAGE_KEYS.enemyPreset, enemyPresetId), [enemyPresetId]);
  useEffect(() => writeStorage(STORAGE_KEYS.selectedMap, selectedMap), [selectedMap]);
  useEffect(
    () => writeStorage(STORAGE_KEYS.crewVeterancy, JSON.stringify(crewVeterancy)),
    [crewVeterancy],
  );

  useEffect(() => {
    if (!breakdownNotification) return;
    const timeout = setTimeout(() => setBreakdownNotification(""), 2000);
    return () => clearTimeout(timeout);
  }, [breakdownNotification]);

  const prevReinforcementTimeRef = useRef<{ sim: ClientCombatSimulation; timeS: number }>({
    sim,
    timeS: sim.timeElapsed,
  });
  useEffect(() => {
    const reworkPresetId = parseReworkPresetId(enemyPresetId);
    const presetConfig = reworkPresetId ? getReworkPreset(reworkPresetId) : undefined;
    if (!presetConfig?.reinforcements) {
      prevReinforcementTimeRef.current = { sim, timeS: sim.timeElapsed };
      return;
    }
    const prev = prevReinforcementTimeRef.current;
    const prevTimeS = prev.sim === sim ? prev.timeS : 0;
    const nextTimeS = sim.timeElapsed;
    prevReinforcementTimeRef.current = { sim, timeS: nextTimeS };
    if (nextTimeS <= prevTimeS) return;
    for (const ship of reinforcementsDue(presetConfig, 42, prevTimeS, nextTimeS)) {
      sim.addShip(ship);
    }
  }, [sim, sim.timeElapsed, enemyPresetId, tick]);

  const { workerClient, workerPresenter, stepForward } = useWorkerSimulation(
    sim,
    showPerformance,
    performanceSamples,
    () => setTick((tick) => (tick + 1) % 10000),
    fogOfWar,
  );

  useEffect(() => {
    if (!fogOfWar || intelView === "god" || !selectedShipId) return;
    const ship = sim.ships.find((s) => s.id === selectedShipId);
    if (ship && shipIntelStatus(ship, intelView, fogOfWar) === INTEL_UNSEEN) {
      setSelectedShipId(null);
    }
  }, [fogOfWar, intelView, selectedShipId, sim.ships, tick]);

  useBattleHotkeys({
    sim,
    lastActiveSpeed,
    setLastActiveSpeed,
    setSpeed,
    setSelectedShipId,
    setSidebarTab,
    setSelectedProjectileId,
  });

  const selectEnemyPreset = (id: string) => {
    const reworkPresetId = parseReworkPresetId(id);
    if (reworkPresetId) {
      const s = assembleSimulation(
        blueSlots,
        redSlots,
        selectedMap,
        crewVeterancy,
        fogOfWar,
        reworkPresetId,
      );
      setSim(s);
      setSelectedShipId(s.ships[0]?.id ?? null);
      setSelectedProjectileId(null);
      setShowVictoryModal(true);
      setEnemyPresetId(id);
      return;
    }
    const scenario = SCENARIOS.find((s) => `scenario:${s.id}` === id);
    const preset = FLEET_PRESETS.find((p) => p.id === id);
    if (scenario) {
      setBlueSlots(slotsFromComposition(scenario.blue));
      setRedSlots(slotsFromComposition(scenario.red));
    } else if (preset) {
      setRedSlots(slotsFromComposition(preset.composition));
    }
    setEnemyPresetId(id);
  };

  const updateBlueSlots = (slots: FleetSlot[]) => {
    setBlueSlots(slots);
    if (enemyPresetId.startsWith("scenario:") || enemyPresetId.startsWith("rework:")) {
      setEnemyPresetId("custom");
    }
  };

  const updateRedSlots = (slots: FleetSlot[]) => {
    setRedSlots(slots);
    setEnemyPresetId("custom");
  };

  const resetBattle = () => {
    const s = assembleSimulation(
      blueSlots,
      redSlots,
      selectedMap,
      crewVeterancy,
      fogOfWar,
      parseReworkPresetId(enemyPresetId),
    );
    setSim(s);
    setSelectedShipId(s.ships[0]?.id ?? null);
    setSelectedProjectileId(null);
    setShowVictoryModal(true);
  };

  const handleStartFromBuilder = () => {
    resetBattle();
    setActiveTab("battle");
    setSpeed(1);
    setShowVictoryModal(true);
  };

  const selectedShip = sim.ships.find((s) => s.id === selectedShipId);
  const selectedVeterancy = selectedShip
    ? (sim.crewVeterancy?.[selectedShip.team] ??
      (selectedShip.team === 0 ? crewVeterancy.blue : crewVeterancy.red) ??
      "pilot")
    : "pilot";
  const havenGuests =
    selectedShip && isCapitalShip(selectedShip)
      ? sim.ships.filter(
          (ship) =>
            ship.isAlive &&
            ship.havenState === "tethered" &&
            ship.havenParentId === selectedShip.id &&
            sim.shieldHaven.getLease(ship.id)?.parentId === selectedShip.id,
        )
      : [];
  const havenParent = selectedShip?.havenParentId
    ? sim.ships.find((ship) => ship.id === selectedShip.havenParentId)
    : undefined;
  const selectedProjectile = sim.projectiles.find((p) => p.id === selectedProjectileId);
  const projectileTarget = selectedProjectile
    ? sim.ships.find((s) => s.id === selectedProjectile.targetId && s.isAlive)
    : undefined;
  const projectileOwner = selectedProjectile
    ? sim.ships.find((s) => s.id === selectedProjectile.ownerId)
    : undefined;
  const canContinueWithRemnants = [0, 1].every((team) =>
    sim.ships.some((ship) => ship.team === team && ship.isAlive),
  );

  const continueBattle = () => {
    if (!canContinueWithRemnants) return;
    const next = new ClientCombatSimulation(sim.selectedMap, { intelEnabled: fogOfWar });
    next.crewVeterancy = { ...sim.crewVeterancy };
    for (const ship of structuredClone(sim.ships)) next.addShip(ship);
    for (const order of sim.orders.values()) next.setGroupOrder({ ...order });
    next.continueBattleWithRemnants();
    next.observer = new FleetBreakdown(next);
    setSim(next);
    setIngressRevision((revision) => revision + 1);
    setSelectedShipId(next.ships[0]?.id ?? null);
    setSelectedProjectileId(null);
    setShowVictoryModal(true);
    setSpeed(lastActiveSpeed > 0 ? lastActiveSpeed : 1);
    setTick((tick) => (tick + 1) % 10000);
  };

  const copyTelemetry = () => {
    if (!selectedShip) return;
    const jsonStr = JSON.stringify(
      {
        id: selectedShip.id,
        name: selectedShip.name,
        team: selectedShip.team === 0 ? "BLUE_TERRAN" : "RED_ALIEN",
        class: selectedShip.hullClass,
        shield: `${Math.round(selectedShip.shieldCurrent)}/${selectedShip.shieldMax}`,
        armor: `${Math.round(selectedShip.armorCurrent)}/${selectedShip.armorMax}`,
        hull: `${Math.round(selectedShip.hullCurrent)}/${selectedShip.hullMax}`,
        turrets: selectedShip.turrets.map((t) => ({
          name: t.weapon.name,
          cooldownRemaining: Number(t.cooldownTimer.toFixed(2)),
          angleDeg: Math.round(t.currentLocalAngle * (180 / Math.PI)),
          arcDeg: [
            Math.round(t.baseArc[0] * (180 / Math.PI)),
            Math.round(t.baseArc[1] * (180 / Math.PI)),
          ],
        })),
      },
      null,
      2,
    );
    navigator.clipboard.writeText(jsonStr);
    setCopiedNotification(true);
    setTimeout(() => setCopiedNotification(false), 2000);
  };

  const copyFleetBreakdown = async (team?: number) => {
    if (!(sim.observer instanceof FleetBreakdown)) return;
    try {
      const text =
        team === undefined
          ? [sim.observer.format(0), sim.observer.format(1), sim.observer.format()].join("\n\n")
          : sim.observer.format(team);
      await navigator.clipboard.writeText(text);
      setBreakdownNotification(
        `Copied ${team === undefined ? "Battle State" : team === 0 ? "Terran Fleet" : "Alien Fleet"} to clipboard!`,
      );
    } catch {
      setBreakdownNotification("Unable to copy to clipboard.");
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-zinc-950 text-zinc-100 selection:bg-cyan-500/30">
      <BattleHeader
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        timeElapsed={sim.timeElapsed}
        winner={sim.winner}
        showVictoryModal={showVictoryModal}
        onShowVictoryModal={() => setShowVictoryModal(true)}
        showPerformance={showPerformance}
        onTogglePerformance={() => {
          if (showPerformance) performanceSamples.current = new PerformanceSamples();
          setShowPerformance(!showPerformance);
        }}
        fogOfWar={fogOfWar}
        onToggleFogOfWar={() => {
          const next = !fogOfWar;
          setFogOfWar(next);
          sim.setIntelEnabled(next);
          if (workerClient) {
            void workerClient.command({ kind: "SET_INTEL", intelEnabled: next });
          }
        }}
        intelView={intelView}
        onSelectIntelView={setIntelView}
        muted={muted}
        onToggleMute={() => setMuted(spaceAudio.toggleMute())}
        onResetBattle={resetBattle}
        onStepForward={stepForward}
        speed={speed}
        onSelectSpeed={setSpeed}
      />

      {activeTab === "builder" ? (
        <FleetBuilder
          activeTeam={builderActiveSide}
          setActiveTeam={setBuilderActiveSide}
          blueSlots={blueSlots}
          redSlots={redSlots}
          onUpdateBlueSlots={updateBlueSlots}
          onUpdateRedSlots={updateRedSlots}
          crewVeterancy={crewVeterancy}
          onUpdateCrewVeterancy={(team, tier) =>
            setCrewVeterancy((current) => ({ ...current, [team]: tier }))
          }
          budgetLimit={budgetLimit}
          onUpdateBudgetLimit={(next) => setBudgetLimit(clampBudgetLimit(next))}
          enemyPresetId={enemyPresetId}
          onSelectEnemyPreset={selectEnemyPreset}
          selectedMap={selectedMap}
          onSelectMap={setSelectedMap}
          onStartBattle={handleStartFromBuilder}
        />
      ) : (
        <main className="flex-1 flex overflow-hidden relative">
          <div className="flex-1 relative bg-black">
            <TacticalCanvas
              sim={sim}
              workerClient={workerClient}
              workerPresenter={workerPresenter.current ?? undefined}
              speed={speed}
              ingressRevision={ingressRevision}
              performanceSamples={showPerformance ? performanceSamples.current : undefined}
              intelView={intelView}
              fogOfWarEnabled={fogOfWar}
              selectedShipId={selectedShipId}
              selectedProjectileId={selectedProjectileId}
              onSelectShip={(id) => {
                setSelectedShipId(id);
                setSelectedProjectileId(null);
                if (id) setSidebarTab("vessel");
              }}
              onSelectProjectile={(id) => {
                setSelectedProjectileId(id);
                setSelectedShipId(null);
                if (id) setSidebarTab("vessel");
              }}
            />
            {showPerformance && (
              <PerformanceHud samples={performanceSamples.current} speed={speed} />
            )}
            {sim.winner !== null && showVictoryModal && (
              <VictoryModal
                sim={sim}
                canContinueWithRemnants={canContinueWithRemnants}
                breakdownNotification={breakdownNotification}
                onCopyBreakdown={(team) => void copyFleetBreakdown(team)}
                onContinueBattle={continueBattle}
                onResetBattle={resetBattle}
                onRefitFleet={() => setActiveTab("builder")}
                onInspectGrid={() => {
                  setSpeed(0);
                  setShowVictoryModal(false);
                }}
              />
            )}
          </div>

          <BattleSidebar
            sim={sim}
            workerClient={workerClient}
            sidebarTab={sidebarTab}
            onSelectSidebarTab={setSidebarTab}
            selectedShip={selectedShip}
            selectedVeterancy={selectedVeterancy}
            havenGuests={havenGuests}
            havenParent={havenParent}
            selectedProjectileId={selectedProjectileId}
            selectedProjectile={selectedProjectile}
            projectileTarget={projectileTarget}
            projectileOwner={projectileOwner}
            onDeselectProjectile={() => setSelectedProjectileId(null)}
            copiedNotification={copiedNotification}
            onCopyTelemetry={copyTelemetry}
            breakdownNotification={breakdownNotification}
            onCopyFleetBreakdown={(team) => void copyFleetBreakdown(team)}
          />
        </main>
      )}
    </div>
  );
}
