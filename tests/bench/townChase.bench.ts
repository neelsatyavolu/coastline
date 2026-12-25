/**
 * Headless town chases over many seeds, reporting how fast and how cleanly the suspect runs.
 * Run: npx vitest run --config tests/bench/vitest.config.mts town
 * Split: FIRST=1 SEEDS=8 and FIRST=9 SEEDS=8, each with -t light or -t busy.
 */
import { it, vi } from 'vitest';
import { PATROL } from '../../src/car/catalog/patrol';
import { SUPRA } from '../../src/car/catalog/supra';
import { speedOf } from '../../src/car/physics';
import { STEP } from '../../src/game/simulation';
import { createPursuit, rolling } from '../../src/patrol/pursuit';
import { asTraffic } from '../../src/patrol/roadside';
import { clearanceAt } from '../../src/patrol/town/ground';
import { createTownTraffic } from '../../src/patrol/town/traffic';
import { signalClock } from '../../src/patrol/town/signals';
import { report, tally } from './metrics';

vi.mock('../../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const SEEDS = Number(process.env.SEEDS ?? 12);
/** The first seed, so a long run can be split into ranges that run side by side. */
const FIRST = Number(process.env.FIRST ?? 1);
const SECONDS = Number(process.env.DURATION ?? 60);

it.each(['light', 'busy'] as const)('town chase, %s traffic', (level) => {
  const runs = [];
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    // Each run starts the lights afresh, so one seed's chase does not depend on the ones before it.
    signalClock.time = 0;
    const traffic = createTownTraffic(seed, level);
    const t = tally();
    const contact = traffic.contact.bind(traffic);
    traffic.contact = (car, spec, pit) => {
      const hit = contact(car, spec, pit);
      if (hit && spec === SUPRA.spec) t.contact(hit.impact);
      return hit;
    };
    const pursuit = createPursuit(traffic, { ...rolling(SUPRA.spec, 144, 44), x: 1.9 }, seed);
    for (let i = 0; i < SECONDS / STEP; i++) {
      const car = pursuit.suspect;
      // The cruiser trails the suspect, closing in from the 44 m start to 60 m behind.
      const back = 60;
      const cop = { ...rolling(PATROL.spec, 0, speedOf(car)), x: car.x - Math.sin(car.heading) * back,
        z: car.z + Math.cos(car.heading) * back, heading: car.heading };
      if (i % 3 === 0) traffic.others = [asTraffic(car)];
      traffic.step(cop, STEP, PATROL.spec);
      pursuit.step(cop, PATROL.spec, STEP, false);
      const tel = pursuit.telemetry;
      t.step(speedOf(pursuit.suspect), STEP, tel?.impact ?? 0, clearanceAt(pursuit.suspect.x, pursuit.suspect.z) < 0.5);
    }
    runs.push(t.done(seed, pursuit.wreckage));
  }
  report(`town ${level}`, runs);
});
