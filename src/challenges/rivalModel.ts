/**
 * Draws the rival: the traffic coupe in a colour nothing else wears, with a
 * yellow marker over it. It shares the traffic's shaders.
 */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { clamp, damp } from '../core/math';
import { loadSingleVehicle } from '../traffic/render/assets';
import { createVehicleMaterials } from '../traffic/render/material';
import { place } from '../traffic/render/pose';
import type { Vehicle } from '../traffic/sim/state';
import { roadCurvature, roadY, lateralX } from '../world/road';
import { sunVisibility, type SunDirection } from '../world/sunShadow';
import { LINE, SEA, paintedTexture } from './signs';

/** Linear RGB: an acid green. */
const PAINT = [0.32, 0.62, 0.005] as const;
/** Height of the marker over the road, and how it grows with distance to stay visible. */
const MARKER_HEIGHT = 1.7;
const MARKER_SIZE = 0.5;
const MARKER_PER_METRE = 0.014;

export function createTargetMarker(): THREE.Sprite {
  return new THREE.Sprite(new THREE.SpriteMaterial({
    toneMapped: false, fog: false, transparent: true, depthWrite: false,
    map: paintedTexture(64, 64, (c) => {
      c.beginPath();
      c.moveTo(6, 10);
      c.lineTo(58, 10);
      c.lineTo(32, 56);
      c.closePath();
      c.fillStyle = LINE;
      c.fill();
      c.lineWidth = 5;
      c.lineJoin = 'round';
      c.strokeStyle = SEA;
      c.stroke();
    }),
  }));
}

export interface RivalModel {
  readonly group: THREE.Group;
  /** `waiting` flashes its hazard lamps; `marked` shows the marker over it (not in photos). */
  update(rival: Vehicle | null, view: {
    originS: number; time: number; dt: number; camera: THREE.Camera; waiting: boolean; marked: boolean;
  }): void;
}

export async function createRivalModel(loader: Loader, sun: SunDirection): Promise<RivalModel> {
  const assets = await loadSingleVehicle(loader, 'coupe');
  const model = assets.vehicles[0]!;
  const wheelModel = assets.wheels[0];
  if (!wheelModel) throw new Error('The rival\'s car has no wheels. Rebuild the traffic assets.');
  const materials = createVehicleMaterials(assets);
  const group = new THREE.Group();
  group.name = 'rival';
  const states: THREE.InstancedBufferAttribute[] = [];

  const part = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number): THREE.InstancedMesh => {
    const paint = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    for (let i = 0; i < count; i++) paint.setXYZ(i, ...PAINT);
    const state = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    state.setUsage(THREE.DynamicDrawUsage);
    states.push(state);
    geometry.setAttribute('aPaint', paint).setAttribute('aState', state);
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };

  const body = part(model.near, materials.shell, 1);
  const glass = part(model.glass, materials.glass, 1);
  const wheels = part(wheelModel.geometry, materials.body, model.wheels.length);
  body.castShadow = wheels.castShadow = true;
  body.receiveShadow = wheels.receiveShadow = true;
  glass.renderOrder = 2;
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), materials.shadow);
  shadow.matrixAutoUpdate = false;
  shadow.frustumCulled = false;
  shadow.renderOrder = 1;
  const marker = createTargetMarker();
  group.add(shadow, marker);
  group.visible = false;

  const ground = new THREE.Matrix4();
  const sprung = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const eye = new THREE.Vector3();
  let light = 1;
  let sunlit = 1;
  let frame = 0;

  return {
    group,
    update(rival, { originS, time, dt, camera, waiting, marked }) {
      group.visible = rival !== null;
      if (!rival) return;
      materials.time.value = time;
      place(rival, originS, false, ground, sprung);
      if (frame++ % 8 === 0) sunlit = sunVisibility(lateralX(rival.s, rival.u), roadY(rival.s) + 0.8, -rival.s, sun);
      light = damp(light, sunlit, 7, dt);
      const brake = rival.accel < -1.1 || rival.stun > 0 ? 1 : 0;
      for (const state of states) {
        for (let i = 0; i < state.count; i++) state.setXYZW(i, light, brake, 0, waiting ? 1 : 0);
        state.needsUpdate = true;
      }
      body.setMatrixAt(0, sprung);
      glass.setMatrixAt(0, sprung);
      const size = model.radius / wheelModel.radius;
      const steer = clamp(Math.atan(2.8 * roadCurvature(rival.s + 4)) + rival.yaw * 0.6, -0.5, 0.5);
      const roll = (rival.wheel / model.radius) % (Math.PI * 2);
      model.wheels.forEach(([x, y, z], i) => {
        const flip = x < 0;
        euler.set(flip ? roll : -roll, (flip ? Math.PI : 0) - (z < 0 ? steer : 0), 0, 'YXZ');
        local.compose(position.set(x, y, z), quaternion.setFromEuler(euler), scale.setScalar(size));
        wheels.setMatrixAt(i, matrix.multiplyMatrices(ground, local));
      });
      for (const mesh of [body, glass, wheels]) mesh.instanceMatrix.needsUpdate = true;
      local.makeScale(model.width * 1.34, 1, model.length * 1.18).setPosition(0, 0.025, 0);
      shadow.matrix.multiplyMatrices(ground, local);
      shadow.matrixWorldNeedsUpdate = true;
      marker.visible = marked;
      marker.position.setFromMatrixPosition(ground);
      const far = marker.position.distanceTo(eye.setFromMatrixPosition(camera.matrixWorld));
      const wide = MARKER_SIZE + far * MARKER_PER_METRE;
      marker.scale.setScalar(wide);
      marker.position.y += MARKER_HEIGHT + wide / 2;
    },
  };
}
