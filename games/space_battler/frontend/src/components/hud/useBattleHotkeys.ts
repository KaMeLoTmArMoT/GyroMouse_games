import { useEffect } from "react";
import type { ClientCombatSimulation } from "../../engine/simulation";
import { SPEED_LEVELS } from "./storage";

interface UseBattleHotkeysOptions {
  sim: ClientCombatSimulation;
  lastActiveSpeed: number;
  setLastActiveSpeed: React.Dispatch<React.SetStateAction<number>>;
  setSpeed: React.Dispatch<React.SetStateAction<number>>;
  setSelectedShipId: React.Dispatch<React.SetStateAction<string | null>>;
  setSidebarTab: React.Dispatch<React.SetStateAction<"vessel" | "telemetry" | "log">>;
  setSelectedProjectileId: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useBattleHotkeys({
  sim,
  lastActiveSpeed,
  setLastActiveSpeed,
  setSpeed,
  setSelectedShipId,
  setSidebarTab,
  setSelectedProjectileId,
}: UseBattleHotkeysOptions) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          (activeEl as HTMLElement).isContentEditable)
      ) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setSpeed((cur) => {
          if (cur > 0) {
            setLastActiveSpeed(cur);
            return 0;
          }
          return lastActiveSpeed > 0 ? lastActiveSpeed : 1;
        });
        return;
      }

      if (e.key === "<" || e.key === "," || e.key === "[") {
        e.preventDefault();
        setSpeed((cur) => {
          const idx = SPEED_LEVELS.indexOf(cur);
          if (idx > 0) return SPEED_LEVELS[idx - 1];
          if (idx === -1) {
            const prev = [...SPEED_LEVELS].reverse().find((s) => s < cur);
            return prev !== undefined ? prev : 0;
          }
          return SPEED_LEVELS[0];
        });
        return;
      }

      if (e.key === ">" || e.key === "." || e.key === "]") {
        e.preventDefault();
        setSpeed((cur) => {
          const idx = SPEED_LEVELS.indexOf(cur);
          if (idx !== -1 && idx < SPEED_LEVELS.length - 1) return SPEED_LEVELS[idx + 1];
          if (idx === -1) {
            const next = SPEED_LEVELS.find((s) => s > cur);
            return next !== undefined ? next : SPEED_LEVELS[SPEED_LEVELS.length - 1];
          }
          return SPEED_LEVELS[SPEED_LEVELS.length - 1];
        });
        return;
      }

      if (e.key >= "1" && e.key <= "5") {
        const groupNum = parseInt(e.key, 10);
        const groupShips = sim.ships.filter(
          (s) => s.team === 0 && s.isAlive && s.groupId === groupNum,
        );
        if (groupShips.length > 0) {
          e.preventDefault();
          setSelectedShipId((curId) => {
            const curIdx = groupShips.findIndex((s) => s.id === curId);
            if (curIdx === -1) return groupShips[0].id;
            return groupShips[(curIdx + 1) % groupShips.length].id;
          });
          setSidebarTab("vessel");
          setSelectedProjectileId(null);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    sim,
    lastActiveSpeed,
    setLastActiveSpeed,
    setSpeed,
    setSelectedShipId,
    setSidebarTab,
    setSelectedProjectileId,
  ]);
}
