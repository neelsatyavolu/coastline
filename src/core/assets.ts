import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const base = `${import.meta.env.BASE_URL}assets/`;

/** Safari only honours the `createImageBitmap` options from version 17. */
const oldSafari = (agent: string): boolean =>
  /^((?!chrome|android).)*safari/i.test(agent) && Number(/version\/(\d+)/i.exec(agent)?.[1] ?? 0) < 17;

export interface Loader {
  /** `flip: false` keeps the picture's first row first, as `texture.flipY = false` would. */
  texture(file: string, options?: { colour?: boolean; repeat?: boolean; flip?: boolean }): Promise<THREE.Texture>;
  hdr(file: string): Promise<THREE.DataTexture>;
  model(file: string): Promise<THREE.Group>;
  /** Resolves when everything requested so far has arrived. */
  readonly manager: THREE.LoadingManager;
}

export function createLoader(anisotropy: number): Loader {
  const manager = new THREE.LoadingManager();
  const textures = new THREE.TextureLoader(manager);
  const hdrLoader = new HDRLoader(manager);
  const gltf = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
  const background = typeof createImageBitmap === 'function' && !oldSafari(navigator.userAgent);

  // Pictures are decoded off the main thread. An <img> is decoded during the
  // upload instead, which held the page for most of a second while loading.
  const picture = async (url: string, flip: boolean): Promise<THREE.Texture> => {
    if (!background) {
      const texture = await textures.loadAsync(url);
      texture.flipY = flip;
      return texture;
    }
    // WebGL ignores `flipY` for bitmaps, so they are turned while decoding.
    const bitmaps = new THREE.ImageBitmapLoader(manager).setOptions({
      imageOrientation: flip ? 'flipY' : 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    });
    const bitmap = await bitmaps.loadAsync(url);
    const texture = new THREE.Texture(bitmap);
    texture.flipY = false;
    texture.needsUpdate = true;
    // The decoded pixels are only needed until the GPU has its copy.
    texture.onUpdate = () => bitmap.close();
    return texture;
  };

  const explain = (file: string) => (cause: unknown): never => {
    throw new Error(`Couldn't load ${file}. Run "npm run assets" and check public/assets.`, { cause });
  };

  return {
    manager,
    async texture(file, options = {}) {
      const texture = await picture(base + file, options.flip !== false).catch(explain(file));
      texture.colorSpace = options.colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (options.repeat !== false) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = anisotropy;
      return texture;
    },
    hdr: (file) => hdrLoader.loadAsync(base + file).catch(explain(file)),
    model: (file) => gltf.loadAsync(base + file).then((g) => g.scene, explain(file)),
  };
}
