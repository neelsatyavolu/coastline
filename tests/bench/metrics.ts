/** Per-run chase statistics for the benchmarks. */
const MPH = 0.44704;

export interface Run {
  seed: number; mean: number; slow: number; stops: number; contacts: number; damaging: number;
  walls: number; wreckage: number; extra?: Record<string, number>;
}

export function tally() {
  let time = 0, sum = 0, slow = 0, stops = 0, still = 0, contacts = 0, damaging = 0, walls = 0, offroad = 0;
  let lastHit = -9;
  const extra: Record<string, number> = {};
  return {
    extra,
    step(speed: number, dt: number, wall: number, off = false) {
      time += dt;
      if (time < 3) return;
      sum += speed * dt;
      if (speed < 15) slow += dt;
      if (off) offroad += dt;
      if (speed < 3) {
        still += dt;
        if (still - dt < 0.5 && still >= 0.5) stops++;
      } else still = 0;
      if (wall > 3) walls++;
    },
    contact(impact: number) {
      // One collision often spans several steps.
      if (time - lastHit > 0.5 && impact > 3) {
        contacts++;
        if (impact > 10) damaging++;
      }
      if (impact > 3) lastHit = time;
    },
    done(seed: number, wreckage: number): Run {
      const t = Math.max(1, time - 3);
      return { seed, mean: sum / t / MPH, slow: slow / t, stops, contacts, damaging, walls, wreckage, extra: { ...extra, offroad } };
    },
  };
}

export function report(name: string, runs: Run[]) {
  const n = runs.length;
  const avg = (f: (r: Run) => number) => runs.reduce((a, r) => a + f(r), 0) / n;
  const lines = runs.map((r) => `  seed ${String(r.seed).padStart(2)}  ${r.mean.toFixed(0).padStart(3)} mph  slow ${(r.slow * 100).toFixed(0).padStart(3)}%  stops ${r.stops}  contacts ${r.contacts} (${r.damaging} dmg)  walls ${r.walls}  wreck ${r.wreckage.toFixed(2)}`
    + (r.extra ? '  ' + Object.entries(r.extra).map(([k, v]) => `${k} ${+v.toFixed(2)}`).join(' ') : ''));
  const summary = `${name}: mean ${avg((r) => r.mean).toFixed(1)} mph, slow ${(avg((r) => r.slow) * 100).toFixed(1)}%, `
    + `stops ${avg((r) => r.stops).toFixed(2)}/run, contacts ${avg((r) => r.contacts).toFixed(2)}/run `
    + `(${avg((r) => r.damaging).toFixed(2)} dmg), walls ${avg((r) => r.walls).toFixed(2)}/run, wrecked ${runs.filter((r) => r.wreckage > 0.5).length}/${n}`;
  console.log([summary, ...(process.env.DETAIL ? lines : [])].join('\n'));
}
