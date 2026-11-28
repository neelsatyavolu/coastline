/**
 * Pure geometry used by the car asset pipeline (which imports this file from
 * Node) and the car lab. No imports, so Node can load it by stripping types.
 */

type Vec3 = [number, number, number];
export type Corner = 'FL' | 'FR' | 'RL' | 'RR';

/** Corner of a point in the game frame (+X right, -Z forward) around the car's middle. */
export function cornerOf([x, , z]: readonly number[], middleZ = 0): Corner {
  return `${z! < middleZ ? 'F' : 'R'}${x! < 0 ? 'L' : 'R'}` as Corner;
}

/** Covariance of a point cloud about its mean. */
function covariance(points: readonly (readonly number[])[]): number[][] {
  const mean = [0, 0, 0];
  for (const p of points) for (let a = 0; a < 3; a++) mean[a]! += p[a]! / points.length;
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i]![j]! += (p[i]! - mean[i]!) * (p[j]! - mean[j]!);
  }
  return c;
}

/** Eigenvalues and eigenvectors of a symmetric 3x3 matrix by Jacobi rotations. */
function eigen(input: number[][]): { values: number[]; vectors: Vec3[] } {
  const a = input.map((row) => [...row]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) off += a[i]![j]! ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p]![q]!) < 1e-30) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k]![p]!;
          const akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p]![k]!;
          const aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k]![p]!;
          const vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return {
    values: [a[0]![0]!, a[1]![1]!, a[2]![2]!],
    vectors: [0, 1, 2].map((i) => [v[0]![i]!, v[1]![i]!, v[2]![i]!] as Vec3),
  };
}

/** Unit direction in which a point cloud is thinnest: a wheel's axle, a steering column. */
export function smallestAxis(points: readonly (readonly number[])[]): Vec3 {
  const { values, vectors } = eigen(covariance(points));
  const i = values.indexOf(Math.min(...values));
  return vectors[i]!;
}

/**
 * Camber in radians from a wheel's axle direction (game frame), positive when the
 * top of the wheel leans in towards the car. `side` is +1 for a right wheel, -1 for a left.
 */
export function camberOf(axle: readonly number[], side: 1 | -1): number {
  const out = Math.sign(axle[0]! * side) || 1;
  return Math.atan2(axle[1]! * out, Math.abs(axle[0]!));
}
