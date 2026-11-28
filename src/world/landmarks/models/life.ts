/** Signs of life: parked cars, people, washing, flags and sheds. All merge into their site. */
import * as THREE from 'three';
import type { Kit, Point } from '../kit';
import { Layer, S, type Surface } from '../surfaces';
import { door, gableRoof, windowPane } from './parts';
import { wheel } from './vehicle';

/** One cross-section of a car body: position along it, floor, top and half width. */
type Rib = readonly [z: number, low: number, high: number, half: number];

/** A smooth shell through rounded cross-sections, closed at both ends. */
function shell(ribs: readonly Rib[], sides = 16): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  const squared = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), 0.45);
  for (const [z, low, high, half] of ribs) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const y = squared(Math.sin(a));
      // The sides lean in towards the roof.
      const lean = 1 - 0.1 * Math.max(0, y);
      position.push(squared(Math.cos(a)) * half * lean, (low + high) / 2 + y * (high - low) / 2, z);
    }
  }
  for (let r = 0; r + 1 < ribs.length; r++) {
    for (let i = 0; i < sides; i++) {
      const a = r * sides + i;
      const b = r * sides + ((i + 1) % sides);
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  for (const [r, flip] of [[0, true], [ribs.length - 1, false]] as const) {
    for (let i = 1; i + 1 < sides; i++) {
      const [a, b, c] = [r * sides, r * sides + i, r * sides + i + 1];
      index.push(a, flip ? c : b, flip ? b : c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Car windows at dusk: dark, with a hard glint. */
const TINTED: Surface = { ...S.glass, colour: 0x28343c, metalness: 0.75, roughness: 0.08 };

const lacquer = (colour: Surface): Surface => ({ ...colour, layer: Layer.plain, roughness: 0.24, metalness: 0.45 });

/** A parked estate or pickup, nose towards +Z before turning. */
export function car(kit: Kit, at: Point, yaw: number, body: 'wagon' | 'pickup', colour: Surface): void {
  const paint = lacquer(colour);
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    kit.add(shell([
      [-2.28, 0.52, 0.92, 0.72], [-2.16, 0.4, 1.02, 0.88], [-1.2, 0.36, 1.06, 0.93], [0.2, 0.36, 1.04, 0.93],
      [1.15, 0.36, 1.0, 0.93], [1.95, 0.4, 0.88, 0.89], [2.28, 0.48, 0.72, 0.72],
    ]), paint);
    const rear = body === 'wagon' ? -2.05 : -0.55;
    kit.add(shell([
      [rear, 0.98, 1.1, 0.8], [rear + 0.24, 0.98, 1.54, 0.82], [0.3, 0.98, 1.55, 0.83], [1.2, 0.95, 1.04, 0.82],
    ]), TINTED);
    kit.add(shell([
      [rear + 0.18, 1.48, 1.6, 0.76], [rear + 0.5, 1.5, 1.65, 0.77], [0.05, 1.5, 1.64, 0.77], [0.44, 1.46, 1.56, 0.72],
    ]), paint);
    // Pillars lean with the glass, just proud of it.
    for (const x of [-0.775, 0.775]) {
      for (const z of body === 'wagon' ? [-1.1, -0.25] : [-0.22]) kit.bar(paint, [x * 1.04, 1.02, z], [x * 0.96, 1.54, z], 0.04, 5);
      kit.bar(paint, [x * 1.02, 1.03, 1.18], [x * 0.95, 1.55, 0.34], 0.038, 5);
    }
    if (body === 'pickup') {
      kit.box(S.charcoal, [1.55, 0.03, 1.45], [0, 1.05, -1.4]);
      for (const x of [-0.8, 0.8]) kit.bar(paint, [x, 1.14, -2.12], [x, 1.14, -0.68], 0.1, 8);
      kit.bar(paint, [-0.8, 1.14, -2.12], [0.8, 1.14, -2.12], 0.1, 8);
    }
    for (const side of [-1, 1]) {
      for (const z of [-1.42, 1.45]) {
        // A dark arch, then the wheel standing barely proud of the body.
        kit.add(new THREE.CylinderGeometry(0.435, 0.435, 0.26, 18), S.black, { at: [side * 0.815, 0.39, z], turn: [0, 0, Math.PI / 2] });
        wheel(kit, [side * 0.815, 0.37, z], 0.37);
      }
    }
    kit.box(S.charcoal, [1.7, 0.18, 0.1], [0, 0.42, 2.24]);
    kit.box(S.charcoal, [1.7, 0.18, 0.1], [0, 0.42, -2.26]);
    kit.fine(() => {
      for (const x of [-0.56, 0.56]) {
        kit.ball(S.chrome, [0.17, 0.08, 0.05], [x, 0.7, 2.27]);
        kit.box(S.redDark, [0.3, 0.14, 0.05], [x * 1.1, 0.76, -2.29]);
        kit.box(paint, [0.2, 0.12, 0.09], [x * 1.85, 1.08, 0.95]);
      }
      kit.box(S.cream, [0.5, 0.14, 0.02], [0, 0.6, -2.31]);
    });
  });
}

const cloth = (colour: number): Surface => ({ ...S.khaki, colour, layer: Layer.plaster, tile: 0.3, roughness: 0.95 });
const SHIRTS = [cloth(0xb23a2a), cloth(0x2f5d7c), cloth(0xd8cdb4), cloth(0x39543a), cloth(0xd0952f), cloth(0x35333a)];
const SKIN = [cloth(0xc58c6a), cloth(0x8a5a3c), cloth(0xe0ab88)];
const HAIR = [cloth(0x2a1a10), cloth(0x14100e), cloth(0x8a6432)];

/** A torso narrower at the waist, fuller at the chest, a little flatter front to back. */
function torso(): THREE.BufferGeometry {
  const profile: ReadonlyArray<readonly [number, number]> = [
    [0.001, 0], [0.15, 0.02], [0.142, 0.12], [0.138, 0.22], [0.165, 0.34], [0.185, 0.44], [0.178, 0.51], [0.13, 0.57],
    [0.06, 0.605], [0.001, 0.61],
  ];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 18);
  geometry.scale(1, 1, 0.72);
  geometry.computeVertexNormals();
  return geometry;
}

/** A figure about 1.75 m tall, standing or sitting on something 0.45 m high, facing +Z. */
export function person(kit: Kit, at: Point, yaw: number, look: number, pose: 'stand' | 'sit' | 'point' = 'stand'): void {
  const shirt = SHIRTS[look % SHIRTS.length]!;
  const trousers = SHIRTS[(look * 5 + 5) % 2 === 0 ? 5 : 1]!;
  const skin = SKIN[look % SKIN.length]!;
  const hair = HAIR[(look * 7) % HAIR.length]!;
  const sit = pose === 'sit';
  const hip = sit ? 0.54 : 0.9;
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    kit.fine(() => {
      for (const side of [-1, 1]) {
        const x = side * 0.1;
        const knee: Point = sit ? [x * 1.2, 0.54, 0.42] : [x * 1.15, 0.48, side * 0.03];
        const foot: Point = [x * 1.25, 0.07, sit ? 0.5 : side * 0.07];
        kit.bar(trousers, [x, hip, 0], knee, 0.09, 12, 0.065);
        kit.ball(trousers, [0.066, 0.066, 0.066], knee, undefined, 2);
        kit.bar(trousers, knee, foot, 0.065, 12, 0.048);
        kit.ball(S.charcoal, [0.065, 0.05, 0.13], [foot[0], 0.05, foot[2] + 0.05], undefined, 2);
        const shoulder: Point = [side * 0.21, hip + 0.52, 0];
        const raised = pose === 'point' && side > 0;
        const elbow: Point = raised ? [0.34, hip + 0.5, 0.24] : [side * 0.28, hip + 0.24, sit ? 0.12 : -0.01];
        const hand: Point = raised ? [0.4, hip + 0.62, 0.5] : [side * (sit ? 0.14 : 0.28), hip + (sit ? 0.1 : -0.04), sit ? 0.32 : 0.05];
        kit.ball(shirt, [0.088, 0.088, 0.088], shoulder, undefined, 2);
        kit.bar(shirt, shoulder, elbow, 0.062, 10, 0.048);
        kit.ball(shirt, [0.049, 0.049, 0.049], elbow, undefined, 2);
        kit.bar(skin, elbow, hand, 0.042, 10, 0.03);
        kit.ball(skin, [0.036, 0.05, 0.036], hand, undefined, 2);
      }
      kit.ball(trousers, [0.17, 0.12, 0.12], [0, hip + 0.02, 0], undefined, 2);
    });
    // Figures are too small to matter in the distance.
    kit.fine(() => {
      // Waist, chest and the slope of the shoulders, slightly flattened front to back.
      kit.group({ at: [0, hip + 0.02, 0] }, () => {
        kit.add(torso(), shirt);
      });
      kit.post(skin, 0.047, 0.11, [0, hip + 0.59, 0], 12);
      kit.ball(skin, [0.098, 0.125, 0.112], [0, hip + 0.78, 0.01], undefined, 3);
      kit.ball(skin, [0.03, 0.035, 0.04], [0, hip + 0.76, 0.115], undefined, 2);
      kit.ball(hair, [0.108, 0.1, 0.12], [0, hip + 0.83, -0.015], [-0.25, 0, 0], 3);
    });
  });
}

