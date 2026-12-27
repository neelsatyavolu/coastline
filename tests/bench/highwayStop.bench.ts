/**
 * A suspect brought to a stop on the highway patrol's road, headless: who drives into the scene and who gets by.
 * Run: SEEDS=16 npx vitest run --config tests/bench/vitest.config.mts highwayStop
 * DETAIL=1 lists every contact.
 */
import { it } from 'vitest';
import { PATROL } from '../../src/car/catalog/patrol';
import { SUPRA } from '../../src/car/catalog/supra';
import { spawn } from '../../src/car/physics';
import { randomStream } from '../../src/core/noise';
import { STEP } from '../../src/game/simulation';
import { PATROL_START } from '../../src/patrol/pursuit';
import { asTraffic } from '../../src/patrol/roadside';
import { createTraffic } from '../../src/traffic/sim/traffic';

const SEEDS = Number(process.env.SEEDS ?? 16);
const FIRST = Number(process.env.FIRST ?? 1);
const STOPPING = 4;
const STANDING = Number(process.env.STANDING ?? 45);

it.each(['light', 'busy'] as const)('%s', (level) => {
  let suspectHit = 0, copHit = 0, hard = 0, passed = 0, held = 0, ticks = 0;
  const lines: string[] = [];
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    const random = randomStream(seed * 101);
    const traffic = createTraffic(() => true, seed, level);
    const s = PATROL_START + 400 + random() * 3000, u = 0.6 + random() * 11, askew = (random() - 0.5) * 2.4;
    const touched = new Set<string>(), behind = new Set<number>();
    for (let i = 0; i < (STOPPING + STANDING) / STEP; i++) {
      const left = STOPPING - Math.min(STOPPING, i * STEP), v = 35 * left / STOPPING;
      const place = (d: number, side: number, turned: number) => {
        const at = spawn(s - d, side);
        return { ...at, heading: at.heading + turned, vf: v };
      };
      const back = 35 * left * left / (2 * STOPPING), turned = askew * Math.max(0, 1 - left / 1.2);
      const suspect = place(back, u, turned), cop = place(back + 9 + left * 6, u - 1, turned * 0.2);
      traffic.fleeing = left > 0 ? suspect : null;
      traffic.others = [asTraffic(suspect)];
      const note = (who: string, hit: ReturnType<typeof traffic.contact>) => {
        for (const c of hit?.contacts ?? []) {
          if (touched.has(who + c.id)) continue;
          touched.add(who + c.id);
          if (left > 0) continue;
          if (who === 'suspect') suspectHit++; else copHit++;
          if (c.closing > 4) hard++;
          const o = traffic.vehicles.find((x) => x.id === c.id);
          lines.push(`  seed ${seed} t${(i * STEP).toFixed(1)} ${who} hit at ${c.closing.toFixed(1)} by ${c.id} dir ${o?.dir} u ${o?.u.toFixed(1)}, scene u ${u.toFixed(1)} askew ${(askew * 57).toFixed(0)}`);
        }
      };
      note('cruiser', traffic.step(cop, STEP, PATROL.spec));
      note('suspect', traffic.contact(suspect, SUPRA.spec));
      if (left > 0 || i % 60) continue;
      ticks++;
      for (const o of traffic.vehicles) {
        if (o.s < s - 20 && o.s > s - 150) { behind.add(o.id); if (o.v < 1) held++; }
        else if (o.s > s + 10 && behind.delete(o.id)) passed++;
      }
    }
  }
  console.log(`${level.padEnd(6)} per scene: suspect hit ${(suspectHit / SEEDS).toFixed(2)}, cruiser hit ${(copHit / SEEDS).toFixed(2)}, hard ${(hard / SEEDS).toFixed(2)} | got by ${(passed / SEEDS).toFixed(1)} | standing behind it ${(held / ticks).toFixed(2)}`);
  if (process.env.DETAIL) console.log(lines.join('\n'));
});
