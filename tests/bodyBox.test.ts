import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collideWithBarriers, type Pose } from '../src/car/barriers';
import { CARS, carById } from '../src/car/catalog';
import { bodyAhead } from '../src/car/catalog/types';
import { summariseGlb } from '../src/car/modelContract';
import { contactOffset } from '../src/car/sparks';
import { playerBox } from '../src/traffic/sim/collision';
import { barrierSea } from '../src/world/lanes';
import { lateralX, roadHeading } from '../src/world/road';

const ROOT = path.resolve(import.meta.dirname, '..');

describe.each(CARS.map((entry) => [entry.spec.id, entry] as const))('the %s collision box', (_id, { spec, look }) => {
  it('is centred on the drawn body', () => {
    const glb = summariseGlb(new Uint8Array(readFileSync(path.join(ROOT, 'public/assets', look.model))));
    const middle = (glb.box.min[2] + glb.box.max[2]) / 2;
    // The body's middle is at z = -bodyAhead (forward is -z).
    expect(Math.abs(middle + bodyAhead(spec))).toBeLessThan(0.06);
  });
});

describe('a collision box ahead of the centre of mass', () => {
  const plain = carById('gt3').spec;
  const ahead = { ...plain, bodyAhead: 0.3 };
  const s = 2400;

  /** A pose `forward` metres along its own heading. */
  const moved = (pose: Pose, forward: number): Pose => ({
    ...pose, x: pose.x + Math.sin(pose.heading) * forward, z: pose.z - Math.cos(pose.heading) * forward,
  });

  it('meets a barrier where the same box centred on the car would, moved forward', () => {
    for (const turn of [Math.PI / 2, -Math.PI / 2, 0.6, Math.PI - 0.6]) {
      const heading = roadHeading(s) + turn;
      for (const u of [barrierSea(s) - 2.9, barrierSea(s) - 2.5, barrierSea(s) - 2.2, barrierSea(s) - 1.5]) {
        const pose: Pose = { x: lateralX(s, u), z: -s, heading, vf: 5, vr: 0, yawRate: 0 };
        const start = moved(pose, 0.3);
        const shifted = collideWithBarriers(ahead, pose);
        const centred = collideWithBarriers(plain, start);
        const where = `turn ${turn}, u ${u}`;
        expect(shifted.impact, where).toBeCloseTo(centred.impact, 6);
        expect(shifted.pose.x - pose.x, where).toBeCloseTo(centred.pose.x - start.x, 6);
        expect(shifted.pose.z - pose.z, where).toBeCloseTo(centred.pose.z - start.z, 6);
        expect(shifted.pose.heading, where).toBeCloseTo(centred.pose.heading, 6);
        expect(shifted.pose.vf, where).toBeCloseTo(centred.pose.vf, 6);
      }
    }
  });

  it('is where traffic meets the player', () => {
    const car = { x: 10, z: -50, heading: 0.4 };
    const box = playerBox(ahead, car);
    expect(box.x).toBeCloseTo(10 + Math.sin(0.4) * 0.3, 9);
    expect(box.z).toBeCloseTo(-50 - Math.cos(0.4) * 0.3, 9);
  });

  it('puts sparks at the drawn nose and tail', () => {
    const car = { x: lateralX(s, 0), z: -s, heading: roadHeading(s), vf: 20 };
    const front = contactOffset(ahead, car, 30);
    const back = contactOffset(ahead, car, 10);
    const along = (p: { x: number; z: number }): number => p.x * Math.sin(car.heading) - p.z * Math.cos(car.heading);
    expect(along(front)).toBeCloseTo(plain.halfLength + 0.3, 6);
    expect(along(back)).toBeCloseTo(-plain.halfLength + 0.3, 6);
  });
});
