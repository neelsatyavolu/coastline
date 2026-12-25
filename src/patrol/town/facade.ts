import * as THREE from 'three';
import { bindAtmosphere } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';

/** Project in metres on each face of the instanced shell. Ground-floor glass
 * and the repeating floors above use different patterns and reflections. */
export function facade(grit: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.82 });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uStone = { value: grit };
    shader.uniforms.uNightCity = lens.uNight;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec4 vFacade;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      float span = abs(normal.x) > 0.5 ? size.z : size.x;
      vFacade = vec4(uv.x * span, uv.y * size.y, span, normal.y);
      `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vFacade;
      uniform sampler2D uStone;
      uniform float uNightCity;
      float roomHash(vec2 p) {
        vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }`).replace('#include <color_fragment>', `#include <color_fragment>
      vec2 facade = vFacade.xy;
      float style = fract(vFacade.z * 0.381 + diffuseColor.r * 13.3);
      float street = 1. - step(4.2, facade.y);
      float bays = max(2., floor(vFacade.z / mix(2.1, 3.8, style)));
      vec2 grid = vec2(facade.x * bays / vFacade.z, mix((facade.y-4.2)/3.25, facade.y/4.2-1., street));
      vec2 cell = fract(grid);
      float room = roomHash(floor(grid) + style);
      float grit = texture(uStone, facade / 8.).r;
      float aa = clamp(length(fwidth(grid)), 0.003, 0.20);
      vec2 reveal = min(cell,1.-cell);
      float bay = reveal.x - mix(style > 0.65 ? .05 : .145, .034, street);
      float sill = min(cell.y - mix(.23,.033,street), mix(.83,.74,street) - cell.y);
      float pane = smoothstep(-aa,aa,min(bay,sill)) * step(abs(vFacade.w),0.5);
      float mullion = smoothstep(.005,.018+aa,abs(cell.x-.5));
      vec3 glass = mix(vec3(.021,.045,.063),vec3(.09,.18,.23),room);
      glass *= (0.43 + .55*cell.y) * (.48+.52*mullion);
      if (room > .73 && cell.y > room-.42) glass *= 1.9;
      vec3 masonry = diffuseColor.rgb * (0.81 + .48 * grit);
      masonry *= 0.86 + 0.14 * smoothstep(0.,.055+aa, reveal.y);
      masonry *= 1. - .32 * smoothstep(.82,.84,cell.y) * (1.-smoothstep(.84,.93,cell.y));
      diffuseColor.rgb = mix(masonry, glass, pane) * mix(.54,1.,smoothstep(0.,7.,facade.y));
      float occupied = step(.68,room) + .28 * street;
      totalEmissiveRadiance += pane * occupied * mullion * vec3(.82,.56,.29) * uNightCity;
      `).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor,0.18,pane);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      metalnessFactor = pane * .57;`);
  };
  return material;
}

export function concrete(texture: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xb1ada2, roughness: 0.94 });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uStone = { value: texture };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSlab;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSlab = (instanceMatrix * vec4(position,1.)).xz;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vSlab;
      uniform sampler2D uStone;`).replace('#include <map_fragment>', `
      vec2 seam = abs(mod(vSlab, 2.5)-1.25);
      float joint = min(seam.x,seam.y);
      diffuseColor.rgb *= (.76+.5*texture(uStone,vSlab*0.18).r) *
        (.64+.36*smoothstep(0.,.021,joint+fwidth(joint)*.3));`);
  };
  return material;
}
