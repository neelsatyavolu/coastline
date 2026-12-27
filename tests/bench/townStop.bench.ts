/**
 * A suspect brought to a stop in busy town traffic, headless: who drives into the scene, who crowds it and who gets by.
 * Run: SEEDS=20 npx vitest run --config tests/bench/vitest.config.mts townStop
 * DETAIL=1 lists every contact, TRACE=seed prints the cars round that scene each second.
 */
import { it, vi } from 'vitest';
import { PATROL } from '../../src/car/catalog/patrol';
import { SUPRA } from '../../src/car/catalog/supra';
import { randomStream } from '../../src/core/noise';
import { STEP } from '../../src/game/simulation';
import { asTraffic } from '../../src/patrol/roadside';
import { PROFILES, town, type RoadClass } from '../../src/patrol/town/layout';
import { signalClock } from '../../src/patrol/town/signals';
import { carAt, onRoad } from '../../src/patrol/town/spots';
import { createTownTraffic } from '../../src/patrol/town/traffic';
import { overlap, playerBox, vehicleBox } from '../../src/traffic/sim/collision';

vi.mock('../../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const SEEDS = Number(process.env.SEEDS ?? 16);
const FIRST = Number(process.env.FIRST ?? 1);
const TRACE = Number(process.env.TRACE ?? 0);
const LEVEL = (process.env.LEVEL ?? 'busy') as 'busy' | 'light';
/** Seconds the chase takes to come to rest, and that it then stands there. */
const STOPPING = 3;
const STANDING = Number(process.env.STANDING ?? 45);
const { spec } = PATROL;

it.each(['highway', 'arterial', 'local', 'junction'] as const)('%s', (where) => {
  let scenes = 0, suspectHit = 0, copHit = 0, hard = 0, crowd = 0, passed = 0, clipped = 0, ticks = 0, wrecked = 0, stood = 0;
  const lines: string[] = [];
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    signalClock.time = 0;
    const random = randomStream(seed * 101);
    const cls: RoadClass = where === 'junction' ? (random() < 0.5 ? 'highway' : 'arterial') : where;
    const roads = town().roads.filter((r) => r.cls === cls && r.path.length > 150 && Math.hypot(r.path.points[0]!, r.path.points[1]!) < 1500);
    const road = roads[Math.floor(random() * roads.length)]!;
    const lanes = PROFILES[cls].lanes;
    const offset = lanes[Math.floor(random() * lanes.length)]! + (random() - 0.5) * 2.4;
    const dir = random() < 0.5 ? 1 : -1;
    const along = where === 'junction' ? road.path.length - 4 - random() * 10 : 90 + random() * (road.path.length - 130);
    const s = dir > 0 ? along : road.path.length - along;
    const askew = (random() - 0.5) * 2 * Math.PI * 0.6;
    const traffic = createTownTraffic(seed, LEVEL);
    const touched = new Set<string>();
    const ahead = new Set<number>(), through = new Set<number>();
    const speed = 28;
    for (let i = 0; i < (STOPPING + STANDING) / STEP; i++) {
      const t = Math.min(STOPPING, i * STEP), left = STOPPING - t;
      const back = (speed * left * left) / (2 * STOPPING), v = (speed * left) / STOPPING;
      const at = (d: number, side: number) => carAt(spec, onRoad(road, Math.max(2, Math.min(road.path.length - 2, s - dir * d)), dir, side));
      const turned = askew * Math.max(0, 1 - left / 1.2);
      const a = at(back, offset), b = at(back + 9 + left * 6, offset - 1.2);
      const suspect = { ...a, vf: v, heading: a.heading + turned };
      const cop = { ...b, vf: v, heading: b.heading + turned * 0.2 };
      traffic.fleeing = left > 0 ? suspect : null;
      traffic.others = [asTraffic(suspect)];
      const note = (who: string, hit: ReturnType<typeof traffic.contact>) => {
        for (const c of hit?.contacts ?? []) {
          const key = `${who}${c.id}`;
          if (touched.has(key)) continue;
          touched.add(key);
          if (left > 0) continue;
          if (who === 'suspect') suspectHit++; else copHit++;
          if (c.closing > 4) hard++;
          lines.push(`  seed ${seed} t${(i * STEP).toFixed(1)} ${who} hit at ${c.closing.toFixed(1)} by ${c.id}, askew ${(askew * 57).toFixed(0)}`);
        }
      };
      note('cop', traffic.step(cop, STEP, spec));
      note('suspect', traffic.contact(suspect, SUPRA.spec));
      if (left > 0 || i % 60 !== 0) continue;
      ticks++;
      const near = traffic.vehicles.filter((c) => Math.hypot(c.u - suspect.x, -c.s - suspect.z) < 60);
      crowd += near.filter((c) => c.v < 1 && Math.hypot(c.u - suspect.x, -c.s - suspect.z) < 14).length;
      stood += near.filter((c) => c.v < 1).length;
      const sin = Math.sin(a.heading), cos = Math.cos(a.heading);
      for (const c of near) {
        const along2 = (c.u - suspect.x) * sin - (-c.s - suspect.z) * cos;
        const way = Math.sin(c.yaw) * sin + Math.cos(c.yaw) * cos;
        if (way < 0.7) continue;
        if (along2 < -8) ahead.add(c.id);
        else if (along2 > 8 && ahead.has(c.id)) through.add(c.id);
      }
      for (let m = 0; m < near.length; m++) for (let n = m + 1; n < near.length; n++) {
        if (!overlap(vehicleBox(near[m]!), vehicleBox(near[n]!))) continue;
        clipped++;
        const [p, q] = [near[m]!, near[n]!];
        const pair = `clip${Math.min(p.id, q.id)}-${Math.max(p.id, q.id)}`;
        if (!touched.has(pair)) { touched.add(pair); lines.push(`  seed ${seed} t${(i * STEP).toFixed(1)} clip lanes ${p.lane}/${q.lane} v ${p.v.toFixed(1)}/${q.v.toFixed(1)} turned ${((p.yaw - q.yaw) * 57).toFixed(0)} apart ${Math.hypot(p.u - q.u, p.s - q.s).toFixed(1)} stun ${p.stun}/${q.stun}`); }
      }
      if (seed === TRACE && i % 120 === 0) {
        console.log(`t${(i * STEP).toFixed(0)} askew ${(askew * 57).toFixed(0)} off ${offset.toFixed(1)}: ${near.map((c) => {
          const dx = c.u - suspect.x, dz = -c.s - suspect.z;
          return `${c.id}@${(dx * sin - dz * cos).toFixed(0)},${(dx * cos + dz * sin).toFixed(1)}v${c.v.toFixed(0)}${overlap(playerBox(SUPRA.spec, suspect), vehicleBox(c)) ? '!' : ''}`;
        }).join(' ')}`);
      }
    }
    scenes++;
    passed += through.size;
    wrecked += traffic.vehicles.filter((v) => v.stun > 0).length;
  }
  console.log(`${where.padEnd(9)} per scene: suspect hit ${(suspectHit / scenes).toFixed(2)}, cruiser hit ${(copHit / scenes).toFixed(2)}, hard ${(hard / scenes).toFixed(2)}, wrecks ${(wrecked / scenes).toFixed(2)} | stopped within 14 m ${(crowd / ticks).toFixed(2)}, within 60 m ${(stood / ticks).toFixed(1)} | got by ${(passed / scenes).toFixed(1)} | driving through each other ${(clipped / ticks).toFixed(3)}`);
  if (process.env.DETAIL) console.log(lines.join('\n'));
});
