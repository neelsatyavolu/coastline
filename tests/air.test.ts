import { driftAir } from '../src/world/air/air';
import { atmosphere } from '../src/world/atmosphere';
import { describe, expect, it } from 'vitest';
import { projectSun } from '../src/render/sunScreen';
import { buildBird, type BirdMesh } from '../src/world/air/birds/birdGeometry';
import {
  GULL_CELL, PELICANS_PER_LINE, PELICAN_FAMILIES, emptyPose, gullFlock, gullPose, offshore, pelicanLine,
  pelicanPose, skeinIndex, skeinPose,
} from '../src/world/air/birds/flight';
import { FLIGHT_SECONDS, flushPose, perches } from '../src/world/air/birds/perches';
import { GULL, PELICAN, PERCHED_GULL } from '../src/world/air/birds/species';
import { cloudNoise, tiledNoise } from '../src/world/air/skyNoise';
import { skyDirection, trailFrame } from '../src/world/air/contrail';
import { coastShape, onBridge, SHOULDER, terrainHeight } from '../src/world/terrain';

describe('sun on screen', () => {
  // A 90 degree square perspective projection, column major.
  const projection = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
  const at = (x: number, y: number, z: number) => projectSun(x, y, z, projection, { u: 0, v: 0, strength: 0 });

  it('puts a sun dead ahead in the middle at full strength', () => {
    expect(at(0, 0, -1)).toEqual({ u: 0.5, v: 0.5, strength: 1 });
  });

  it('follows the sun towards the edge and fades it outside the frame', () => {
    expect(at(0.5, 0, -1).u).toBeCloseTo(0.75);
    const justOutside = at(1.2, 0, -1).strength;
    expect(justOutside).toBeGreaterThan(0);
    expect(justOutside).toBeLessThan(1);
    expect(at(3, 0, -1).strength).toBe(0);
  });

  it('ignores a sun behind the camera', () => {
    expect(at(0, 0, 1).strength).toBe(0);
  });
});

describe('cloud noise', () => {
  it('repeats without a seam', () => {
    for (const y of [0.3, 2.7, 6.1]) expect(tiledNoise(8.4, y, 8, 3)).toBeCloseTo(tiledNoise(0.4, y, 8, 3), 10);
  });

  it('fills a square RGBA texture with a useful range', () => {
    const data = cloudNoise(64);
    expect(data.length).toBe(64 * 64 * 4);
    const red = Array.from({ length: 64 * 64 }, (_, i) => data[i * 4]!);
    expect(Math.max(...red) - Math.min(...red)).toBeGreaterThan(100);
    expect(cloudNoise(16)).toEqual(cloudNoise(16));
  });
});

describe('contrail', () => {
  it('builds an orthonormal frame containing both ends', () => {
    const from = skyDirection(-60, 10);
    const to = skyDirection(30, 25);
    const { e1, e2, e3 } = trailFrame(from, to);
    expect(e1.dot(e2)).toBeCloseTo(0);
    expect(e1.dot(e3)).toBeCloseTo(0);
    expect(e2.length()).toBeCloseTo(1);
    expect(to.dot(e3)).toBeCloseTo(0);
  });
});

describe('bird meshes', () => {
  const sound = (mesh: BirdMesh): void => {
    expect(mesh.position.every(Number.isFinite)).toBe(true);
    expect(mesh.colour.length).toBe(mesh.position.length);
    expect(Math.max(...mesh.index)).toBeLessThan(mesh.position.length / 3);
  };

  it('are light and well formed', () => {
    for (const species of [GULL, PELICAN, PERCHED_GULL]) {
      const mesh = buildBird(species.shape);
      sound(mesh);
      expect(mesh.index.length / 3).toBeLessThan(220);
    }
  });

  it('keeps bodies inside the wing root so only wings flap', () => {
    for (const species of [GULL, PELICAN]) {
      for (const [, , halfWidth] of species.shape.body) expect(halfWidth).toBeLessThan(species.root * 1.5);
      expect(species.root + species.elbow).toBeLessThan(species.shape.wing.at(-1)![0]);
    }
  });
});

