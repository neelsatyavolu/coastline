/** Shared plumbing for full-screen passes. */
import * as THREE from 'three';

export const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

export const fullscreenPass = (
  fragmentShader: string, uniforms: Record<string, THREE.IUniform>,
  options: { additive?: boolean; vertexShader?: string } = {},
): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    vertexShader: options.vertexShader ?? FULLSCREEN_VERTEX, fragmentShader, uniforms,
    depthTest: false, depthWrite: false, toneMapped: false,
    blending: options.additive ? THREE.AdditiveBlending : THREE.NoBlending,
    transparent: options.additive === true,
  });

export type Draw = (material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) => void;
