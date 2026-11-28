/** The photographed sunset: backdrop, light sources, haze colours and reflections. */
import * as THREE from 'three';
import { clamp } from '../core/math';
import { SKY_VERTEX, createSkyDome, gradeAtmosphere } from './air/skyDome';
import { SKY_LOOKUP } from './air/skyLookup';
import { atmosphere } from './atmosphere';

/** Where the sun sits relative to the road: ahead and towards the ocean. */
const SUN_BEARING = THREE.MathUtils.degToRad(52);
const MIN_LIGHT_ELEVATION = THREE.MathUtils.degToRad(13);

export interface Sky {
  readonly mesh: THREE.Mesh;
  /** Direction used for lighting and shadows. */
  readonly sunDirection: THREE.Vector3;
  readonly sunColour: THREE.Color;
  readonly environment: THREE.Texture;
  readonly uniforms: { uSkyMap: THREE.IUniform<THREE.Texture>; uSkyYaw: THREE.IUniform<number> };
}

export { SKY_LOOKUP };

interface Survey {
  readonly sunPhi: number;
  readonly sunElevation: number;
  readonly towardSun: THREE.Color;
  readonly awayFromSun: THREE.Color;
}

/** Finds the sun and the colour of the horizon in the HDR photograph. */
export function surveySky(data: ArrayLike<number>, width: number, height: number, halfFloat: boolean): Survey {
  const read = (i: number): number => (halfFloat ? THREE.DataUtils.fromHalfFloat(data[i]!) : data[i]!);
  let best = -1;
  let sunX = 0;
  let sunY = 0;
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const light = read(i) + read(i + 1) + read(i + 2);
      if (light > best) { best = light; sunX = x; sunY = y; }
    }
  }
  const band = (centre: number): THREE.Color => {
    const sum = [0, 0, 0];
    let count = 0;
    const span = Math.floor(width / 16);
    for (let y = Math.floor(height * 0.468); y < Math.floor(height * 0.495); y++) {
      for (let dx = -span; dx <= span; dx++) {
        const x = (centre + dx + width * 2) % width;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) sum[c] = sum[c]! + Math.min(read(i + c), 4);
        count++;
      }
    }
    return new THREE.Color(sum[0]! / count, sum[1]! / count, sum[2]! / count);
  };
  return {
    sunPhi: ((sunX + 0.5) / width - 0.5) * Math.PI * 2,
    sunElevation: (0.5 - (sunY + 0.5) / height) * Math.PI,
    towardSun: band(sunX),
    awayFromSun: band((sunX + Math.floor(width / 2)) % width),
  };
}

export function createSky(renderer: THREE.WebGLRenderer, hdr: THREE.DataTexture, detail: THREE.Texture): Sky {
  const { data, width, height } = hdr.image as { data: ArrayLike<number>; width: number; height: number };
  const survey = surveySky(data, width, height, hdr.type === THREE.HalfFloatType);
  hdr.wrapS = THREE.RepeatWrapping;
  hdr.minFilter = THREE.LinearMipmapLinearFilter;
  hdr.generateMipmaps = true;
  hdr.needsUpdate = true;
  detail.wrapS = THREE.RepeatWrapping;
  detail.wrapT = THREE.ClampToEdgeWrapping;

  const phiWanted = Math.atan2(-Math.cos(SUN_BEARING), Math.sin(SUN_BEARING));
  const yaw = (survey.sunPhi - phiWanted) / (Math.PI * 2);
  const elevation = Math.max(MIN_LIGHT_ELEVATION, survey.sunElevation);
  const sunDirection = new THREE.Vector3(
    Math.sin(SUN_BEARING) * Math.cos(elevation),
    Math.sin(elevation),
    -Math.cos(SUN_BEARING) * Math.cos(elevation),
  ).normalize();

  atmosphere.uSunDir.value.copy(sunDirection).setY(sunDirection.y * 0.4).normalize();
  atmosphere.uSunDisc.value.set(
    Math.sin(SUN_BEARING) * Math.cos(survey.sunElevation),
    Math.sin(survey.sunElevation),
    -Math.cos(SUN_BEARING) * Math.cos(survey.sunElevation),
  ).normalize();
  gradeAtmosphere(survey.towardSun, survey.awayFromSun);

  const uniforms = { uSkyMap: { value: hdr as THREE.Texture }, uSkyYaw: { value: yaw } };
  const mesh = createSkyDome(uniforms, detail);

  // Reflections and ambient light see the same sky above warm, dim ground.
  const probe = new THREE.Scene();
  const probeMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { ...uniforms },
    vertexShader: SKY_VERTEX.replace('clip.xyww', 'clip'),
    fragmentShader: /* glsl */ `
      ${SKY_LOOKUP}
      varying vec3 vDirection;
      void main() {
        vec3 direction = normalize(vDirection);
        vec3 sky = textureLod(uSkyMap, skyUv(normalize(vec3(direction.x, max(direction.y, 0.01), direction.z))), 1.0).rgb;
        // The sun itself comes from the directional light.
        sky = min(sky, vec3(7.0));
        vec3 ground = mix(vec3(0.16, 0.12, 0.085), vec3(0.055, 0.055, 0.058), smoothstep(-0.05, -0.5, direction.y));
        gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.06, 0.03, direction.y)), 1.0);
      }`,
  });
  probe.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), probeMaterial));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(probe, 0, 0.1, 100).texture;
  pmrem.dispose();
  probeMaterial.dispose();

  const warmth = clamp(survey.sunElevation / 0.4, 0, 1);
  const sunColour = new THREE.Color(1, 0.62 + 0.18 * warmth, 0.34 + 0.24 * warmth);
  return { mesh, sunDirection, sunColour, environment, uniforms };
}
