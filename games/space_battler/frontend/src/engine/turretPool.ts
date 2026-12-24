import { MAX_WORKER_MOUNTS } from "./simulationWorkerProtocol";

function isDevEnvironment(): boolean {
  return typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);
}

/** Flat index-span allocator enforcing the global mount capacity without duplicating turret state. */
export class TurretPool {
  private cursor = 0;

  constructor(private readonly _capacity: number = MAX_WORKER_MOUNTS) {}

  get activeCount(): number {
    return this.cursor;
  }

  get capacity(): number {
    return this._capacity;
  }

  canAllocate(count: number): boolean {
    return count >= 0 && this.cursor + count <= this._capacity;
  }

  allocate(count: number): number | null {
    if (count < 0 || !Number.isInteger(count)) {
      if (isDevEnvironment()) {
        console.warn(`[TurretPool] Invalid turret allocation count: ${count}`);
      }
      return null;
    }
    if (this.cursor + count > this._capacity) {
      if (isDevEnvironment()) {
        console.warn(
          `[TurretPool] Mount capacity exceeded (${this.cursor} + ${count} > ${this._capacity}); rejecting spawn.`,
        );
      }
      return null;
    }
    const startIndex = this.cursor;
    this.cursor += count;
    return startIndex;
  }

  reset(): void {
    this.cursor = 0;
  }
}
