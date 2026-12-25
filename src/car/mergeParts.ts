/**
 * Joins the plain parts of a car that move together, so that a car of sixty materials is not
 * sixty draws. A part's colour, roughness and metalness go into the shape itself, and the
 * picture stays as it was. Parts with textures, glass, lamps or lacquer are left alone.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { movesAlone } from './cells';

type Standard = THREE.MeshStandardMaterial;

const isPlain = (material: THREE.Material): material is Standard => material instanceof THREE.MeshStandardMaterial
  && !(material instanceof THREE.MeshPhysicalMaterial)
  && !material.transparent && !material.alphaTest && !material.vertexColors && !material.polygonOffset && !material.wireframe
  && material.depthWrite && material.depthTest && !material.flatShading
  && (material.emissive.getHex() === 0 || material.emissiveIntensity === 0)
  && !Object.values(material).some((value) => value instanceof THREE.Texture);

/** The shape in its parent's frame, with only what a plain surface needs. */
function placed(mesh: THREE.Mesh, { color, roughness, metalness }: Standard): THREE.BufferGeometry {
  const source = mesh.geometry as THREE.BufferGeometry;
  const count = source.getAttribute('position').count;
  const plain = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    const from = source.getAttribute(name);
    const to = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) to.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3);
    plain.setAttribute(name, new THREE.BufferAttribute(to, 3));
  }
  const fill = (values: readonly number[]) => {
    const to = new Float32Array(count * values.length);
    for (let i = 0; i < count; i++) to.set(values, i * values.length);
    return new THREE.BufferAttribute(to, values.length);
  };
  plain.setAttribute('color', fill(color.toArray()));
  plain.setAttribute('aSurface', fill([roughness, metalness]));
  plain.setIndex(source.index ? Array.from(source.index.array) : Array.from({ length: count }, (_, i) => i));
  mesh.updateMatrix();
  // A mirrored part is wound the other way round; the renderer allows for that by the mesh, which is about to go.
  if (mesh.matrix.determinant() < 0) {
    const index = plain.index!;
    for (let i = 0; i < index.count; i += 3) {
      const second = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, second);
    }
  }
  return plain.applyMatrix4(mesh.matrix);
}

/** One surface for all: the first part's, reading its colour and finish from the shape. */
function surfaceLike(first: Standard): Standard {
  const material = first.clone();
  material.color.set(0xffffff);
  material.vertexColors = true;
  material.onBeforeCompile = (shader, renderer) => {
    first.onBeforeCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSurface;\nvarying vec2 vSurface;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = aSurface;');
    // The chunks stay in place, for others who patch round them.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurface;')
      .replace('#include <roughnessmap_fragment>', '#define roughness vSurface.x\n#include <roughnessmap_fragment>\n#undef roughness')
      .replace('#include <metalnessmap_fragment>', '#define metalness vSurface.y\n#include <metalnessmap_fragment>\n#undef metalness');
  };
  const key = first.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}|parts`;
  return material;
}

/**
 * Joins what can be joined under `root`; returns the new materials. `kindOf` keeps apart
 * parts that are treated differently later, or leaves one out by returning null.
 */
export function mergeParts(root: THREE.Object3D, kindOf: (mesh: THREE.Mesh, material: Standard) => string | null): Standard[] {
  const groups = new Map<string, THREE.Mesh[]>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || object instanceof THREE.SkinnedMesh) return;
    const material = object.material as THREE.Material | THREE.Material[];
    if (Array.isArray(material) || !isPlain(material) || !object.visible || !object.parent || object.children.length || movesAlone(object)) return;
    if (Object.keys(object.geometry.morphAttributes).length || !object.geometry.getAttribute('normal')) return;
    const kind = kindOf(object, material);
    if (kind === null) return;
    const key = [object.parent.id, kind, material.side, object.castShadow, object.receiveShadow, object.renderOrder,
      material.customProgramCacheKey()].join('|');
    groups.set(key, [...(groups.get(key) ?? []), object]);
  });
  return [...groups.values()].flatMap((meshes) => {
    if (meshes.length < 2) return [];
    const first = meshes[0]!;
    const geometry = mergeGeometries(meshes.map((mesh) => placed(mesh, mesh.material as Standard)));
    if (!geometry) return [];
    const material = surfaceLike(first.material as Standard);
    const joined = new THREE.Mesh(geometry, material);
    joined.name = `${first.parent!.name}_joined`;
    joined.castShadow = first.castShadow;
    joined.receiveShadow = first.receiveShadow;
    joined.renderOrder = first.renderOrder;
    first.parent!.add(joined);
    const shapes = new Set(meshes.map((mesh) => mesh.geometry as THREE.BufferGeometry));
    for (const mesh of meshes) mesh.removeFromParent();
    // Some may still be used by a part that stayed; those are sent to the card again when next drawn.
    for (const shape of shapes) shape.dispose();
    return [material];
  });
}
