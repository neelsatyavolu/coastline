/**
 * Shader pieces that age the road: tar-sealed cracks, repair patches, rumble
 * strips, skid marks, loose grit and glints towards the sun. `along` wraps every
 * 512 m, so every repeat here divides 512.
 */

/** 1 draws every detail; the low quality setting lowers it to 0. */
export const roadFinery = { value: 1 };

export const ROAD_SURFACE_PARS = /* glsl */ `
uniform sampler2D uRoadDetail;
uniform float uRoadFinery;
float tar = 0.0;
float rumbleSlope = 0.0;
float sheen = 0.0;
float roadHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float roadNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), f.x),
    mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + 1.0), f.x), f.y);
}
`;

/** Runs after the lane wear and before the paint; edits `asphalt`. */
export const ROAD_SURFACE_ASPHALT = /* glsl */ `
vec3 near = texture(uRoadDetail, vec2(across / 12.8 + 0.5, along / 32.0)).rgb;
vec3 far = texture(uRoadDetail, vec2(across / 41.0 + 0.31, along / 256.0)).rgb;
// Crews seal some stretches and not others.
float sealed = smoothstep(0.4, 0.56, far.b);
tar = smoothstep(0.3, 0.7, near.r) * sealed;
float hairline = near.g * smoothstep(0.62, 0.42, far.b);
asphalt *= 0.9 + 0.22 * far.b;
asphalt *= 1.0 - 0.5 * hairline;

// Repairs, skids and grooves are skipped on the low setting and far down the road.
bool closeEnough = uRoadFinery > 0.5 && fwidth(along) < 2.5;

// Hand-laid repairs, newer ones darker and older ones bleached.
float stretch = floor(along / 32.0);
float key = mod(stretch, 16.0);
float chance = roadHash(vec2(key, 3.0));
if (closeEnough && chance < 0.42) {
  float lane = (roadHash(vec2(key, 5.0)) < 0.5 ? -1.0 : 1.0) * (1.95 + (roadHash(vec2(key, 7.0)) - 0.5) * 0.9);
  vec2 half_ = vec2(0.65 + roadHash(vec2(key, 9.0)) * 1.1, 1.4 + roadHash(vec2(key, 11.0)) * 5.0);
  float middle = half_.y + 1.0 + roadHash(vec2(key, 13.0)) * (30.0 - half_.y * 2.0);
  vec2 local = vec2(across - lane, along - stretch * 32.0 - middle);
  // Rounded corners and a raked edge that wanders at two scales.
  vec2 d = abs(local) - half_ + 0.35;
  float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - 0.35;
  if (edge < 0.4) {
    edge += (roadNoise(local * 2.3 + key) - 0.5) * 0.24 + (roadNoise(local * 9.0) - 0.5) * 0.09
      + (grit.g - 0.2) * 0.07;
    float soft = fwidth(across) + 0.015;
    float inside = 1.0 - smoothstep(-soft, soft, edge);
    // The fill is a different mix, so its stones are another size.
    vec3 fill = texture(map, vMapUv * 1.9 + 0.37).rgb * (0.62 + broad * 1.5) * (1.0 - 0.2 * wear);
    float tone = (chance < 0.27 ? 0.8 : 1.12) * (0.94 + 0.12 * roadNoise(local * 0.9));
    asphalt = mix(asphalt, fill * tone, inside);
    hairline *= 1.0 - inside;
    // Sealant survives round the join only here and there.
    float joint = (1.0 - smoothstep(0.006, 0.006 + soft * 1.5, abs(edge)))
      * smoothstep(0.5, 0.75, roadNoise(local * 1.4 + 11.0));
    tar = max(tar * (1.0 - inside), joint * 0.55);
  }
}

// Black arcs of rubber where someone braked or slid.
float run = floor(along / 64.0);
float skidKey = mod(run, 8.0);
if (closeEnough && roadHash(vec2(skidKey, 17.0)) < 0.34) {
  float t = clamp((along - run * 64.0 - 8.0) / (16.0 + roadHash(vec2(skidKey, 19.0)) * 30.0), 0.0, 1.0);
  float lane = (roadHash(vec2(skidKey, 23.0)) < 0.5 ? -1.9 : 1.9) + (roadHash(vec2(skidKey, 29.0)) - 0.5) * 2.6 * t * t;
  float offset = (abs(across - lane) - 0.78) * 11.0;
    float tyres = exp(-offset * offset);
  asphalt *= 1.0 - 0.45 * tyres * smoothstep(0.0, 0.5, t) * smoothstep(1.0, 0.86, t) * (0.5 + grit.g * 1.6);
}

// Milled rumble strips outside each edge line.
float strip = stripe(edge, 4.2, 0.14) * uRoadFinery;
float groove = fract(along / 0.32);
float readable = 1.0 - smoothstep(0.07, 0.2, fwidth(along));
float cut = smoothstep(0.08, 0.2, groove) * (1.0 - smoothstep(0.56, 0.68, groove));
asphalt *= 1.0 - strip * mix(0.16, cut * 0.45, readable);
rumbleSlope = strip * readable * sin(clamp((groove - 0.08) / 0.6, 0.0, 1.0) * 6.2832) * 0.55;

// Bands of five grooves milled across the lane 140, 100 and 60 m before a sharp bend.
if (bendAhead > 55.0 && bendAhead < 145.0 && edge < 3.75 && abs(across) > 0.32) {
  float band = bendAhead - (60.0 + 40.0 * clamp(floor((bendAhead - 40.0) / 40.0), 0.0, 2.0));
  if (abs(band) < 2.25) {
    float ridge = fract((band + 2.25) / 0.9);
    float milled = smoothstep(0.08, 0.16, ridge) * (1.0 - smoothstep(0.5, 0.58, ridge)) * uRoadFinery;
    asphalt *= 1.0 - milled * mix(0.2, 0.42, readable);
    rumbleSlope += milled * readable * sin(clamp((ridge - 0.08) / 0.5, 0.0, 1.0) * 6.2832) * 0.5;
  }
}
`;

