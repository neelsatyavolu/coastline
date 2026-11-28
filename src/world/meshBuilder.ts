/** Accumulates simple hand-built geometry (rails, bridges) into typed arrays. */
import type { MeshData } from './chunkTypes';

export type Vec3 = readonly [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};

export class MeshBuilder {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly index: number[] = [];
  private readonly data: number[] = [];
  /** When set, supplies two numbers per vertex for the surface's shader. */
  mark: ((p: Vec3) => readonly [number, number]) | null = null;

  /** Flat quad; corners counter-clockwise when seen from the front. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
    const n = unit(cross(sub(b, a), sub(d, a)));
    const first = this.position.length / 3;
    for (const p of [a, b, c, d]) {
      this.position.push(...p);
      this.normal.push(...n);
      if (this.mark) this.data.push(...this.mark(p));
    }
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /**
   * Sweeps a cross-section along two matching rings of points, joining the
   * previous ring to the next one.
   */
  sweep(from: readonly Vec3[], to: readonly Vec3[], closed: boolean): void {
    const edges = closed ? from.length : from.length - 1;
    for (let i = 0; i < edges; i++) {
      const j = (i + 1) % from.length;
      this.quad(from[i]!, to[i]!, to[j]!, from[j]!);
    }
  }

  /**
   * Box between two heights over a footprint given as four ground corners; the
   * top may lean sideways in `x` and `z`.
   */
  prism(footprint: readonly [Vec3, Vec3, Vec3, Vec3], height: number, lean: readonly [number, number] = [0, 0]): void {
    const low = footprint;
    const high = footprint.map((p): Vec3 => [p[0] + lean[0], p[1] + height, p[2] + lean[1]]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(low[i]!, low[j]!, high[j]!, high[i]!);
    }
    this.quad(high[0]!, high[1]!, high[2]!, high[3]!);
  }

  /** Axis-aligned box centred on `x, z`, standing on `y`. */
  box(
    x: number, y: number, z: number, width: number, height: number, depth: number,
    lean?: readonly [number, number],
  ): void {
    const hw = width / 2;
    const hd = depth / 2;
    this.prism(
      [[x - hw, y, z + hd], [x + hw, y, z + hd], [x + hw, y, z - hd], [x - hw, y, z - hd]],
      height, lean,
    );
  }

  build(): MeshData | null {
    if (this.index.length === 0) return null;
    return {
      position: new Float32Array(this.position),
      normal: new Float32Array(this.normal),
      index: new Uint32Array(this.index),
      ...(this.data.length ? { data: new Float32Array(this.data) } : {}),
    };
  }
}
