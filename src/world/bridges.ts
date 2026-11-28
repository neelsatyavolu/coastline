/**
 * Where the creek bridges are. A leaf module, so the road's own shape (which
 * keeps its sharp bends clear of the bridges) can read it without a cycle.
 */
import { hash } from '../core/noise';

export const BRIDGE_SPACING = 2100;

export interface Bridge {
  readonly centre: number;
  readonly halfSpan: number;
}

/** The creek canyon crossed in a given stretch of road. */
export function bridgeInCell(cell: number): Bridge {
  return {
    centre: cell * BRIDGE_SPACING + 700 + hash(cell, 501) * 900,
    halfSpan: 38 + hash(cell, 502) * 30,
  };
}

/** Half the stretch, either side of a bridge's centre, that counts as the bridge. */
export const bridgeReach = (bridge: Bridge): number => bridge.halfSpan + 12;

export const onBridge = (s: number): boolean => {
  const bridge = bridgeInCell(Math.floor(s / BRIDGE_SPACING));
  return Math.abs(s - bridge.centre) < bridgeReach(bridge);
};
