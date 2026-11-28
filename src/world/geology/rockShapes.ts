/** Fixed facts about each rock scan that placement needs without loading it. */
export const ROCK_IDS = ['ledge', 'blocks', 'slab', 'stack', 'platform', 'boulder'] as const;

export type RockId = (typeof ROCK_IDS)[number];

export interface RockShape {
  /** Cliff scans have a front, which is turned towards +Z. */
  readonly cliff: boolean;
  /** Colour multiplier that brings the scan to the coast's common stone colour. */
  readonly gain: readonly [number, number, number];
  /** Distance within which the detailed mesh is drawn, per metre of radius. */
  readonly detail: number;
}

export const ROCK_SHAPES: Record<RockId, RockShape> = {
  ledge: { cliff: true, gain: [2.65, 1.95, 1.5], detail: 15 },
  blocks: { cliff: true, gain: [1.65, 1.45, 1.2], detail: 15 },
  slab: { cliff: true, gain: [1.0, 0.95, 1.08], detail: 14 },
  stack: { cliff: false, gain: [2.2, 2.6, 3.5], detail: 26 },
  platform: { cliff: false, gain: [2.5, 2.9, 3.8], detail: 16 },
  boulder: { cliff: false, gain: [1.35, 1.7, 2.3], detail: 55 },
};
