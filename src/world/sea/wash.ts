/** The shape of the sheet of water that climbs the rocks. */

/** Heights above the sea the wash is draped between, highest (most inland) first. */
export const WASH_LEVELS = [4.4, 3.1, 2.1, 1.3, 0.65, 0.12, -0.55] as const;
/** Lifts the sheet clear of the rock. */
const LIFT = 0.12;
const PUSH = 0.3;

export interface FacePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Where the cliff face (listed from inland to offshore) first reaches each wash
 * height, walking in from the sea.
 */
export function washProfile(face: readonly FacePoint[]): FacePoint[] {
  return WASH_LEVELS.map((level) => {
    for (let i = face.length - 1; i > 0; i--) {
      const low = face[i]!;
      const high = face[i - 1]!;
      if (high.y < level) continue;
      const t = Math.max(0, Math.min(1, (level - low.y) / (high.y - low.y || 1)));
      return { x: low.x + (high.x - low.x) * t + PUSH, y: Math.max(level, low.y) + LIFT };
    }
    const top = face[0]!;
    return { x: top.x + PUSH, y: top.y + LIFT };
  });
}

