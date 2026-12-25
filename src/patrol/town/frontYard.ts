/** How far each house's front yard runs before the sidewalk, or the paved ring round a cul-de-sac's turning circle. */
import type { Lot, Town } from './layout';

/** The turning circle's asphalt, and the paving round it. */
export const CIRCLE = 13;
export const RING = 15.2;

export interface FrontYard {
  /** Metres from the front wall to the paving, straight out from a point `across` the house. */
  room(across: number): number;
  /** The same for a drive of this width, which overlaps the ring but never the asphalt. */
  drive(across: number, width: number): number;
  /** Whether that drive meets a turning circle, which has no kerb, rather than the street. */
  onCircle(across: number, width: number): boolean;
}

/** `front` is the yard's depth to a straight street's sidewalk. */
export function frontYard(t: Town, h: Lot, front: number): FrontYard {
  const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
  const ends = t.nodes.filter((n) => n.roads.length === 1 && Math.hypot(n.x - h.x, n.z - h.z) < 50);
  const reach = (across: number, radius: number): number => {
    let out = front;
    for (const end of ends) {
      const dx = end.x - (h.x + c * across + s * h.hd), dz = end.z - (h.z - s * across + c * h.hd);
      const ahead = dx * s + dz * c, aside = dx * c - dz * s;
      if (Math.abs(aside) >= radius) continue;
      const half = Math.sqrt(radius ** 2 - aside ** 2);
      if (ahead + half > 0) out = Math.min(out, ahead - half);
    }
    return Math.max(0, out);
  };
  const edges = (across: number, width: number, radius: number) =>
    [reach(across - width / 2, radius), reach(across, radius), reach(across + width / 2, radius)];
  return {
    room: (across) => reach(across, RING),
    drive: (across, width) => Math.min(Math.max(...edges(across, width, RING)), ...edges(across, width, CIRCLE + 0.1)),
    onCircle: (across, width) => Math.min(...edges(across, width, RING)) < front,
  };
}
