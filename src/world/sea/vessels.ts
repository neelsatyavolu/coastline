/** Draws the boats and buoys, rides them on the swell and trails their wakes. */
import * as THREE from 'three';
import { bindAtmosphere } from '../atmosphere';
import { berthsNear, positionAt, type Berth, type VesselKind } from './fleet';
import { spacingPerMetre, FINE_GRID } from './grid';
import { buoyGeometry, freighterGeometry, trawlerGeometry, yachtGeometry } from './hulls';
import { WAKES, seaUniforms } from './uniforms';
import { swellHeight } from './waves';

interface Model {
  readonly capacity: number;
  /** Hull half-length and beam, for riding the swell. */
  readonly half: number;
  readonly beam: number;
  readonly wake: number;
  readonly heel: number;
  /** How deep it sits below its modelled waterline. */
  readonly draught: number;
  readonly geometry: () => THREE.BufferGeometry;
}

const MODELS: Record<VesselKind, Model> = {
  yacht: { capacity: 18, half: 5, beam: 1.6, wake: 80, heel: 0.14, draught: 0.45, geometry: yachtGeometry },
  trawler: { capacity: 8, half: 8, beam: 2.6, wake: 130, heel: 0, draught: 0.35, geometry: trawlerGeometry },
  freighter: { capacity: 5, half: 90, beam: 14, wake: 720, heel: 0, draught: 0.6, geometry: freighterGeometry },
  buoy: { capacity: 8, half: 1.2, beam: 1.2, wake: 0, heel: 0, draught: 0, geometry: buoyGeometry },
};

export interface Vessels {
  readonly group: THREE.Group;
  update(time: number, carS: number, originS: number, camera: THREE.Camera): void;
}

function paintwork(): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.46, metalness: 0.05, side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vGlow;`)
      // Hazed as lightly as the water they float on, or distant hulls pale away.
      .replace('#include <fog_fragment>',
        'gl_FragColor.rgb = mix(gl_FragColor.rgb, applyHaze(gl_FragColor.rgb, vHazePosition), 0.62);');
  };
  material.customProgramCacheKey = () => 'vessel-paint';
  return material;
}

export function createVessels(): Vessels {
  const group = new THREE.Group();
  const material = paintwork();
  const fleet = new Map((Object.keys(MODELS) as VesselKind[]).map((kind) => {
    const model = MODELS[kind];
    const mesh = new THREE.InstancedMesh(model.geometry(), material, model.capacity);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    return [kind, mesh] as const;
  }));
  const body = new THREE.Object3D();
  body.rotation.order = 'YXZ';
  let berths: Berth[] = [];
  let cell = Number.NaN;
  const spacing = spacingPerMetre(FINE_GRID);

  return {
    group,
    update(time, carS, originS, camera) {
      if (Math.floor(carS / 100) !== cell) {
        cell = Math.floor(carS / 100);
        // First come, first given a wake: ships, whose wakes show from far off,
        // then whatever is nearest.
        const rank = (b: Berth): number => (b.kind === 'freighter' ? -1e6 : 0) + Math.abs(b.s - carS);
        berths = berthsNear(carS).sort((a, b) => rank(a) - rank(b));
      }
      for (const mesh of fleet.values()) mesh.count = 0;
      let wakes = 0;
      for (const berth of berths) {
        const model = MODELS[berth.kind];
        const mesh = fleet.get(berth.kind)!;
        if (mesh.count >= model.capacity) continue;
        const at = positionAt(berth, time);
        const z = originS - at.s;
        const size = berth.kind === 'buoy' ? 1 : berth.scale;
        // The same swell the mesh shows at this range, so nothing hovers.
        const grain = Math.hypot(at.x - camera.position.x, z - camera.position.z) * spacing;
        const half = model.half * size;
        const beam = model.beam * size;
        const fx = at.dx;
        const fz = at.dz;
        const bow = swellHeight(at.x + fx * half, z + fz * half, time, grain);
        const stern = swellHeight(at.x - fx * half, z - fz * half, time, grain);
        const port = swellHeight(at.x + fz * beam, z - fx * beam, time, grain);
        const starboard = swellHeight(at.x - fz * beam, z + fx * beam, time, grain);
        const steady = berth.kind === 'freighter' ? 0.08 : 1;
        body.position.set(at.x, ((bow + stern + port + starboard) / 4) * steady - model.draught * size, z);
        body.rotation.set(
          Math.atan2(bow - stern, half * 2) * steady,
          Math.atan2(-fx, -fz),
          // The wind is steady, so the heel eases across as the boat comes about.
          Math.atan2(starboard - port, beam * 2) * steady * 0.8 + model.heel * fz,
        );
        body.scale.setScalar(size);
        body.updateMatrix();
        mesh.setMatrixAt(mesh.count++, body.matrix);
        // Of several ships, only the nearest two drag wakes, leaving room for boats.
        const spare = berth.kind !== 'freighter' || wakes < 2;
        if (model.wake > 0 && wakes < WAKES && spare) {
          seaUniforms.uWakes.value[wakes++]!.set(
            at.x + fx * half * 0.7, z + fz * half * 0.7, Math.atan2(fz, fx), model.wake * size,
          );
        }
      }
      for (const mesh of fleet.values()) mesh.instanceMatrix.needsUpdate = true;
      for (let i = wakes; i < WAKES; i++) seaUniforms.uWakes.value[i]!.set(0, 0, 0, 0);
    },
  };
}
