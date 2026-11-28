/** Moving creek water, white where it falls, and the spray at the foot of a fall. */
import * as THREE from 'three';
import { ATMOSPHERE_GLSL, bindAtmosphere } from '../atmosphere';
import { SPRING_MARK } from './creek';
import { macroNoise } from './macroNoise';

export interface CreekMaterials {
  readonly water: THREE.ShaderMaterial;
  readonly spray: THREE.ShaderMaterial;
}

export function createCreekMaterials(time: { value: number }): CreekMaterials {
  const water = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { uTime: time, uMacro: { value: macroNoise() } },
    vertexShader: /* glsl */ `
      attribute vec3 flow;
      varying vec3 vFlow;
      varying vec3 vWorld;
      void main() {
        vFlow = flow;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      uniform float uTime;
      uniform sampler2D uMacro;
      varying vec3 vFlow;
      varying vec3 vWorld;
      /** Two drifting layers of noise, 0..1. x is across, y along the stream. */
      float churn(float x, float y, float speed) {
        float a = texture(uMacro, vec2(x * 0.42, (y - uTime * speed) * 0.06)).a;
        float b = texture(uMacro, vec2(x * 1.1 + 0.4, (y - uTime * speed * 1.7) * 0.13)).b;
        return a * 0.55 + b * 0.45;
      }
      void main() {
        vec3 eye = normalize(cameraPosition - vWorld);
        vec3 colour;
        float alpha;
        if (vFlow.x > 2.0) {
          // A cliff fall: ragged strands of white water over a dark, wet streak.
          float x = vFlow.x - ${SPRING_MARK.toFixed(1)};
          float body = churn(x * 1.6, vFlow.y * 0.45, 2.6);
          float fine = churn(x * 4.3 + 0.2, vFlow.y * 1.1, 5.5);
          float core = 1.0 - smoothstep(0.35, 0.8, abs(x) + (body - 0.5) * 0.55);
          float water = core * smoothstep(0.3, 0.62, body * 0.5 + fine * 0.5 + (0.35 - abs(x)) * 0.25);
          float wet = 1.0 - smoothstep(0.35, 1.0, abs(x) + (body - 0.5) * 0.8);
          colour = mix(vec3(0.016, 0.017, 0.015), vec3(0.62, 0.67, 0.7) + fine * 0.2, water);
          // It seeps out of the turf rather than starting on a hard edge.
          // A thin veil of drifting spray hangs between the strands.
          float veil = core * (0.14 + 0.2 * body);
          colour = mix(colour, vec3(0.66, 0.7, 0.72), veil * (1.0 - water));
          alpha = max(max(wet * 0.55, veil), water * 0.94) * smoothstep(0.0, 2.8, vFlow.y);
        } else {
          float fall = max(vFlow.z, 0.0);
          float lace = churn(vFlow.x, vFlow.y * mix(1.0, 0.45, fall), mix(1.1, 6.0, fall));
          float ripple = churn(vFlow.x * 1.5 + 0.17, vFlow.y * 1.2, 1.6);
          float foam = smoothstep(0.62 - fall * 0.35, 0.82 - fall * 0.2, lace);
          float white = clamp(foam * mix(0.12, 1.0, fall) + fall * 0.35, 0.0, 1.0);
          // Shallow water over dark wet stones, broken by patches of reflected sky.
          float graze = pow(1.0 - clamp(eye.y, 0.0, 1.0), 3.0);
          float glint = smoothstep(0.36, 0.82, ripple);
          vec3 pool = mix(vec3(0.014, 0.03, 0.024), vec3(0.36, 0.48, 0.62), clamp(glint * 0.6 + graze * 0.7, 0.0, 1.0));
          colour = mix(pool, vec3(0.74, 0.76, 0.76), white);
          float across = abs(vFlow.x) + (lace - 0.5) * 0.8;
          // Soaked, darker ground along each bank, thinning to nothing.
          float bank = smoothstep(0.42, 0.7, across) * (1.0 - fall);
          colour = mix(colour, vec3(0.018, 0.016, 0.012), bank);
          float edge = 1.0 - smoothstep(0.55, 1.05, across);
          float body = mix(mix(0.7 + graze * 0.2, 0.45, bank), 0.5 + 0.5 * smoothstep(0.3, 0.65, lace), fall);
          alpha = edge * body * (1.0 + min(vFlow.z, 0.0));
        }
        gl_FragColor = vec4(applyHaze(colour, vWorld), alpha);
      }`,
  });
  const spray = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      uniform float uTime;
      // x: phase, y: size.
      attribute vec2 puff;
      attribute vec2 corner;
      varying vec2 vCorner;
      varying float vLife;
      varying vec3 vWorld;
      void main() {
        vCorner = corner;
        vLife = fract(uTime * 0.45 + puff.x);
        vec4 world = modelMatrix * vec4(position, 1.0);
        world.y += vLife * 2.2;
        world.x += sin(puff.x * 40.0) * (0.4 + vLife * 1.6);
        world.z += cos(puff.x * 23.0) * (0.4 + vLife * 1.6);
        vWorld = world.xyz;
        vec4 view = viewMatrix * world;
        view.xy += corner * puff.y * (0.5 + vLife);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      varying vec2 vCorner;
      varying float vLife;
      varying vec3 vWorld;
      void main() {
        float soft = max(0.0, 1.0 - dot(vCorner, vCorner));
        float alpha = soft * soft * sin(vLife * 3.14159) * 0.34;
        gl_FragColor = vec4(applyHaze(vec3(0.8, 0.81, 0.8), vWorld), alpha);
      }`,
  });
  bindAtmosphere(water.uniforms);
  bindAtmosphere(spray.uniforms);
  return { water, spray };
}
