/** Bloom: a soft-kneed bright pass, a mip chain down and a tent filter back up. */
import * as THREE from 'three';
import { fullscreenPass, type Draw } from './fullscreen';

const LEVELS = 5;
const THRESHOLD = 1.12;

export interface Bloom {
  readonly texture: THREE.Texture;
  setSize(width: number, height: number): void;
  render(draw: Draw, renderer: THREE.WebGLRenderer, scene: THREE.WebGLRenderTarget): void;
}

export function createBloom(): Bloom {
  const options = { type: THREE.HalfFloatType, depthBuffer: false } as const;
  const mips = Array.from({ length: LEVELS }, () => new THREE.WebGLRenderTarget(2, 2, options));

  // The first level weighs each group of samples down by its brightness, which
  // stops single glints on the sea from flickering.
  const bright = fullscreenPass(/* glsl */ `
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    varying vec2 vUv;
    vec4 tap(float x, float y) {
      vec3 c = min(texture(uSource, vUv + uTexel * vec2(x, y)).rgb, vec3(24.0));
      float w = 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * 0.35);
      return vec4(c * w, w);
    }
    void main() {
      vec4 sum = tap(0.0, 0.0) * 2.0 + tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
      vec3 c = sum.rgb / sum.a;
      float light = max(c.r, max(c.g, c.b));
      float knee = clamp(light - ${THRESHOLD} + 0.45, 0.0, 0.9);
      float over = max(light - ${THRESHOLD}, knee * knee / 1.8);
      gl_FragColor = vec4(c * over / max(light, 0.001), 1.0);
    }`, { uSource: { value: null }, uTexel: { value: new THREE.Vector2() } });

  const down = fullscreenPass(/* glsl */ `
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    varying vec2 vUv;
    vec3 tap(float x, float y) { return texture(uSource, vUv + uTexel * vec2(x, y)).rgb; }
    void main() {
      vec3 c = tap(0.0, 0.0) * 0.25
        + (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0)) * 0.125
        + (tap(-2.0, 0.0) + tap(2.0, 0.0) + tap(0.0, -2.0) + tap(0.0, 2.0)) * 0.0625;
      gl_FragColor = vec4(c, 1.0);
    }`, { uSource: { value: null }, uTexel: { value: new THREE.Vector2() } });

  const up = fullscreenPass(/* glsl */ `
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    varying vec2 vUv;
    vec3 tap(float x, float y) { return texture(uSource, vUv + uTexel * vec2(x, y)).rgb; }
    void main() {
      vec3 c = tap(0.0, 0.0) * 4.0
        + (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0
        + tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
      gl_FragColor = vec4(c / 16.0 * 0.82, 1.0);
    }`, { uSource: { value: null }, uTexel: { value: new THREE.Vector2() } }, { additive: true });

  const step = (
    draw: Draw, material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget,
  ): void => {
    material.uniforms.uSource!.value = from.texture;
    material.uniforms.uTexel!.value.set(1 / from.width, 1 / from.height);
    draw(material, to);
  };

  return {
    texture: mips[0]!.texture,
    setSize(width, height) {
      mips.forEach((mip, i) => mip.setSize(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))));
    },
    render(draw, renderer, scene) {
      step(draw, bright, scene, mips[0]!);
      for (let i = 1; i < LEVELS; i++) step(draw, down, mips[i - 1]!, mips[i]!);
      // The way back up adds each blurred level onto the one above it.
      renderer.autoClear = false;
      for (let i = LEVELS - 1; i > 0; i--) step(draw, up, mips[i]!, mips[i - 1]!);
      renderer.autoClear = true;
    },
  };
}