/** A hanging or flying sheet in the X-Y plane that flaps more the farther it is from its fixing. */
function sheet(kit: Kit, surface: Surface, width: number, height: number, centre: Point, flap: (p: THREE.Vector3) => number): void {
  for (const back of [false, true]) {
    const plane = new THREE.PlaneGeometry(width, height, 6, 4);
    if (back) plane.rotateY(Math.PI);
    const geometry = plane.toNonIndexed();
    plane.dispose();
    // Read within the sheet, so it holds whichever way the yard is turned. The
    // kit visits vertices in order.
    const local = new THREE.Vector3();
    const position = geometry.getAttribute('position');
    const amounts = Array.from({ length: position.count }, (_, i) => flap(local.fromBufferAttribute(position, i)));
    let next = 0;
    kit.add(geometry, surface, { at: centre }, () => amounts[next++]!);
  }
}

/** A washing line between two posts, running along Z, with the day's laundry. */
export function washing(kit: Kit, at: Point, yaw = 0): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    for (const x of [-2.4, 2.4]) {
      kit.box(S.timberGrey, [0.12, 2.1, 0.12], [x, -0.1, 0]);
      kit.box(S.timberGrey, [0.08, 0.08, 0.7], [x, 1.9, 0]);
    }
    kit.bar(S.cream, [-2.4, 1.92, 0], [2.4, 1.92, 0], 0.012, 4);
    kit.fine(() => {
      const wash: ReadonlyArray<readonly [number, number, number, number]> = [
        [-1.7, 0.8, 1.15, 0xe9e4d8], [-0.75, 0.6, 0.75, 0xb23a2a], [0.05, 0.5, 0.95, 0x2f5d7c],
        [0.95, 0.85, 0.7, 0xd8b45a], [1.82, 0.45, 0.9, 0xd8cdb4],
      ];
      for (const [x, width, drop, colour] of wash) {
        sheet(kit, cloth(colour), width, drop, [x, 1.91 - drop / 2, 0], (p) => (0.5 - p.y / drop) * drop * 0.9);
      }
    });
  });
}

