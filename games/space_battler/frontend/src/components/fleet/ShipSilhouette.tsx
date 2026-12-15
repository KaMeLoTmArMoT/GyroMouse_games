import type { HullClass } from "../../types/combat";

const HULL_PATHS: Record<0 | 1, Record<HullClass, string>> = {
  0: {
    carrier:
      "M1.25 0 L.75 -.35 L.35 -.42 L.12 -.68 L-.82 -.68 L-1.08 -.48 L-1.08 .48 L-.82 .68 L.12 .68 L.35 .42 L.75 .35 Z",
    strike_craft: "M1.1 0 L-.7 -.55 L-.5 -.2 L-.85 0 L-.5 .2 L-.7 .55 Z",
    corvette: "M1.15 0 L.4 -.45 L-.5 -.58 L-.95 -.32 L-.75 0 L-.95 .32 L-.5 .58 L.4 .45 Z",
    tender:
      "M1.04 0 L.58 -.4 L.25 -.5 L.08 -.82 L-.55 -.82 L-.66 -.48 L-.82 -.34 L-.82 .34 L-.66 .48 L-.55 .82 L.08 .82 L.25 .5 L.58 .4 Z",
    cruiser: "M1.22 0 L.6 -.38 L.2 -.38 L-.65 -.5 L-1.1 -.28 L-1.1 .28 L-.65 .5 L.2 .38 L.6 .38 Z",
    battleship:
      "M1.28 0 L.8 -.38 L.25 -.58 L-.85 -.62 L-1.2 -.35 L-1.2 .35 L-.85 .62 L.25 .58 L.8 .38 Z",
    dreadnought:
      "M1.25 0 L.85 -.4 L.3 -.48 L.14 -.67 L-.58 -.67 L-.78 -.52 L-1.12 -.42 L-1.12 .42 L-.78 .52 L-.58 .67 L.14 .67 L.3 .48 L.85 .4 Z",
    missile_frigate:
      "M1.2 0 L.4 -.3 L-.55 -.46 L-.95 -.34 L-.78 0 L-.95 .34 L-.55 .46 L.4 .3 Z",
  },
  1: {
    carrier:
      "M1.25 0 C.9 -.18 .45 -.7 -.2 -.67 C-.65 -.7 -1.18 -.57 -1.08 -.35 C-.78 -.18 -.78 .18 -1.08 .35 C-1.18 .57 -.65 .7 -.2 .67 C.45 .7 .9 .18 1.25 0 Z",
    strike_craft:
      "M.85 -.6884 Q.15 -.1252 -.65 -.3505 L-.35 0 L-.65 .3505 Q.15 .1252 .85 .6884 Q.55 0 .85 -.6884 Z",
    corvette: "M1.15 0 Q.25 -.7916 -.75 -.548 Q-.45 0 -.75 .548 Q.25 .7916 1.15 0 Z",
    tender:
      "M.92 0 C.65 -.25 .1 -.68 -.58 -.52 C-.92 -.36 -.85 -.14 -.8 0 C-.85 .14 -.92 .36 -.58 .52 C.1 .68 .65 .25 .92 0 Z M-.5 -.38 C-.25 -.82 .55 -.95 .85 -.68 C.5 -.81 .05 -.65 -.18 -.38 Z M-.5 .38 C-.25 .82 .55 .95 .85 .68 C.5 .81 .05 .65 -.18 .38 Z",
    cruiser:
      "M1.22 -.2411 L.9 0 L1.22 .2411 Q.35 .5479 -.85 .3945 Q-1.1 0 -.85 -.3945 Q.35 -.5479 1.22 -.2411 Z",
    battleship: "M1.28 0 Q.5 -.892 -1.15 -.6559 Q-.4 0 -1.15 .6559 Q.5 .892 1.28 0 Z",
    dreadnought:
      "M1.25 0 Q.85 -.42 .25 -.46 L0 -.68 L-.52 -.64 Q-.9 -.55 -1.12 -.42 L-1.12 .42 Q-.9 .55 -.52 .64 L0 .68 L.25 .46 Q.85 .42 1.25 0 Z",
    missile_frigate:
      "M1.2 0 Q.35 -.48 -.85 -.42 L-.92 -.15 L-.65 0 L-.92 .15 L-.85 .42 Q.35 .48 1.2 0 Z",
  },
};

