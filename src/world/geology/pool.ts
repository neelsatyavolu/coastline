/**
 * Draws every rock in the loaded chunks with two instanced meshes per scan (a
 * detailed and a distant one), refilled each frame with only what can be seen.
 * This keeps draw calls flat however many chunks are loaded.
 */
import * as THREE from 'three';
import type { RockInstance } from './rockInstance';
import { ROCK_IDS, ROCK_SHAPES, type RockId } from './rockShapes';
import type { RockModel } from './rockModels';

export interface RockBatch {
  readonly rocks: readonly RockInstance[];
  /** Baked sun visibility per rock, filled in over the first frames. */
  readonly sun: Float32Array;
}

/** Largest number of one scan drawn at once, near and far. */
const CAPACITY: Record<RockId, readonly [number, number]> = {
  ledge: [40, 320], blocks: [48, 420], slab: [64, 420], stack: [24, 240], platform: [30, 200], boulder: [260, 520],
};

interface Bucket {
  readonly mesh: THREE.InstancedMesh;
  readonly info: THREE.InstancedBufferAttribute;
  count: number;
}

export interface RockPool {
  readonly group: THREE.Group;
  render(batches: Iterable<RockBatch>, camera: THREE.Camera, originS: number, thrift: boolean): void;
}

function bucket(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number): Bucket {
  const own = geometry.clone();
  const info = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  info.setUsage(THREE.DynamicDrawUsage);
  own.setAttribute('info', info);
  const mesh = new THREE.InstancedMesh(own, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  return { mesh, info, count: 0 };
}

export function createRockPool(
  models: Record<RockId, RockModel>, material: (id: RockId) => THREE.Material,
): RockPool {
  const group = new THREE.Group();
  const buckets = Object.fromEntries(ROCK_IDS.map((id) => {
    const surface = material(id);
    const near = bucket(models[id].near, surface, CAPACITY[id][0]);
    // The distant mesh keeps the same textures and loses only triangles.
    const far = bucket(models[id].far, surface, CAPACITY[id][1]);
    near.mesh.receiveShadow = true;
    near.mesh.castShadow = id === 'boulder';
    group.add(near.mesh, far.mesh);
    return [id, [near, far] as const];
  })) as unknown as Record<RockId, readonly [Bucket, Bucket]>;
  const all = ROCK_IDS.flatMap((id) => buckets[id]);

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const eye = new THREE.Vector3();

  const place = (rock: RockInstance, sun: number, originS: number, thrift: boolean): void => {
    const dx = rock.centre[0] - eye.x;
    const dy = rock.centre[1] - eye.y;
    const dz = rock.centre[2] + originS - eye.z;
    const distance = Math.hypot(dx, dy, dz);
    const reach = thrift ? rock.reach * 0.65 : rock.reach;
    if (distance - rock.radius > reach || (thrift && rock.extra)) return;
    // A cliff piece seen from well behind its face is buried in the ground.
    if (rock.face && -(dx * rock.face[0] + dz * rock.face[1]) < -0.3 * distance - rock.radius) return;
    sphere.center.set(rock.centre[0], rock.centre[1], rock.centre[2] + originS);
    sphere.radius = rock.radius;
    if (!frustum.intersectsSphere(sphere)) return;
    const detail = rock.radius * ROCK_SHAPES[rock.model].detail * (thrift ? 0.5 : 1);
    const pair = buckets[rock.model];
    let into = pair[distance < detail ? 0 : 1];
    if (into.count >= into.mesh.instanceMatrix.count) into = pair[1];
    const n = into.count;
    if (n >= into.mesh.instanceMatrix.count) return;
    const matrices = into.mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < 16; i++) matrices[n * 16 + i] = rock.matrix[i]!;
    matrices[n * 16 + 14] = rock.matrix[14]! + originS;
    const info = into.info.array as Float32Array;
    info[n * 3] = rock.tint;
    info[n * 3 + 1] = rock.turf;
    info[n * 3 + 2] = sun;
    into.count = n + 1;
  };

  return {
    group,
    render(batches, camera, originS, thrift) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      eye.setFromMatrixPosition(camera.matrixWorld);
      for (const b of all) b.count = 0;
      for (const batch of batches) {
        for (let i = 0; i < batch.rocks.length; i++) place(batch.rocks[i]!, batch.sun[i]!, originS, thrift);
      }
      for (const { mesh, info, count } of all) {
        mesh.count = count;
        mesh.visible = count > 0;
        if (count === 0) continue;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, count * 16);
        mesh.instanceMatrix.needsUpdate = true;
        info.clearUpdateRanges();
        info.addUpdateRange(0, count * 3);
        info.needsUpdate = true;
      }
    },
  };
}
