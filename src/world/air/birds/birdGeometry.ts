/**
 * Low-polygon seabirds as plain arrays: a lofted body and cambered wings. The
 * head points to -Z, wings lie along X and flap in the vertex shader.
 */
export type Rgb = readonly [number, number, number];

export interface BirdMesh {
  readonly position: Float32Array;
  readonly colour: Float32Array;
  readonly index: Uint16Array;
}

/** A cross section of the body: position along it, height, half width, half height. */
export type Ring = readonly [z: number, y: number, rx: number, ry: number, colour: Rgb];
/** A wing station: span position, leading and trailing edge, height. */
export type Rib = readonly [x: number, lead: number, trail: number, y: number, colour: Rgb];

export interface BirdShape {
  readonly body: readonly Ring[];
  readonly wing: readonly Rib[];
  /** Extra flat triangles such as the tail, as corner triples. */
  readonly fins: ReadonlyArray<{ readonly corners: readonly [Rgb, Rgb, Rgb]; readonly colour: Rgb }>;
}

const SIDES = 8;

export function buildBird(shape: BirdShape): BirdMesh {
  const position: number[] = [];
  const colour: number[] = [];
  const index: number[] = [];
  const vertex = (x: number, y: number, z: number, c: Rgb): number => {
    position.push(x, y, z);
    colour.push(...c);
    return position.length / 3 - 1;
  };

  const rings = shape.body.map(([z, y, rx, ry, c]) =>
    Array.from({ length: SIDES }, (_, i) => {
      const angle = (i / SIDES) * Math.PI * 2 + Math.PI / 2;
      return vertex(Math.cos(angle) * rx, y + Math.sin(angle) * ry, z, c);
    }));
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let i = 0; i < SIDES; i++) {
      const a = rings[r]![i]!;
      const b = rings[r]![(i + 1) % SIDES]!;
      const c = rings[r + 1]![(i + 1) % SIDES]!;
      const d = rings[r + 1]![i]!;
      index.push(a, b, c, a, c, d);
    }
  }

  for (const side of shape.wing.length ? [1, -1] : []) {
    // Leading edge, a raised mid chord for camber, and the trailing edge.
    const ribs = shape.wing.map(([x, lead, trail, y, c]) => {
      const camber = (trail - lead) * 0.09;
      return [
        vertex(x * side, y, lead, c),
        vertex(x * side, y + camber, lead + (trail - lead) * 0.38, c),
        vertex(x * side, y, trail, c),
      ] as const;
    });
    for (let r = 0; r + 1 < ribs.length; r++) {
      for (let k = 0; k < 2; k++) {
        const front = ribs[r]![k]!;
        const back = ribs[r]![k + 1]!;
        const outFront = ribs[r + 1]![k]!;
        const outBack = ribs[r + 1]![k + 1]!;
        // Wound so that the upper surface is the front face on both wings.
        if (side > 0) index.push(back, outBack, outFront, back, outFront, front);
        else index.push(back, outFront, outBack, back, front, outFront);
      }
    }
  }

  for (const fin of shape.fins) {
    const [a, b, c] = fin.corners.map((p) => vertex(p[0], p[1], p[2], fin.colour));
    index.push(a!, b!, c!);
  }

  return {
    position: new Float32Array(position), colour: new Float32Array(colour), index: new Uint16Array(index),
  };
}
