/** Sun visibility sampled once per small patch of ground. */
import { sunVisibility, type SunDirection } from '../sunShadow';

const CELL = 3.5;

export function cachedSun(sun: SunDirection): (x: number, y: number, s: number, u: number) => number {
  const seen = new Map<string, number>();
  return (x, y, s, u) => {
    const key = `${Math.round(s / CELL)},${Math.round(u / CELL)}`;
    let value = seen.get(key);
    if (value === undefined) seen.set(key, (value = sunVisibility(x, y, -s, sun)));
    return value;
  };
}
