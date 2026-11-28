/**
 * Sun shafts at quarter resolution: pick out the open sky around the sun, then
 * smear it outwards in two short radial blurs. Anything solid has alpha 1 in the
 * scene target and so cuts the light into rays.
 */
import * as THREE from 'three';
import { fullscreenPass, type Draw } from './fullscreen';

const TAPS = 10;
/** Open sky has alpha 0. Clamped, since stacked glows push it above 1. */
export const SHAFT_SOURCE_GATE = 'clamp(1.0 - c.a, 0.0, 1.0)';

export interface Shafts {
  readonly texture: THREE.Texture;
  setSize(width: number, height: number): void;
  render(draw: Draw, scene: THREE.WebGLRenderTarget, sun: THREE.Vector2, aspect: number): void;
}

export function createShafts(): Shafts {
  const options = { type: THREE.HalfFloatType, depthBuffer: false } as const;
  const first = new THREE.WebGLRenderTarget(2, 2, options);
  const second = new THREE.WebGLRenderTarget(2, 2, options);

  const mask = fullscreenPass(/* glsl */ `
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    uniform vec2 uSun;
    uniform float uAspect;
    varying vec2 vUv;
    vec3 tap(float x, float y) {
      vec4 c = texture(uSource, vUv + uTexel * vec2(x, y));
      float light = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // Only open sky shines, and only its brighter parts.
      return min(c.rgb, vec3(9.0)) * ${SHAFT_SOURCE_GATE} * smoothstep(0.75, 3.2, light);
    }
    void main() {
      vec2 away = (vUv - uSun) * vec2(uAspect, 1.0);
      vec3 sum = tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
      gl_FragColor = vec4(sum * 0.25 * exp(-dot(away, away) * 11.0), 1.0);
    }`, {
    uSource: { value: null }, uTexel: { value: new THREE.Vector2() },
    uSun: { value: new THREE.Vector2() }, uAspect: { value: 1.6 },
  });

  const smear = fullscreenPass(/* glsl */ `
    uniform sampler2D uSource;
    uniform vec2 uSun;
    uniform float uSpan;
    varying vec2 vUv;
    void main() {
      vec2 stride = (uSun - vUv) * uSpan / ${TAPS}.0;
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      vec2 at = vUv + stride * jitter;
      vec3 sum = vec3(0.0);
      float weight = 1.0;
      float total = 0.0;
      for (int i = 0; i < ${TAPS}; i++) {
        sum += texture(uSource, at).rgb * weight;
        total += weight;
        weight *= 0.9;
        at += stride;
      }
      gl_FragColor = vec4(sum / total, 1.0);
    }`, { uSource: { value: null }, uSun: { value: new THREE.Vector2() }, uSpan: { value: 1 } });

  return {
    texture: first.texture,
    setSize(width, height) {
      first.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
      second.setSize(first.width, first.height);
    },
    render(draw, scene, sun, aspect) {
      mask.uniforms.uSource!.value = scene.texture;
      mask.uniforms.uTexel!.value.set(1 / scene.width, 1 / scene.height);
      mask.uniforms.uSun!.value.copy(sun);
      mask.uniforms.uAspect!.value = aspect;
      draw(mask, first);
      smear.uniforms.uSun!.value.copy(sun);
      smear.uniforms.uSource!.value = first.texture;
      smear.uniforms.uSpan!.value = 0.85;
      draw(smear, second);
      smear.uniforms.uSource!.value = second.texture;
      smear.uniforms.uSpan!.value = 0.2;
      draw(smear, first);
    },
  };
}
