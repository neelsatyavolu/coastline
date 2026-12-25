/**
 * Readies objects that are not drawn yet, so their first appearance does not
 * stall a frame: their shaders compile in the background and their textures
 * and shapes go to the GPU one per frame.
 */
import * as THREE from 'three';

let linear: THREE.WebGLRenderTarget | null = null;

/** Textures used by the materials under `object`. */
function texturesOf(object: THREE.Object3D): THREE.Texture[] {
  const found = new Set<THREE.Texture>();
  object.traverse((child) => {
    const material = (child as THREE.Mesh).material;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) found.add(value);
    }
  });
  return [...found];
}

/** The shapes under `object`, each once. */
function geometriesOf(object: THREE.Object3D): THREE.BufferGeometry[] {
  const found = new Set<THREE.BufferGeometry>();
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) found.add(child.geometry as THREE.BufferGeometry);
  });
  return [...found];
}

const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

/** Makes the shaders of everything under `object` for the scene's lights as they are now. */
async function compileFor(renderer: THREE.WebGLRenderer, object: THREE.Object3D, scene: THREE.Scene): Promise<void> {
  // The scene is drawn into a linear HDR target, not the canvas: a program
  // compiled for the canvas would differ (colour space) and be built again on first sight.
  linear ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(linear);
  const compiled = renderer.compileAsync(object, new THREE.PerspectiveCamera(), scene);
  renderer.setRenderTarget(before);
  await compiled;
}

/** One mesh for each material under the objects: each stands for all that share it. */
function samplesOf(objects: readonly THREE.Object3D[]): THREE.Mesh[] {
  const found = new Map<THREE.Material, THREE.Mesh>();
  for (const object of objects) object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && !found.has(mesh.material)) found.set(mesh.material, mesh);
  });
  return [...found.values()];
}

/** Makes shaders for a new light during play, for things shown or not, one material a frame so that no frame waits for many. */
export async function relight(renderer: THREE.WebGLRenderer, objects: readonly THREE.Object3D[], scene: THREE.Scene): Promise<void> {
  for (const mesh of samplesOf(objects)) {
    // On its own: whatever hangs from it has its own turn.
    const alone = mesh.children.length ? mesh.clone(false) : mesh;
    await Promise.all([compileFor(renderer, alone, scene), nextFrame()]);
  }
}

export async function warmUp(renderer: THREE.WebGLRenderer, object: THREE.Object3D, scene: THREE.Scene): Promise<void> {
  await compileFor(renderer, object, scene);
  for (const texture of texturesOf(object)) {
    await nextFrame();
    renderer.initTexture(texture);
  }
  // A shape is only sent when it is drawn, so each is drawn once, into a single pixel nobody sees.
  const plain = new THREE.MeshBasicMaterial();
  const stand = new THREE.Mesh(undefined, plain);
  stand.frustumCulled = false;
  const booth = new THREE.Scene().add(stand);
  const eye = new THREE.PerspectiveCamera();
  for (const geometry of geometriesOf(object)) {
    await nextFrame();
    stand.geometry = geometry;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(linear);
    renderer.render(booth, eye);
    renderer.setRenderTarget(target);
  }
  plain.dispose();
}