const DETAIL_PATHS: Record<0 | 1, Record<HullClass, string>> = {
  0: {
    carrier:
      "M-.58 -.16 H.5 V.16 H-.58 Z M-.7 -.48 H.1 M-.7 .48 H.1 M-.46 -.1 H.28 L.42 0 L.28 .1 H-.46",
    strike_craft: "M.8 0 L.4 -.12 L.25 0 L.4 .12 Z M-.1 -.12 L-.55 -.35 M-.1 .12 L-.55 .35",
    corvette: "M.8 0 L.4 -.2 L.15 0 L.4 .2 Z M.1 -.3 L-.5 -.4 M.1 .3 L-.5 .4",
    tender:
      "M.42 0 L.25 -.32 H-.3 L-.48 0 L-.3 .32 H.25 Z M-.55 -.66 H.03 M-.55 .66 H.03 M.52 0 H.67",
    cruiser:
      "M.75 0 L-.7 0 M.2 -.22 L-.6 -.3 M.2 .22 L-.6 .3 M-.4 -.14 L-.65 -.14 L-.65 .14 L-.4 .14 Z",
    battleship:
      "M.95 0 L.25 0 M.25 -.3 L-.65 -.35 M.25 .3 L-.65 .35 M-.2 -.16 L-.5 -.16 L-.5 .16 L-.2 .16 Z",
    dreadnought:
      "M.9 0 L-.8 0 M.25 -.3 L-.6 -.42 M.25 .3 L-.6 .42 M0 -.15 L-.3 -.15 L-.3 .15 L0 .15 Z",
    missile_frigate: "M.9 0 L.4 -.13 L.25 0 L.4 .13 Z M.1 -.23 L-.55 -.33 M.1 .23 L-.55 .33",
  },
  1: {
    carrier:
      "M.65 0 C.3 -.22 -.45 -.22 -.6 0 C-.45 .22 .3 .22 .65 0 M-.7 -.48 H.1 M-.7 .48 H.1 M-.75 -.25 Q.3 -.32 .94 0 Q.3 .32 -.75 .25",
    tender: "M.48 0 C.3 -.3 -.3 -.3 -.48 0 C-.3 .3 .3 .3 .48 0 Z M.52 0 H.67",
    strike_craft:
      "M.65 -.45 Q.05 -.1 -.4 -.22 M.65 .45 Q.05 .1 -.4 .22 M.6 0 Q.4 -.1 .25 0 Q.4 .1 .6 0 Z",
    corvette:
      "M.85 0 Q.2 -.35 -.55 -.35 M.85 0 Q.2 .35 -.55 .35 M.45 0 Q.3 -.12 .15 0 Q.3 .12 .45 0 Z",
    cruiser:
      "M.8 0 Q.2 -.25 -.65 -.25 M.8 0 Q.2 .25 -.65 .25 M.4 0 Q.25 -.1 .1 0 Q.25 .1 .4 0 Z",
    battleship:
      "M.95 0 Q.2 -.45 -.8 -.4 M.95 0 Q.2 .45 -.8 .4 M0 0 Q-.15 -.14 -.3 0 Q-.15 .14 0 0 Z",
    dreadnought:
      "M.9 0 Q.2 -.3 -.8 -.35 M.9 0 Q.2 .3 -.8 .35 M0 0 Q-.15 -.14 -.3 0 Q-.15 .14 0 0 Z",
    missile_frigate:
      "M.9 0 Q.2 -.25 -.7 -.3 M.9 0 Q.2 .25 -.7 .3 M.7 0 Q.55 -.1 .4 0 Q.55 .1 .7 0 Z",
  },
};

export function ShipSilhouette({
  hullClass,
  team = 0,
  className = "w-6 h-6",
}: {
  hullClass: HullClass;
  team?: 0 | 1;
  className?: string;
}) {
  return (
    <svg viewBox="0 0 48 48" className={className} fill="none" stroke="currentColor">
      <g transform="translate(24 24) rotate(-90) scale(16)">
        <path
          d={HULL_PATHS[team][hullClass]}
          fill="currentColor"
          fillOpacity="0.18"
          strokeWidth="0.1"
        />
        <path d={DETAIL_PATHS[team][hullClass]} strokeWidth="0.06" />
      </g>
    </svg>
  );
}
