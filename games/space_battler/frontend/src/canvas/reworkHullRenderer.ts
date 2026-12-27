// Dedicated procedural hull silhouettes for Phase 1 rework ships.
// All coordinates are local to the ship frame oriented along +X (bow right, stern left).

import type { HullModelId, ShipState } from "../types/combat";
import { drawAlienMonolithGiant } from "./alienGiantHull";
import { drawTorpedoBomberHull } from "./bomberHull";
import { drawCarrierHull } from "./carrierHull";
import { drawCorvetteHull } from "./corvetteHull";
import { drawCruiserHull } from "./cruiserHull";
import { drawFrigateHull } from "./frigateHull";
import { drawHumanOberegGiant } from "./humanGiantHull";
import { drawMosquitoHull } from "./mosquitoHull";
import { drawTenderHull } from "./tenderHull";

export function drawReworkHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  hullModel: HullModelId,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  ctx.save();
  switch (hullModel) {
    case "human_obereg_giant":
      drawHumanOberegGiant(ctx, ship.size, primaryColor, darkColor, accentColor);
      break;
    case "alien_monolith_giant":
      drawAlienMonolithGiant(ctx, ship.size, primaryColor, darkColor, accentColor);
      break;
    case "mosquito":
      drawMosquitoHull(ctx, ship, primaryColor, darkColor, accentColor);
      break;
    case "torpedo_bomber":
      drawTorpedoBomberHull(ctx, ship, primaryColor, darkColor, accentColor);
      break;
    case "corvette":
      drawCorvetteHull(ctx, ship);
      break;
    case "frigate":
      drawFrigateHull(ctx, ship);
      break;
    case "cruiser":
      drawCruiserHull(ctx, ship);
      break;
    case "carrier":
      drawCarrierHull(ctx, ship);
      break;
    case "tender":
      drawTenderHull(ctx, ship);
      break;
  }
  ctx.restore();
}
