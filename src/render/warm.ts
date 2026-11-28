/**
 * Readies objects that are not drawn yet, so their first appearance does not
 * stall a frame: their shaders compile in the background and their textures
 * go to the GPU one per frame.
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

const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

export async function warmUp(renderer: THREE.WebGLRenderer, object: THREE.Object3D, scene: THREE.Scene): Promise<void> {
  // The scene is drawn into a linear HDR target, not the canvas: a program
  // compiled for the canvas would differ (colour space) and be built again on first sight.
  linear ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(linear);
  const compiled = renderer.compileAsync(object, new THREE.PerspectiveCamera(), scene);
  renderer.setRenderTarget(before);
  await compiled;
  for (const texture of texturesOf(object)) {
    await nextFrame();
    renderer.initTexture(texture);
  }
}
