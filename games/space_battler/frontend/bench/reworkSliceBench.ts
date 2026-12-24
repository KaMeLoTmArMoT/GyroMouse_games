import { assembleReworkStressScenario } from "../src/engine/reworkPresets";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  createSimulationSnapshotBuffer,
  packSimulationSnapshot,
} from "../src/engine/simulationWorkerProtocol";

const FIXED_STEP = 1 / 60;
const TICKS = 300; // 5 seconds at 60 Hz

function main(): void {
  const sim = new ClientCombatSimulation("empty_void");
  const ships = assembleReworkStressScenario(42);
  for (const ship of ships) {
    if (!sim.addShip(ship)) {
      throw new Error(`Failed to add ship ${ship.id}`);
    }
  }

  const durations: number[] = [];
  for (let i = 0; i < TICKS; i++) {
    const start = performance.now();
    sim.update(FIXED_STEP);
    durations.push(performance.now() - start);
  }

  const buffer = createSimulationSnapshotBuffer();
  const { byteLength } = packSimulationSnapshot(sim, buffer);

  const sorted = [...durations].sort((a, b) => a - b);
  const sum = durations.reduce((acc, v) => acc + v, 0);
  const avg = sum / durations.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const max = sorted[sorted.length - 1];

  console.log("reworkSliceBench (300 ticks / 5s @ 60Hz)");
  console.log(`  ships:        ${sim.ships.length}`);
  console.log(`  activeTurrets:${sim.turretPool.activeCount}`);
  console.log(`  byteLength:   ${byteLength}`);
  console.log(`  avg ms/tick:  ${avg.toFixed(3)}`);
  console.log(`  p95 ms/tick:  ${p95.toFixed(3)}`);
  console.log(`  max ms/tick:  ${max.toFixed(3)}`);
}

main();
