import { useLayoutEffect, useRef, useState } from "react";
import { SimulationPresenter } from "../../canvas/simulationPresenter";
import { ARENA_RADIUS } from "../../engine/arenaBoundary";
import type { ClientCombatSimulation } from "../../engine/simulation";
import { SimulationWorkerClient } from "../../engine/simulationWorkerClient";
import type { PerformanceSamples } from "../PerformanceHud";

export function useWorkerSimulation(
  sim: ClientCombatSimulation,
  showPerformance: boolean,
  performanceSamples: React.RefObject<PerformanceSamples>,
  onTick: () => void,
  intelEnabled = false,
  reworkPresetId?: string,
  reworkSeed = 42,
  commandLayerEnabled = false,
) {
  const [workerClient, setWorkerClient] = useState<SimulationWorkerClient>();
  const workerPresenter = useRef<SimulationPresenter | null>(null);
  const onTickRef = useRef(onTick);
  const intelEnabledRef = useRef(intelEnabled);
  const commandLayerEnabledRef = useRef(commandLayerEnabled);
  const reworkPresetIdRef = useRef(reworkPresetId);
  const reworkSeedRef = useRef(reworkSeed);

  useLayoutEffect(() => {
    onTickRef.current = onTick;
    intelEnabledRef.current = intelEnabled;
    commandLayerEnabledRef.current = commandLayerEnabled;
    reworkPresetIdRef.current = reworkPresetId;
    reworkSeedRef.current = reworkSeed;
  });

  useLayoutEffect(() => {
    const client = new SimulationWorkerClient({
      selectedMap: sim.selectedMap,
      arenaRadius: ARENA_RADIUS,
      crewVeterancy: sim.crewVeterancy,
      fleets: [],
      ships: sim.ships,
      orders: [...sim.orders.values()],
      intelEnabled: intelEnabledRef.current,
      commandLayerEnabled: commandLayerEnabledRef.current,
      reworkPresetId: reworkPresetIdRef.current,
      reworkSeed: reworkSeedRef.current,
    });
    const presenter = new SimulationPresenter(sim, client);
    workerPresenter.current = presenter;
    setWorkerClient(client);
    void client.ready.then(
      () => {
        if (workerPresenter.current !== presenter) return;
        presenter.frame(performance.now(), 0, 0);
        onTickRef.current();
      },
      (error: Error) => {
        if (workerPresenter.current === presenter) console.error(error);
      },
    );
    return () => {
      workerPresenter.current = null;
      void client.dispose();
    };
  }, [sim]);

  const stepForward = async () => {
    const presenter = workerPresenter.current;
    if (workerClient && presenter?.client === workerClient) {
      try {
        await workerClient.ready;
        await workerClient.step(2);
        if (workerPresenter.current !== presenter) return;
        presenter.frame(
          performance.now(),
          0,
          0,
          showPerformance ? performanceSamples.current : undefined,
        );
      } catch (error) {
        if (workerPresenter.current === presenter) console.error(error);
        return;
      }
    } else {
      sim.update(1 / 30, showPerformance ? performanceSamples.current.addStep : undefined);
    }
    onTick();
  };

  return { workerClient, workerPresenter, stepForward };
}
