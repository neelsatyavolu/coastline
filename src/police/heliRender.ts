/**
 * Draws the helicopter: a small built-from-parts airframe in police navy and
 * white, a spinning rotor with a faint blur disc, blinking navigation lights,
 * and the searchlight as a soft beam and a pool on the ground.
 */
import * as THREE from 'three';
import { clamp } from '../core/math';
import { lens } from '../world/conditions/lens';
import { roadY, toRoadCoords } from '../world/road';
import { surfaceHeight } from '../world/terrain';
import { glowMaterial } from './glow';
import { ALTITUDE, type Heli } from './helicopter';

const NAVY = 0x14213a;
const WHITE = 0xe8eaec;

/** Where the searchlight hangs under the nose. */
const LAMP = [0.6, -1.15, -1.3] as const;

export interface HeliRender {
  readonly group: THREE.Group;
  /** `light` is where the searchlight falls (world, z = -s), or null when it is off. */
  update(heli: Heli | null, light: { x: number; z: number } | null, originS: number): void;
  dispose(): void;
}

function airframe(): { body: THREE.Group; rotor: THREE.Group; tail: THREE.Object3D; lamps: THREE.MeshBasicMaterial[]; owned: THREE.BufferGeometry[]; materials: THREE.Material[] } {
  const navy = new THREE.MeshStandardMaterial({ color: NAVY, metalness: 0.4, roughness: 0.45 });
  const white = new THREE.MeshStandardMaterial({ color: WHITE, metalness: 0.2, roughness: 0.5 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0b1116, metalness: 0.6, roughness: 0.08 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.5, roughness: 0.6 });
  const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.3, 0.1) });
  const green = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 4, 0.5) });
  const strobe = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const owned: THREE.BufferGeometry[] = [];
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
    owned.push(geometry);
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.castShadow = true;
    return m;
  };
  const body = new THREE.Group();
  const cabin = mesh(new THREE.SphereGeometry(1, 20, 14), navy, 0, 0, 0);
  cabin.scale.set(1.15, 1.1, 2.1);
  const belly = mesh(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), white, 0, -0.05, 0);
  belly.scale.set(1.17, 0.75, 2.12);
  const canopy = mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2.2), glass, 0, 0.1, -0.9);
  canopy.scale.set(1.05, 0.95, 1.2);
  const boom = mesh(new THREE.CylinderGeometry(0.22, 0.42, 5.2, 10).rotateX(Math.PI / 2), navy, 0, 0.35, 4.3);
  const fin = mesh(new THREE.BoxGeometry(0.1, 1.5, 0.9), navy, 0, 1.0, 6.7);
  const stab = mesh(new THREE.BoxGeometry(2.0, 0.08, 0.5), navy, 0, 0.45, 6.3);
  const mast = mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.6, 8), dark, 0, 1.25, 0);
  const skidL = mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6).rotateX(Math.PI / 2), dark, -0.95, -1.45, 0);
  const skidR = mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6).rotateX(Math.PI / 2), dark, 0.95, -1.45, 0);
  for (const x of [-0.95, 0.95]) for (const z of [-0.8, 0.8]) body.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 6), dark, x * 0.92, -1.15, z));
  const searchlight = mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.3, 10), dark, 0.6, -1.0, -1.3);
  const lampL = mesh(new THREE.SphereGeometry(0.09, 6, 4), red, -1.0, 0.45, 6.3);
  const lampR = mesh(new THREE.SphereGeometry(0.09, 6, 4), green, 1.0, 0.45, 6.3);
  const lampTop = mesh(new THREE.SphereGeometry(0.1, 6, 4), strobe, 0, 1.75, 6.9);
  body.add(cabin, belly, canopy, boom, fin, stab, mast, skidL, skidR, searchlight, lampL, lampR, lampTop);

  const rotor = new THREE.Group();
  rotor.position.set(0, 1.6, 0);
  for (let i = 0; i < 4; i++) {
    const blade = mesh(new THREE.BoxGeometry(0.28, 0.04, 5.2), dark, 0, 0, 2.6);
    const arm = new THREE.Group();
    arm.rotation.y = (i * Math.PI) / 2;
    arm.add(blade);
    rotor.add(arm);
  }
  const blurMaterial = new THREE.MeshBasicMaterial({ color: 0x20252b, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
  const blur = mesh(new THREE.CircleGeometry(5.3, 40).rotateX(-Math.PI / 2), blurMaterial, 0, 0, 0);
  blur.castShadow = false;
  rotor.add(blur);
  const tail = new THREE.Group();
  tail.position.set(0.12, 1.0, 6.75);
  for (let i = 0; i < 2; i++) {
    const blade = mesh(new THREE.BoxGeometry(0.03, 1.3, 0.12), dark, 0, 0, 0);
    blade.rotation.x = (i * Math.PI) / 2;
    tail.add(blade);
  }
  body.add(rotor, tail);
  return { body, rotor, tail, lamps: [red, green, strobe], owned, materials: [navy, white, glass, dark, red, green, strobe, blurMaterial] };
}

/** `night` is how much stronger the light is after dark, for places with lamps of their own to stand out against. */
export function createHeliRender(night = 1): HeliRender {
  const group = new THREE.Group();
  group.name = 'police helicopter';
  const parts = airframe();
  group.add(parts.body);

  // The beam: a cone from the light to the ground, brightest near the light.
  const beamGeometry = new THREE.CylinderGeometry(0.25, 7, 1, 24, 1, true).translate(0, -0.5, 0);
  const shade = new Float32Array(beamGeometry.attributes.position!.count * 3);
  for (let i = 0; i < shade.length / 3; i++) {
    const y = beamGeometry.attributes.position!.getY(i);
    shade.fill(0.1 + 0.9 * (1 + y) ** 2, i * 3, i * 3 + 3);
  }
  beamGeometry.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  const beamMaterial = new THREE.MeshBasicMaterial({
    color: 0xcfe0ff, vertexColors: true, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.frustumCulled = false;
  const poolMaterial = glowMaterial('round', 0xdfe9ff, 0.3);
  const poolGeometry = new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2);
  const pool = new THREE.Mesh(poolGeometry, poolMaterial);
  // The lamp itself, far brighter than the sky so that it glares.
  const lampGeometry = new THREE.SphereGeometry(0.24, 10, 8);
  const lampMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 10, 12), fog: false });
  const lamp = new THREE.Mesh(lampGeometry, lampMaterial);
  lamp.position.set(...LAMP);
  parts.body.add(lamp);
  group.add(beam, pool);
  group.visible = false;

  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  return {
    group,
    update(heli, light, originS) {
      group.visible = heli !== null;
      if (!heli) return;
      const { s } = toRoadCoords(heli.x, heli.z);
      const y = roadY(s) + ALTITUDE;
      parts.body.position.set(heli.x, y, heli.z + originS);
      const speed = Math.hypot(heli.vx, heli.vz);
      // Nose down into its speed, banked into turns a little.
      parts.body.rotation.set(-clamp(speed / 160, 0, 0.28), -heli.heading, 0, 'YXZ');
      parts.rotor.rotation.y = heli.age * 31;
      parts.tail.rotation.x = heli.age * 70;
      const blink = (heli.age % 1.2) < 0.08;
      parts.lamps[2]!.color.setScalar(blink ? 8 : 0.05);
      const dark = clamp((lens.uExposure.value - 1) / 0.9, 0, 1);
      beam.visible = pool.visible = lamp.visible = light !== null;
      if (!light) return;
      const { s: ls, u: lu } = toRoadCoords(light.x, light.z);
      parts.body.updateMatrixWorld();
      from.set(...LAMP).applyMatrix4(parts.body.matrixWorld);
      to.set(light.x, surfaceHeight(ls, lu) + 0.06, light.z + originS);
      const length = from.distanceTo(to);
      beam.position.copy(from);
      beam.quaternion.setFromUnitVectors(up, from.clone().sub(to).normalize());
      beam.scale.set(1, length, 1);
      beamMaterial.opacity = 0.03 + (0.008 * night - 0.03) * dark;
      pool.position.copy(to);
      // Night grading lifts faint light a long way, so the pool is far fainter after dark.
      poolMaterial.uniforms.uOpacity.value = 0.12 + (0.035 * night - 0.12) * dark;
    },
    dispose() {
      for (const g of [...parts.owned, beamGeometry, poolGeometry, lampGeometry]) g.dispose();
      for (const m of [...parts.materials, beamMaterial, poolMaterial, lampMaterial]) m.dispose();
    },
  };
}