describe('flight', () => {
  it('is deterministic and keeps circling gulls above the ground', () => {
    let seen = 0;
    for (let cell = 0; cell < 80; cell++) {
      const flock = gullFlock(cell);
      expect(gullFlock(cell)).toEqual(flock);
      if (!flock) continue;
      expect(Math.abs(flock.s - (cell + 0.5) * GULL_CELL)).toBeLessThan(GULL_CELL / 2);
      for (const bird of flock.birds) {
        for (let time = 0; time < 40; time += 3.7) {
          const pose = gullPose(flock, bird, time, emptyPose());
          if (Math.abs(pose.u) < SHOULDER + 2) {
            expect(pose.y - terrainHeight(pose.s, pose.u), `cell ${cell} u ${pose.u}`).toBeGreaterThan(3);
          }
          expect(pose.beat).toBeGreaterThanOrEqual(0);
          expect(pose.beat).toBeLessThanOrEqual(1);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(500);
  });

  it('keeps skimming pelicans out over the water', () => {
    const family = PELICAN_FAMILIES.find((f) => !f.ridge)!;
    const pose = emptyPose();
    for (let time = 0; time < 600; time += 13) {
      const line = pelicanLine(family, 4000, time);
      for (let place = 0; place < PELICANS_PER_LINE; place++) {
        pelicanPose(family, line, place, time, pose);
        const { bluff, cliff } = coastShape(pose.s);
        expect(pose.u).toBeGreaterThan(SHOULDER + bluff + cliff);
        expect(pose.y).toBeGreaterThan(0.8);
      }
    }
  });

  it('moves a line smoothly and picks the one nearest to the car', () => {
    const family = PELICAN_FAMILIES[0]!;
    const a = pelicanPose(family, 3, 0, 10, emptyPose());
    const b = pelicanPose(family, 3, 0, 10.01, emptyPose());
    expect(Math.hypot(a.s - b.s, a.u - b.u, a.y - b.y)).toBeLessThan(0.6);
    const line = pelicanLine(family, a.s, 10);
    expect(line).toBe(3);
    expect(offshore(a.s)).toBeGreaterThan(SHOULDER);
    const far = skeinPose(skeinIndex(5000, 30), 4, 30, emptyPose());
    expect(far.u).toBeGreaterThan(150);
  });
});

describe('perched gulls', () => {
  const spots = Array.from({ length: 120 }, (_, cell) => perches(cell)).flat();

  it('stand on guardrail posts, never on a bridge', () => {
    expect(spots.length).toBeGreaterThan(40);
    for (const spot of spots) {
      expect(spot.s / 2.4).toBeCloseTo(Math.round(spot.s / 2.4), 6);
      expect(onBridge(spot.s)).toBe(false);
    }
  });

  it('take off from the post and leave towards the sea', () => {
    const spot = spots[0]!;
    const start = flushPose(spot, 0, emptyPose());
    expect(start.y).toBeCloseTo(spot.y, 5);
    expect(start.u).toBeCloseTo(spot.u, 5);
    const gone = flushPose(spot, FLIGHT_SECONDS, emptyPose());
    expect(gone.u).toBeGreaterThan(spot.u + 10);
    expect(gone.y).toBeGreaterThan(spot.y + 10);
  });
});

describe('air drift', () => {
  it('keeps fog banks and cloud shadows in place when the render origin jumps', () => {
    for (const shift of [atmosphere.uFogShift, atmosphere.uCloudShift]) {
      // A point on the sea 300 m down the road, before and after a 1920 m origin step.
      driftAir(50, 0);
      const before = -2220 + shift.value.y;
      driftAir(50, 1920);
      expect(-300 + shift.value.y).toBeCloseTo(before, 6);
    }
  });

  it('moves cloud shadows faster than the fog', () => {
    driftAir(10, 0);
    expect(atmosphere.uCloudShift.value.x).toBeGreaterThan(atmosphere.uFogShift.value.x * 2);
  });
});