/** Runs after the shoulder dust; scatters stones over the edges. */
export const ROAD_SURFACE_GRIT = /* glsl */ `
if (uRoadFinery > 0.5 && edge > 4.35) {
  vec2 spot = vec2(across, along) / 0.055;
  vec2 cell = floor(spot);
  float roll = roadHash(mod(cell, vec2(1024.0, 9309.0)));
  float crowd = smoothstep(4.35, 5.5, edge + (near.b - 0.5) * 1.5);
  vec2 off = fract(spot) - 0.5 - (vec2(roadHash(cell + 7.0), roadHash(cell + 13.0)) - 0.5) * 0.4;
  float stone = step(1.0 - 0.3 * crowd, roll) * (1.0 - smoothstep(0.18, 0.36, length(off)));
  stone *= 1.0 - smoothstep(0.02, 0.06, fwidth(across));
  asphalt = mix(asphalt, mix(vec3(0.07, 0.06, 0.05), vec3(0.42, 0.36, 0.28), roadHash(cell + 3.0)), stone);
}
`;

/** Runs after the paint: sealant lies over it and cracks break it. */
export const ROAD_SURFACE_FINISH = /* glsl */ `
paint *= 1.0 - 0.7 * hairline;
diffuseColor.rgb = mix(asphalt, paintColour, paint);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.011, 0.011), tar * 0.92);
// Damp or polished patches that mirror the low sun.
sheen = smoothstep(0.55, 0.75, far.b) * (0.35 + 0.65 * wear);
`;

export const ROAD_SURFACE_ROUGHNESS = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.64, tar);
roughnessFactor = clamp(roughnessFactor - sheen * 0.2, 0.26, 1.0);
`;

export const ROAD_SURFACE_NORMAL = /* glsl */ `
normal = normalize(normal + mat3(viewMatrix) * vec3(0.0, 0.0, rumbleSlope));
`;

/**
 * Single grains of mica and wet stone flashing against the light. Runs after the
 * light loop, so `directLight` still holds the sun as the shadow map left it.
 */
export const ROAD_SURFACE_GLINT = /* glsl */ `
// Bitumen seals stay darker than the stone round them, even against the sun.
reflectedLight.directSpecular *= 1.0 - 0.8 * tar;
reflectedLight.indirectSpecular *= 1.0 - 0.6 * tar;
#if NUM_DIR_LIGHTS > 0
if (uRoadFinery > 0.5 && fwidth(across) < 0.03) {
  vec3 halfway = normalize(directionalLights[0].direction + geometryViewDir);
  float lined = pow(max(dot(nonPerturbedNormal, halfway), 0.0), 90.0);
  vec2 spot = vec2(across, along) / 0.022;
  vec2 cell = mod(floor(spot), vec2(1024.0, 23273.0));
  // A small round grain somewhere inside its cell, never the whole square.
  vec2 off = fract(spot) - 0.5 - (vec2(roadHash(cell + 7.0), roadHash(cell + 13.0)) - 0.5) * 0.5;
  vec2 blur = fwidth(spot);
  float soft = 0.08 + 0.5 * min(max(blur.x, blur.y), 1.0);
  float grain = step(0.992, roadHash(cell)) * (1.0 - smoothstep(0.22 - soft, 0.22 + soft, length(off)));
  float flash = grain * (1.0 - smoothstep(0.35, 1.1, max(blur.x, blur.y * 0.35)));
  reflectedLight.directSpecular += directLight.color * lined * (flash * 0.22 + sheen * 0.012)
    * vSun * (1.0 - paint) * (1.0 - tar);
}
#endif
`;
