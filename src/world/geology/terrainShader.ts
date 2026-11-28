/**
 * GLSL for the ground: layered rock strata, meadow, bare soil, verge gravel and
 * the sand and pebbles of coves. Texture periods along z all divide 1920 m, so
 * nothing jumps when the render origin moves.
 */
export const TERRAIN_PARS = /* glsl */ `
uniform sampler2D uGrass, uGrassN, uRock, uRockN, uGravel, uSand, uPebble, uPebbleN, uSoil, uMacro;
varying vec4 vSplat;
varying float vSun;
varying vec3 vGround;
varying vec3 vGroundNormal;
vec3 groundBump;
float groundRough;
// Two shifted reads of a scan trade places in ragged patches, so its repeat can't be followed.
vec3 shiftedRead(sampler2D map, vec2 uv, vec2 gx, vec2 gy, vec2 patches) {
  vec2 from = uv + patches.x * vec2(0.373, 0.619);
  // Most pixels lie inside one patch and need only its read.
  if (patches.y <= 0.0) return textureGrad(map, from, gx, gy).rgb;
  vec3 next = textureGrad(map, from + vec2(0.373, 0.619), gx, gy).rgb;
  return patches.y >= 1.0 ? next : mix(textureGrad(map, from, gx, gy).rgb, next, patches.y);
}`;

