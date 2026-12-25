import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createPatch } from '../src/patrol/town/patches';
import { createRings } from '../src/patrol/town/rings';
import { covers, inSector, sectorOf, widened } from '../src/patrol/town/sector';

function cameraAt(x: number, z: number, yaw: number, pitch = -0.1, fov = 62): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 4000);
  camera.position.set(x, 3, z);
  camera.lookAt(x + Math.sin(yaw) * Math.cos(pitch) * 10, 3 + Math.sin(pitch) * 10, z - Math.cos(yaw) * Math.cos(pitch) * 10);
  camera.updateMatrixWorld();
  return camera;
}
const frustumOf = (camera: THREE.Camera) =>
  new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

describe('the slice of the map in view', () => {
  it('holds everything the camera can see, until it has to be cut again', () => {
    for (const yaw of [0, 1.2, 3.1, -2.4]) {
      const cut = widened(sectorOf(cameraAt(100, -50, yaw))!);
      for (const [dx, turn, pitch] of [[0, 0, -0.1], [15, 0.2, -0.3], [-12, -0.3, 0.1], [0, 0.34, 0]] as const) {
        const camera = cameraAt(100 + dx, -50 + dx, yaw + turn, pitch);
        if (!covers(cut, sectorOf(camera))) continue;
        const frustum = frustumOf(camera);
        for (let x = -700; x <= 900; x += 40) {
          for (let z = -850; z <= 750; z += 40) {
            const ball = new THREE.Sphere(new THREE.Vector3(x, 0, z), 10);
            if (frustum.intersectsSphere(ball) && Math.hypot(x - camera.position.x, z - camera.position.z) > 30) expect(inSector(cut, x, z, 10)).toBe(true);
          }
        }
      }
    }
  });

  it('leaves out what is well behind', () => {
    expect(inSector(widened(sectorOf(cameraAt(0, 0, 0))!), 0, 300, 50)).toBe(false);
  });

  it('is cut again after a wide turn or a long move, and is the whole circle looking down', () => {
    const cut = widened(sectorOf(cameraAt(0, 0, 0))!);
    expect(covers(cut, sectorOf(cameraAt(5, 5, 0.2)))).toBe(true);
    expect(covers(cut, sectorOf(cameraAt(0, 0, 0.5)))).toBe(false);
    expect(covers(cut, sectorOf(cameraAt(30, 0, 0)))).toBe(false);
    expect(sectorOf(cameraAt(0, 0, 0, -1.4))).toBeNull();
    expect(covers(cut, null)).toBe(false);
  });
});

describe('scenery in view', () => {
  const town = () => {
    const group = new THREE.Group();
    const rings = createRings(group);
    const put = rings.instanced(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), { reach: 600, shadow: true });
    for (let x = -800; x <= 800; x += 20) for (let z = -800; z <= 800; z += 20) put(x, 0, z);
    rings.seal();
    const drawn = () => new Set(group.children.flatMap((mesh) => {
      const { count, instanceMatrix } = mesh as THREE.InstancedMesh;
      return Array.from({ length: count }, (_, n) => `${instanceMatrix.array[n * 16 + 12]},${instanceMatrix.array[n * 16 + 14]}`);
    }));
    return { rings, drawn };
  };

  it('keeps everything close by, for its shadows, and everything the camera sees', () => {
    const { rings, drawn } = town();
    rings.update(0, 0);
    const all = drawn();
    const camera = cameraAt(0, 6, 0);
    rings.update(0, 0, null);
    rings.update(30, 0, sectorOf(camera));
    const seen = drawn();
    const frustum = frustumOf(camera);
    for (const key of all) {
      const [x, z] = key.split(',').map(Number) as [number, number];
      const away = Math.hypot(x - 30, z);
      if (away < 80 || (away < 560 && frustum.containsPoint(new THREE.Vector3(x, 0, z)))) expect(seen.has(key)).toBe(true);
    }
    expect(seen.size).toBeLessThan(all.size * 0.6);
  });

  it('shows the rest again when the mirror needs it', () => {
    const { rings, drawn } = town();
    rings.update(0, 0);
    const all = drawn().size;
    rings.update(30, 0, sectorOf(cameraAt(30, 0, 0)));
    rings.update(0, 0, null);
    expect(drawn().size).toBe(all);
  });
});

it('draws only the ground in view', () => {
  const at: number[] = [];
  for (let z = -1500; z < 1500; z++) at.push(0, 0, z, 1, 0, z, 0, 0, z + 1);
  const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)));
  createPatch(mesh, 1000).update(0, 0, sectorOf(cameraAt(0, 0, 0)));
  const { geometry } = mesh;
  const seen = new Set(Array.from({ length: geometry.drawRange.count }, (_, n) => geometry.attributes.position!.getZ(geometry.index!.getX(n))));
  for (let z = -990; z < 100; z++) expect(seen.has(z)).toBe(true);
  expect(Math.max(...seen)).toBeLessThan(500);
});

it('casts shadows only from what is close, in one mesh', () => {
  const group = new THREE.Group();
  const rings = createRings(group);
  const put = rings.instanced(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), { shadow: true });
  for (let x = -800; x <= 800; x += 20) put(x, 0, 0);
  rings.seal();
  rings.update(400, 0);
  expect(group.children).toHaveLength(1);
  const mesh = group.children[0] as THREE.InstancedMesh;
  const drawn = mesh.count;
  const call = (hook: 'onBeforeShadow' | 'onAfterShadow') => (mesh[hook] as () => void)();
  call('onBeforeShadow');
  const casting = Array.from({ length: mesh.count }, (_, n) => mesh.instanceMatrix.array[n * 16 + 12]!);
  for (let x = 340; x <= 460; x += 20) expect(casting).toContain(x);
  expect(Math.min(...casting)).toBeGreaterThan(400 - 80 - 81);
  call('onAfterShadow');
  expect(mesh.count).toBe(drawn);
  rings.update(-3000, 0);
  expect(mesh.castShadow).toBe(false);
});
