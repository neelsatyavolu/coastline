/**
 * Renders the scene to a multisampled HDR target, then bloom, sun shafts and a
 * single grading pass.
 */
import * as THREE from 'three';
import { atmosphere } from '../world/atmosphere';
import { lens } from '../world/conditions/lens';
import { createBloom } from './bloom';
import { fullscreenPass, type Draw } from './fullscreen';
import { createGradePass } from './grade';
import { createShafts } from './shafts';
import { projectSun, type SunScreen } from './sunScreen';

export interface PostSettings {
  readonly samples: number;
  /** Fraction of the canvas resolution the scene renders at. */
  readonly scale: number;
  /** Sun shafts and lens glare; the low profile does without. */
  readonly glare?: boolean;
}

export interface Post {
  /** `shafts` scales the sun shafts, which look wrong spilling over a cabin interior. */
  render(scene: THREE.Scene, camera: THREE.Camera, motion: { blur: number; time: number; shafts?: number }): void;
  resize(width: number, height: number, settings: PostSettings): void;
}

export function createPost(renderer: THREE.WebGLRenderer): Post {
  const triangle = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const quad = new THREE.Mesh(triangle, fullscreenPass('void main() { gl_FragColor = vec4(0.0); }', {}));
  quad.frustumCulled = false;
  const screen = new THREE.Scene().add(quad);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Nothing reads the scene's depth, so it is not resolved out of the samples.
  const main = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false,
  });
  const bloom = createBloom();
  const shafts = createShafts();
  const grade = createGradePass();
  const sun: SunScreen = { u: 0.5, v: 0.5, strength: 0 };
  const toSun = new THREE.Vector3();
  let glare = true;

  const draw: Draw = (material, target) => {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(screen, flat);
  };

  return {
    resize(width, height, settings) {
      const w = Math.max(2, Math.round(width * settings.scale));
      const h = Math.max(2, Math.round(height * settings.scale));
      if (main.samples !== settings.samples) {
        main.samples = settings.samples;
        main.dispose();
      }
      main.setSize(w, h);
      bloom.setSize(w, h);
      shafts.setSize(w, h);
      glare = settings.glare !== false;
      grade.uniforms.uAspect!.value = width / height;
    },
    render(scene, camera, motion) {
      renderer.setRenderTarget(main);
      renderer.render(scene, camera);

      bloom.render(draw, renderer, main);

      sun.strength = 0;
      if (glare) {
        toSun.copy(atmosphere.uSunDisc.value).transformDirection(camera.matrixWorldInverse);
        projectSun(toSun.x, toSun.y, toSun.z, camera.projectionMatrix.elements, sun);
        sun.strength *= lens.uGlare.value;
      }
      const uniforms = grade.uniforms;
      uniforms.uSun!.value.set(sun.u, sun.v);
      uniforms.uSunStrength!.value = sun.strength;
      uniforms.uShaftStrength!.value = motion.shafts ?? 1;
      if (sun.strength > 0) shafts.render(draw, main, uniforms.uSun!.value, uniforms.uAspect!.value);

      uniforms.uScene!.value = main.texture;
      uniforms.uBloom!.value = bloom.texture;
      uniforms.uShafts!.value = shafts.texture;
      uniforms.uBlur!.value = motion.blur;
      uniforms.uTime!.value = motion.time;
      draw(grade, null);
    },
  };
}
