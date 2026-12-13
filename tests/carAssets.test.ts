import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { PATROL } from '../src/car/catalog/patrol';
import { rpmLabel } from '../src/car/dashScreen';
import {
  LIMITS, REQUIRED_NODES, WHEELS, apply, meshCentreInParent, originOf, readGlbJson, summariseGlb, type GlbSummary,
} from '../src/car/modelContract';
import { camberOf, cornerOf, smallestAxis } from '../src/car/modelGeometry';

const ROOT = path.resolve(import.meta.dirname, '..');
const built = (model: string): string => path.join(ROOT, 'public/assets', model);

describe.each([...CARS, PATROL].map((entry) => [entry.spec.id, entry] as const))('the %s model', (_id, { spec, look }) => {
  const file = built(look.model);
  let glb: GlbSummary;
  beforeAll(() => {
    glb = summariseGlb(new Uint8Array(readFileSync(file)));
  });
  const hub = (key: string): [number, number, number] => originOf(glb.node(`hub_${key}`)!);

  it('fits the size, triangle and draw call limits', () => {
    expect(statSync(file).size).toBeLessThanOrEqual(LIMITS.bytes);
    expect(glb.triangles).toBeLessThanOrEqual(LIMITS.triangles);
    expect(glb.draws).toBeLessThanOrEqual(LIMITS.draws);
  });

  it('has every node the game drives', () => {
    for (const name of REQUIRED_NODES) expect(glb.node(name), name).toBeDefined();
    for (const key of WHEELS) {
      const spin = glb.node(`spin_${key}`)!;
      expect(glb.nodes[spin.parent!]!.name, `spin_${key} hangs from its hub`).toBe(`hub_${key}`);
    }
  });

  it('is as long as the spec and stands on y = 0', () => {
    const length = glb.box.max[2] - glb.box.min[2];
    expect(Math.abs(length / (2 * spec.halfLength) - 1)).toBeLessThan(0.02);
    expect(Math.abs(glb.box.min[1])).toBeLessThan(0.02);
  });

  it('spins each wheel about its own hub', () => {
    for (const key of WHEELS) {
      const centre = meshCentreInParent(glb.node(`spin_${key}`)!);
      expect(centre, key).not.toBeNull();
      expect(Math.hypot(...centre!), key).toBeLessThan(0.03);
    }
  });

  it('puts the hubs where the spec has its axles', () => {
    const wheelbase = (hub('RL')[2] - hub('FL')[2] + hub('RR')[2] - hub('FR')[2]) / 2;
    expect(Math.abs(wheelbase - spec.wheelbase)).toBeLessThan(0.05);
    const track = (hub('FR')[0] - hub('FL')[0] + hub('RR')[0] - hub('RL')[0]) / 2;
    expect(Math.abs(track - spec.track)).toBeLessThan(0.05);
    // Front axle ahead of the centre of mass by toFront (forward is -z).
    expect(Math.abs((hub('FL')[2] + hub('FR')[2]) / 2 + spec.toFront)).toBeLessThan(0.06);
    for (const key of WHEELS) {
      const radius = Number(glb.node(`hub_${key}`)!.extras.radius);
      expect(Math.abs(radius - spec.wheelRadius), key).toBeLessThan(0.04);
      expect(Math.abs(hub(key)[1] - radius), `${key} hub height is its radius`).toBeLessThan(0.02);
    }
  });

  it('has a live display in front of the driver', () => {
    const screen = glb.nodes.indexOf(glb.node('screen')!);
    expect(screen).toBeGreaterThanOrEqual(0);
    // The screen and the unnamed children meshopt moves its meshes into.
    const parts = glb.nodes.filter((n, i) => i === screen || n.parent === screen);
    const xs = parts.flatMap((n) => (n.meshBox ? [n.meshBox.min, n.meshBox.max].map((c) => apply(n.world, c)[0]) : []));
    const eye = look.mounts.cockpit.eye[0];
    expect(Math.min(...xs), 'reaches the driver').toBeLessThan(eye + 0.08);
    expect(Math.max(...xs), 'reaches the driver').toBeGreaterThan(eye - 0.08);
  });

  it('carries the source credit', () => {
    expect(glb.assetExtras.license).toBe(look.credit.licence);
    expect(glb.assetExtras.title).toBe(look.credit.title);
    // The raw models are not in the repository; check them when they are here.
    const source = path.join(ROOT, 'assets-raw/cars', spec.id === '765lt' ? '765lt-v2.glb' : `${spec.id}.glb`);
    if (existsSync(source)) {
      const raw = readGlbJson(new Uint8Array(readFileSync(source)));
      // The supplied patrol GLB has no attribution block.
      expect(raw.asset?.extras?.license).toBe(spec.id === 'patrol' ? undefined : look.credit.licence);
    }
  });

  it('describes its look', () => {
    expect(look.paints.length).toBeGreaterThan(0);
    expect(look.materials.length).toBeGreaterThan(0);
    expect(look.chase.distance).toBeGreaterThan(spec.halfLength);
  });
});

describe('model geometry helpers', () => {
  /** A ring of points like a tyre tread: radius 0.34, width 0.3, axle along x, tilted by `camber`. */
  const tyre = (camber: number, side: 1 | -1): [number, number, number][] => {
    const points: [number, number, number][] = [];
    for (let i = 0; i < 64; i++) {
      for (const w of [-0.15, 0.15]) {
        const a = (i / 64) * Math.PI * 2;
        const [x, y, z] = [w, Math.cos(a) * 0.34, Math.sin(a) * 0.34];
        // Top leans in towards the car: rotate about the z axis.
        const t = side * camber;
        points.push([side + x * Math.cos(t) - y * Math.sin(t), 0.34 + x * Math.sin(t) + y * Math.cos(t), z]);
      }
    }
    return points;
  };

  it('finds a wheel axle as the thinnest direction', () => {
    const axis = smallestAxis(tyre(0, 1));
    expect(Math.abs(axis[0])).toBeCloseTo(1, 5);
  });

  it('measures camber as top-inward positive on both sides', () => {
    const angle = (2 * Math.PI) / 180;
    expect(camberOf(smallestAxis(tyre(angle, 1)), 1)).toBeCloseTo(angle, 4);
    expect(camberOf(smallestAxis(tyre(angle, -1)), -1)).toBeCloseTo(angle, 4);
    expect(camberOf(smallestAxis(tyre(-angle, -1)), -1)).toBeCloseTo(-angle, 4);
  });

  it('names corners in the game frame', () => {
    expect(cornerOf([-0.8, 0.3, -1.4])).toBe('FL');
    expect(cornerOf([0.8, 0.3, -1.4])).toBe('FR');
    expect(cornerOf([-0.8, 0.3, 1.2])).toBe('RL');
    expect(cornerOf([0.8, 0.3, 1.2])).toBe('RR');
  });
});

describe('dash screen', () => {
  it('prints revs in thousands of the car’s own rpm', () => {
    expect(rpmLabel(1, 7500)).toBe('7.5');
    expect(rpmLabel(0.5, 16000)).toBe('8');
    expect(rpmLabel(0.62, 20000)).toBe('12.4');
  });
});
