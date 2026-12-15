export {
  activeArenaRadius,
  ARENA_HARD_PULL_RADIUS,
  ARENA_RADIUS,
  arenaVelocity,
  BATTLE_ROYALE_SHRINK_DELAY_S,
  configureArena,
} from "./arenaBoundary";
// Keep simulation callers on the existing API while sharing the underlying behavior blocks.
export { calculateSeparation, calculateSeparation as separation, limitVelocity } from "./flightBehaviors";
export {
  capitalIntent,
  carrierStandoffVelocity,
  dogfightTarget,
  FIGHTER_DISPERSAL_RADIUS,
  fighterDispersal,
  fighterIngressHeading,
  safeRally,
  spinalEscape,
} from "./flightCapitalManeuvers";
export {
  debrisAvoidanceVelocity,
  missileObstacleCoverVelocity,
  obstacleFlankingVelocity,
} from "./flightObstacleCover";
export {
  corvetteWolfpack,
  escortVelocity,
  fleetDefenseAnchor,
  fleetReturnVelocity,
  orbitVelocity,
  rescueRouteRisk,
  scoutVelocity,
  supportVelocity,
  tenderRescueTarget,
  withinPursuitTheater,
} from "./flightSupportEscort";