export function flagpole(kit: Kit, at: Point, colour: Surface): void {
  kit.group({ at }, () => {
    kit.post(S.white, 0.07, 6.4, [0, -0.1, 0], 8, 0.045);
    kit.ball(S.brass, [0.09, 0.09, 0.09], [0, 6.36, 0]);
    kit.fine(() => {
      const cloths: ReadonlyArray<readonly [number, Surface]> = [[0.25, colour], [-0.03, S.cream], [-0.31, colour]];
      for (const [dy, surface] of cloths) {
        sheet(kit, { ...surface, layer: Layer.plaster, tile: 0.4, slot: undefined }, 1.7, 0.28, [0.9, 5.9 + dy, 0],
          (p) => ((p.x + 0.85) / 1.7) * 1.3);
      }
    });
  });
}

export function shed(kit: Kit, at: Point, yaw: number, roof: Surface, wall: Surface): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    kit.box(wall, [3.2, 2.2, 2.5], [0, -0.15, 0]);
    gableRoof(kit, roof, wall, 3.2, 2.5, 2.05, 0.75, 0.25, S.timberDark);
    kit.group({ at: [0, 0, 1.25] }, () => {
      door(kit, [-0.6, -0.05, 0], S.timberDark, 0.9, 1.85);
      windowPane(kit, [0.8, 0.9, 0], 0.7, 0.6);
    });
    kit.fine(() => {
      kit.post(S.tinRust, 0.42, 1.1, [2.15, -0.05, 0.5], 12);
      kit.bar(S.timber, [1.75, 0, -0.6], [1.62, 1.9, -0.5], 0.03, 5);
    });
  });
}
