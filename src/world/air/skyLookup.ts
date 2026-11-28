/** Maps a view direction onto the sky photograph. */
export const SKY_LOOKUP = /* glsl */ `
uniform sampler2D uSkyMap;
uniform float uSkyYaw;
vec2 skyUv(vec3 direction) {
  return vec2(
    atan(direction.z, direction.x) * 0.15915494 + 0.5 + uSkyYaw,
    asin(clamp(direction.y, -1.0, 1.0)) * 0.31830989 + 0.5);
}
`;
