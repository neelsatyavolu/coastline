/**
 * Many materials darken their direct light by a baked sun shadow after the
 * lights are summed. That is right for the sun and wrong for headlamps, so lamp
 * light (point and spot lights) is held aside and added back afterwards. With
 * no such lights in the scene the shaders are exactly as before.
 *
 * A lamp that does not reach a surface is also skipped there: three.js works out
 * its full reflection first and then multiplies it by nothing.
 */
import * as THREE from 'three';

const DIRECTIONAL = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';

const REFLECT = 'RE_Direct( directLight, geometryPosition';

const HOLD = /* glsl */ `
#if ( NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )
  #define LAMP_SPLIT
  vec3 lampDiffuse = reflectedLight.directDiffuse;
  vec3 lampSpecular = reflectedLight.directSpecular;
  reflectedLight.directDiffuse = vec3(0.0);
  reflectedLight.directSpecular = vec3(0.0);
#endif
`;

const RETURN = /* glsl */ `
#ifdef LAMP_SPLIT
  reflectedLight.directDiffuse += lampDiffuse;
  reflectedLight.directSpecular += lampSpecular;
#endif
`;

let installed = false;

/** Must run before any material is compiled. */
export function installLampLight(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const begin = chunks.lights_fragment_begin!;
  if (!begin.includes(DIRECTIONAL)) {
    console.warn('Conditions: three.js light chunk has changed; lamps will dim in baked shadow.');
    return;
  }
  const [lamps, rest] = begin.split(DIRECTIONAL) as [string, string];
  chunks.lights_fragment_begin = `${lamps.replaceAll(REFLECT, `if ( directLight.visible ) ${REFLECT}`)}\n${HOLD}\n${DIRECTIONAL}${rest}`;
  chunks.aomap_fragment = `${RETURN}\n${chunks.aomap_fragment!}`;
}
