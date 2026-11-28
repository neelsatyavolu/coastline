/** What a speed trap looks like: a camera on a post, a warning board before it and two lines on the road. */
import * as THREE from 'three';
import { hazed } from '../world/atmosphere';
import { halfWidth, widen } from '../world/lanes';
import { lateralX, roadHeading } from '../world/road';
import { surfaceHeight } from '../world/terrain';
import { FOG, LINE, SEA, boardMaterial, loadSignFont, paintedTexture, plate } from './signs';
import { trapAt } from './speedTrap';

/** Narrow-road offset of the posts: just beyond the barrier on the land side. */
const POST = -8.1;
const WARNING_BEFORE = 150;
const LINE_SPANS = 6;
const FLASH_SECONDS = 0.18;

export interface TrapScene {
  readonly group: THREE.Group;
  /** Stands the one visible trap at trap `index`. */
  show(index: number, originS: number): void;
  flash(): void;
  update(dt: number): void;
}

export async function createTrapScene(): Promise<TrapScene> {
  await loadSignFont();
  const steel = hazed(new THREE.MeshStandardMaterial({ color: 0x6d7375, roughness: 0.55, metalness: 0.6 }));
  const dark = hazed(new THREE.MeshStandardMaterial({ color: 0x14191c, roughness: 0.4, metalness: 0.3 }));
  const yellow = hazed(new THREE.MeshStandardMaterial({ color: new THREE.Color(LINE), roughness: 0.5 }));
  const paint = hazed(new THREE.MeshStandardMaterial({
    color: 0xd9dcd6, roughness: 0.7, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -10,
  }));
  const board = boardMaterial(paintedTexture(512, 320, plate(FOG, SEA, ['Speed', 'trap'])));

  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
    const made = new THREE.Mesh(geometry, material);
    made.position.set(x, y, z);
    made.castShadow = true;
    return made;
  };
  const post = (height: number): THREE.Mesh => mesh(new THREE.CylinderGeometry(0.08, 0.1, height + 1, 8), steel, 0, (height - 1) / 2, 0);

  // Both built facing +Z, towards the driver coming up the road.
  const camera = new THREE.Group();
  camera.add(
    post(2.9),
    mesh(new THREE.BoxGeometry(0.85, 0.62, 0.7), yellow, 0, 3.15, 0),
    mesh(new THREE.BoxGeometry(0.66, 0.44, 0.04), dark, 0, 3.15, 0.36),
    mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 16).rotateX(Math.PI / 2), steel, 0.14, 3.15, 0.41),
  );
  const warning = new THREE.Group();
  warning.add(
    post(2.2),
    mesh(new THREE.BoxGeometry(1.76, 1.12, 0.06), steel, 0, 2.55, -0.01),
    mesh(new THREE.PlaneGeometry(1.7, 1.06), board, 0, 2.55, 0.025),
  );
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    map: paintedTexture(64, 64, (c) => {
      const glow = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      glow.addColorStop(0, 'rgba(255,255,255,1)');
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = glow;
      c.fillRect(0, 0, 64, 64);
    }),
  }));
  flash.position.set(-0.18, 3.15, 0.5);
  flash.scale.setScalar(3.4);
  flash.visible = false;
  camera.add(flash);

  // Two lines of paint across the lanes going up the road, rebuilt for each trap.
  const stripes = new THREE.BufferGeometry();
  const points = new Float32Array(2 * (LINE_SPANS + 1) * 2 * 3);
  stripes.setAttribute('position', new THREE.BufferAttribute(points, 3));
  const index: number[] = [];
  for (let line = 0; line < 2; line++) {
    for (let i = 0; i < LINE_SPANS; i++) {
      const v = line * (LINE_SPANS + 1) * 2 + i * 2;
      index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    }
  }
  stripes.setIndex(index);
  const road = new THREE.Mesh(stripes, paint);
  road.frustumCulled = false;
  road.receiveShadow = true;

  const group = new THREE.Group();
  group.name = 'speed trap';
  group.add(camera, warning, road);
  let shown = -1;
  let flashing = 0;

  const stand = (object: THREE.Object3D, s: number, base: number): void => {
    const u = widen(s, POST);
    object.position.set(lateralX(s, u), surfaceHeight(s, u), base - s);
    object.rotation.y = -roadHeading(s);
  };

  const lay = (base: number): void => {
    let v = 0;
    for (let line = 0; line < 2; line++) {
      for (let i = 0; i <= LINE_SPANS; i++) {
        for (const along of [0, 0.35]) {
          const s = base + line * 1.4 + along;
          const u = 0.35 + ((halfWidth(s) - 1.75) * i) / LINE_SPANS;
          points.set([lateralX(s, u), surfaceHeight(s, u) + 0.012, base - s], v * 3);
          v++;
        }
      }
    }
    stripes.attributes.position!.needsUpdate = true;
    stripes.computeVertexNormals();
  };

  return {
    group,
    show(next, originS) {
      const s = trapAt(next);
      group.position.z = originS - s;
      if (next === shown) return;
      shown = next;
      stand(camera, s, s);
      stand(warning, s - WARNING_BEFORE, s);
      lay(s);
    },
    flash() {
      flashing = FLASH_SECONDS;
    },
    update(dt) {
      flashing = Math.max(0, flashing - dt);
      flash.visible = flashing > 0;
    },
  };
}
