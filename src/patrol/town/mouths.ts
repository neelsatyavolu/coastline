/** Which driveways a point is near, looked up in a grid since a town has thousands of them. */
const CELL = 8;

export type Mouths = readonly (readonly [number, number])[];

/** Whether a point is within `reach` of a driveway's mouth along both axes. */
export function mouthFinder(mouths: Mouths): (x: number, z: number, reach: number) => boolean {
  const cells = new Map<number, (readonly [number, number])[]>();
  const keyOf = (i: number, j: number) => (i + 4096) * 8192 + j + 4096;
  for (const mouth of mouths) {
    const key = keyOf(Math.floor(mouth[0] / CELL), Math.floor(mouth[1] / CELL));
    const list = cells.get(key);
    if (list) list.push(mouth);
    else cells.set(key, [mouth]);
  }
  return (x, z, reach) => {
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
      for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
        if (cells.get(keyOf(i, j))?.some(([mx, mz]) => Math.abs(mx - x) < reach && Math.abs(mz - z) < reach)) return true;
      }
    }
    return false;
  };
}