export const TERRAIN_COLOUR = /* glsl */ `
vec3 p = vGround;
vec3 facing = normalize(vGroundNormal);
vec3 weight = pow(abs(facing), vec3(5.0));
weight /= weight.x + weight.y + weight.z;
vec3 dpx = dFdx(p), dpy = dFdy(p);
vec4 wide = texture(uMacro, p.xz / 480.0);
vec4 close = texture(uMacro, p.zx / 60.0);

float beach = clamp(vSplat.y - 1.0, 0.0, 1.0);
float loose = min(vSplat.y, 1.0);

vec3 rock = vec3(0.18);
vec3 rockBump = vec3(0.0);
if (vSplat.x > 0.02) {
  vec3 side = vec3(0.0);
  float shift = texture(uMacro, vec2((p.x + p.z) / 96.0, p.y / 64.0)).g * 7.0;
  vec2 patches = vec2(floor(shift), smoothstep(0.35, 0.65, fract(shift)));
  if (weight.x > 0.01) {
    side += shiftedRead(uRock, p.zy / 16.0, dpx.zy / 16.0, dpy.zy / 16.0, patches) * weight.x;
    vec2 n = shiftedRead(uRockN, p.zy / 16.0, dpx.zy / 16.0, dpy.zy / 16.0, patches).xy * 2.0 - 1.0;
    rockBump += vec3(0.0, n.y, n.x) * weight.x;
  }
  if (weight.z > 0.01) {
    side += shiftedRead(uRock, p.xy / 16.0, dpx.xy / 16.0, dpy.xy / 16.0, patches) * weight.z;
    vec2 n = shiftedRead(uRockN, p.xy / 16.0, dpx.xy / 16.0, dpy.xy / 16.0, patches).xy * 2.0 - 1.0;
    rockBump += vec3(n.x, n.y, 0.0) * weight.z;
  }
  if (weight.y > 0.01) {
    side += textureGrad(uRock, p.xz / 16.0, dpx.xz / 16.0, dpy.xz / 16.0).rgb * weight.y;
    vec2 n = textureGrad(uRockN, p.xz / 16.0, dpx.xz / 16.0, dpy.xz / 16.0).xy * 2.0 - 1.0;
    rockBump += vec3(n.x, 0.0, -n.y) * weight.y;
  }
  // A second, much larger projection of the same scan hides its repeat.
  float warpY = wide.r * 0.5;
  float towardZ = weight.z / max(weight.x + weight.z, 0.001);
  vec3 broadRock = mix(
    textureGrad(uRock, vec2(p.z / 96.0, p.y / 55.0 + warpY), vec2(dpx.z / 96.0, dpx.y / 55.0), vec2(dpy.z / 96.0, dpy.y / 55.0)).rgb,
    textureGrad(uRock, vec2(p.x / 96.0, p.y / 55.0 + warpY), vec2(dpx.x / 96.0, dpx.y / 55.0), vec2(dpy.x / 96.0, dpy.y / 55.0)).rgb,
    towardZ);
  // The broad copy only shades: at full strength its stretched cracks read as wood grain.
  rock = side * (0.76 + broadRock.g * 1.1);
  // Close to, a finer repeat of the scan keeps cuts and ledges crisp.
  float closeness = 1.0 - smoothstep(25.0, 75.0, distance(p, cameraPosition));
  if (closeness > 0.0) {
    bool alongX = weight.x > weight.z;
    vec2 uv = (weight.y > 0.6 ? p.xz : alongX ? p.zy : p.xy) / 4.0;
    vec2 gx = (weight.y > 0.6 ? dpx.xz : alongX ? dpx.zy : dpx.xy) / 4.0;
    vec2 gy = (weight.y > 0.6 ? dpy.xz : alongX ? dpy.zy : dpy.xy) / 4.0;
    float grain = textureGrad(uRock, uv, gx, gy).g / 0.216;
    side *= mix(1.0, 0.45 + 0.55 * grain, closeness);
    vec2 n = (textureGrad(uRockN, uv, gx, gy).xy * 2.0 - 1.0) * closeness * 0.6;
    rockBump += weight.y > 0.6 ? vec3(n.x, 0.0, -n.y) : alongX ? vec3(0.0, n.y, n.x) : vec3(n.x, n.y, 0.0);
  }
  // Weathered coastal stone: greyer than the scan, banded by tilted strata.
  rock = mix(vec3(dot(rock, vec3(0.3, 0.5, 0.2))), rock, 0.38) * vec3(0.76, 0.73, 0.71);
  float tilt = p.y / 38.0 + wide.g * 0.32 + (p.x - p.z) / 640.0;
  float band = texture(uMacro, vec2(tilt, 0.37)).b;
  float seam = texture(uMacro, vec2(tilt * 2.4 + close.r * 0.04, (p.x + p.z) / 192.0)).a;
  rock *= mix(vec3(0.68, 0.66, 0.66), vec3(1.16, 1.08, 0.96), smoothstep(0.28, 0.7, band));
  rock *= mix(0.86, 1.06, smoothstep(0.22, 0.55, seam));
  rock = mix(rock, rock * vec3(1.25, 0.95, 0.68), smoothstep(0.66, 0.88, wide.a) * 0.6);
  // Dark seepage streaks running down steep faces.
  float streak = mix(texture(uMacro, vec2(p.z / 24.0 + wide.b * 2.3, p.y / 120.0)).g,
    texture(uMacro, vec2(p.x / 24.0 + wide.b * 2.3, p.y / 120.0)).g, towardZ);
  // Only near-vertical rock streaks; on a slope the streaks would run slantwise.
  rock *= 1.0 - 0.42 * smoothstep(0.62, 0.85, streak) * (1.0 - smoothstep(0.2, 0.55, facing.y));
  // Large mottling of fresh and weathered stone, so the scan's blotches don't line up.
  float mottle = texture(uMacro, vec2((p.x + p.z) / 40.0 + wide.g * 1.9, p.y / 24.0 + wide.a * 1.3)).r;
  rock *= mix(vec3(0.78, 0.78, 0.8), vec3(1.2, 1.17, 1.12), smoothstep(0.3, 0.72, mottle));
}

// Height from the rock texture gives grass a ragged edge around outcrops.
float ragged = (rock.g - 0.17) * 1.5 + (close.a - 0.5) * 0.9;
float rockiness = clamp((vSplat.x - 0.5) * 2.4 + 0.5 + ragged * step(0.04, vSplat.x) * step(vSplat.x, 0.96), 0.0, 1.0);

vec3 fine = texture(uGrass, p.xz / 6.0).rgb;
vec3 broad = texture(uGrass, p.zx / 48.0).rgb;
// Coastal meadow: sage green drifting into sun-cured gold.
vec3 meadowTone = mix(vec3(0.74, 0.98, 0.56), vec3(1.55, 1.2, 0.66),
  smoothstep(0.15, 0.95, vSplat.z + (wide.r - 0.5) * 0.7));
vec3 grass = mix(fine, broad, 0.45) * meadowTone * (0.72 + broad.g * 1.35) * (0.8 + close.g * 0.42);
// Bare scrubby soil on steep slopes, slumps and trampled patches.
float bare = smoothstep(0.62, 0.86, close.r * 0.45 + wide.b * 0.55 + (1.0 - facing.y) * 0.85);
if (bare > 0.001) {
  vec3 soil = textureGrad(uSoil, p.xz / 8.0, dpx.xz / 8.0, dpy.xz / 8.0).rgb * vec3(1.85, 1.8, 1.7);
  grass = mix(grass, soil, bare * 0.9);
}

// Dark drifts of coastal scrub, thickest on the slopes, broken into clumps.
vec4 clump = texture(uMacro, p.xz / 30.0);
float scrub = smoothstep(0.54, 0.68, wide.g * 0.5 + clump.a * 0.34 + close.a * 0.16 + (1.0 - facing.y) * 0.22)
  * (1.0 - loose);
grass = mix(grass, grass * vec3(0.3, 0.46, 0.34) * (0.55 + clump.b * 0.9), scrub * 0.88);

// Crushed rock of the same stone as the cuts, rather than red grit.
vec3 gravel = texture(uGravel, p.xz / 3.0).rgb;
gravel = mix(vec3(dot(gravel, vec3(0.3, 0.5, 0.2))), gravel, 0.55) * vec3(0.9, 0.88, 0.84) * (0.82 + close.a * 0.36);
float sandy = clamp(loose * 1.5 - fine.g * 1.4, 0.0, 1.0) * (1.0 - rockiness * 0.85);
vec3 ground = mix(mix(grass, rock, rockiness), gravel, sandy);
groundRough = 0.96;

vec3 grassBump;
{
  vec2 n = texture(uGrassN, p.xz / 6.0).xy * 2.0 - 1.0;
  grassBump = vec3(n.x, 0.0, -n.y) * (1.0 - rockiness) * 0.7;
}

if (beach > 0.01) {
  vec3 sand = textureGrad(uSand, p.xz / 4.0, dpx.xz / 4.0, dpy.xz / 4.0).rgb * vec3(5.2, 5.0, 5.1);
  sand *= 0.82 + close.g * 0.36;
  // Two copies of the scan, one turned and larger, trade places in ragged
  // patches so neither repeat can be followed. The turned one still wraps
  // cleanly every 1920 m.
  vec2 turnedUv = vec2(3.0 * p.x + p.z, 3.0 * p.z - p.x) / 12.0;
  vec2 turnedX = vec2(3.0 * dpx.x + dpx.z, 3.0 * dpx.z - dpx.x) / 12.0;
  vec2 turnedY = vec2(3.0 * dpy.x + dpy.z, 3.0 * dpy.z - dpy.x) / 12.0;
  float swap = smoothstep(0.4, 0.6, texture(uMacro, p.xz / 20.0).a * 0.65 + close.r * 0.35);
  vec3 pebbles = mix(textureGrad(uPebble, p.xz / 2.4, dpx.xz / 2.4, dpy.xz / 2.4).rgb,
    textureGrad(uPebble, turnedUv, turnedX, turnedY).rgb, swap);
  // Blending flattens contrast, so give it back, then let distance settle to the mean.
  vec3 meanPebble = textureLod(uPebble, vec2(0.5), 16.0).rgb;
  float far = smoothstep(22.0, 90.0, distance(p, cameraPosition));
  pebbles = max(meanPebble + (pebbles - meanPebble) * mix(inversesqrt(swap * swap + (1.0 - swap) * (1.0 - swap)), 0.3, far), 0.0);
  pebbles *= 0.74 + close.a * 0.3 + wide.b * 0.22;
  float stony = smoothstep(0.4, 0.6, close.b * 0.75 + smoothstep(1.5, 3.0, p.y) * 0.55);
  vec3 shore = mix(sand, pebbles, stony);
  // A strandline of dry weed, then sand darkened and glossed by the last wave.
  float tide = p.y + (close.r - 0.5) * 0.7;
  shore *= 1.0 - 0.55 * smoothstep(0.16, 0.0, abs(tide - 1.55)) * smoothstep(0.35, 0.65, close.a);
  float wet = smoothstep(1.2, 0.55, tide);
  shore *= mix(vec3(1.0), vec3(0.42, 0.4, 0.37), wet);
  float cover = beach * (1.0 - rockiness);
  ground = mix(ground, shore, cover);
  groundRough = mix(groundRough, mix(0.2, 0.55, stony), wet * cover);
  vec2 n = textureGrad(uPebbleN, p.xz / 2.4, dpx.xz / 2.4, dpy.xz / 2.4).xy * 2.0 - 1.0;
  vec2 m = textureGrad(uPebbleN, turnedUv, turnedX, turnedY).xy * 2.0 - 1.0;
  // Turned back from the second copy's axes.
  n = mix(n, vec2(3.0 * m.x - m.y, m.x + 3.0 * m.y) * 0.316, swap) * (1.0 - far * 0.8);
  grassBump = mix(grassBump, vec3(n.x, 0.0, -n.y) * stony, cover);
}

// Wet, weedy rock just above the water.
float splash = p.y + (close.g - 0.5) * 1.6;
float soaked = (1.0 - smoothstep(0.5, 2.9, splash)) * (1.0 - beach);
float weed = smoothstep(1.7, 0.7, splash) * smoothstep(0.35, 0.7, close.b) * rockiness * (1.0 - beach);
ground = mix(ground, vec3(0.025, 0.045, 0.012), weed * 0.75);
ground *= mix(1.0, 0.34, soaked);
groundRough = mix(groundRough, 0.38, soaked * rockiness);
diffuseColor.rgb = ground;
groundBump = grassBump + rockBump * rockiness * 1.35;
`;
