import { ATMOSPHERE_GLSL } from '../atmosphere';
import { SKY_LOOKUP } from '../sky';
import { SHORE_GLSL } from './shoreField';
import { SURF_GLSL } from './surf';
import { FOAM_GLSL } from './waterFoam';
import { WAVE_GLSL } from './waves';

export const waterFragment = /* glsl */ `
${SKY_LOOKUP}
${ATMOSPHERE_GLSL}
${WAVE_GLSL}
${SURF_GLSL}
${SHORE_GLSL}
${FOAM_GLSL}
uniform sampler2D uChop;
uniform float uTime;
uniform float uDetail;
uniform vec3 uLight;
uniform vec3 uSunColour;
varying vec3 vWorld;
varying vec2 vBase;
varying vec2 vWeather;

vec2 chop(vec2 uv) { return texture(uChop, uv).xy * 2.0 - 1.0; }

void main() {
  vec3 toEye = cameraPosition - vWorld;
  float range = length(toEye);
  vec3 view = toEye / range;
  // Every texture tile divides 1920 m, so moving the origin never shows.
  vec2 p = vBase;
  float s = uOrigin - p.y;
  float footprint = max(length(dFdx(p)), length(dFdy(p)));
  vec4 shore = shoreSample(p);
  float t = uTime;

  // Swell: exact slopes and height from the same waves the mesh rides.
  vec3 swell = vec3(0.0, 1.0, 0.0);
  float height = 0.0;
  float calm = mix(1.0, 0.35 + 0.65 * smoothstep(-2.0, 55.0, min(shore.x, shore.y + 5.0)), shore.w);
  for (int i = 0; i < WAVE_COUNT; i++) {
    vec4 a = WAVE_A[i];
    vec3 b = WAVE_B[i];
    float fade = 1.0 - smoothstep(b.z * 0.16, b.z * 0.5, footprint);
    if (fade <= 0.0) continue;
    float theta = dot(a.xy, p) - a.w * t + b.x;
    float amplitude = a.z * fade * calm;
    float k = length(a.xy);
    float c = cos(theta);
    swell.xz += a.xy * amplitude * sin(theta);
    swell.y -= b.y * k * amplitude * c;
    height += amplitude * c;
  }

  // Large patches: gusts that darken the surface and glassy wind streaks.
  float gust = vWeather.x;
  float streak = texture(uFoamMap, vec2(p.x / 960.0 + t * 0.0012, p.y / 120.0 + 0.31)).b;
  float slick = smoothstep(0.64, 0.82, streak);

  // Kelp beds lie in a band off the rocks, calming the water over them. Their
  // floating blades gather into rafts drawn out along the current.
  float kelp = 0.0;
  float canopy = 0.0;
  float kelpZone = smoothstep(13.0, 26.0, shore.x) * (1.0 - smoothstep(60.0, 135.0, shore.x))
    * (1.0 - shore.z) * shore.w;
  if (kelpZone > 0.0) {
    float bed = texture(uFoamMap, p / 160.0 + vec2(0.37, 0.11)).b * 0.55
      + texture(uFoamMap, p.yx / 48.0 + vec2(0.13, 0.57)).b * 0.45;
    kelp = smoothstep(0.5, 0.7, bed) * kelpZone;
    vec2 sway = vec2(sin(t * 0.7 + p.y * 0.13), cos(t * 0.55 + p.x * 0.11)) * 0.04;
    float rafts = texture(uFoamMap, vec2(p.x / 15.0, p.y / 30.0) + sway * 0.5).b;
    float blades = texture(uFoamMap, vec2(p.x / 2.0, p.y / 5.0) + sway * 3.0).g * 0.55
      + texture(uFoamMap, vec2(p.y / 3.0, p.x / 8.0) - sway * 2.0).g * 0.45;
    // Seen from far off the blades merge into a broken stain.
    blades = mix(blades, 0.5, smoothstep(0.1, 0.7, footprint));
    canopy = smoothstep(0.52, 0.7, rafts * 0.52 + blades * 0.48 + (kelp - 0.75) * 0.3)
      * smoothstep(0.05, 0.5, kelp);
  }

  float ripple = mix(1.0, 0.38, slick) * (0.62 + 0.8 * gust) * (1.0 - kelp * 0.65);
  vec2 wind = vec2(0.021, 0.004);
  vec2 broad = chop(p / 96.0 + t * wind);
  vec2 turned = chop(vec2(p.x + p.y, p.y - p.x) / 40.0 + t * vec2(0.044, -0.019));
  vec2 slope = broad * 0.1 + vec2(turned.x - turned.y, turned.x + turned.y) * 0.085;
  vec2 shortWaves = chop(p / 15.0 + t * vec2(0.105, 0.047));
  slope += shortWaves * 0.12;
  vec2 fine = vec2(0.0);
  float closeUp = uDetail * (1.0 - smoothstep(0.05, 0.4, footprint));
  if (closeUp > 0.0) {
    fine = chop(vec2(p.y, p.x) / 4.0 + t * vec2(-0.17, 0.27)).yx * closeUp;
    slope += fine * 0.085;
  }
  slope *= ripple;
  vec3 normal = normalize(vec3(swell.x - slope.x, max(swell.y, 0.3), swell.z - slope.y));
  // Facets turned away from the eye would be hidden behind nearer ones.
  float facing = dot(normal, view);
  if (facing < 0.04) normal = normalize(normal + view * (0.04 - facing));
  facing = max(dot(normal, view), 0.04);

  // Slopes too small to draw at range still blur and lift the reflection.
  float rough = mix(0.07, 0.2, smoothstep(40.0, 1700.0, range)) * mix(1.0, 0.5, slick) * (0.75 + 0.5 * gust);
  vec3 reflected = reflect(-view, normal);
  reflected.y = abs(reflected.y) + rough * 0.9 + 0.008;
  reflected = normalize(reflected);
  vec3 skyColour = min(textureLod(uSkyMap, skyUv(reflected), 1.6 + rough * 11.0).rgb, vec3(2.4));
  // The bright sky round the sun is held down as it is overhead, or the whole
  // sunward sea turns to silver.
  float glare = max(dot(skyColour, vec3(0.2126, 0.7152, 0.0722)) - 0.45, 0.0);
  skyColour *= vec3(0.46, 0.6, 0.8) / (1.0 + glare * 0.8);
  // The cliffs stand in the reflection close inshore.
  float flatLength = max(length(reflected.xz), 0.001);
  float landward = -reflected.x / flatLength;
  if (landward > 0.0 && shore.w > 0.0) {
    float rise = reflected.y / flatLength * (max(shore.x, 0.0) / max(landward, 0.3) + 5.0);
    float hidden = (1.0 - smoothstep(7.0, 21.0, rise)) * smoothstep(0.0, 0.45, landward)
      * (1.0 - smoothstep(45.0, 150.0, shore.x)) * shore.w;
    skyColour = mix(skyColour, vec3(0.034, 0.03, 0.022), hidden * 0.88);
  }
  // Capped, or the grazing sea mirrors the sky and the horizon disappears.
  float fresnel = min(0.02 + (0.98 - rough * 1.6) * pow(1.0 - facing, 5.0),
    mix(0.55, 0.44, smoothstep(60.0, 900.0, range)));

  // The body of the water: navy offshore, turquoise over the shallows.
  float clump = texture(uFoamMap, p / 60.0 + t * vec2(0.006, 0.001)).b;
  float cloud = vWeather.y;
  vec3 body = mix(vec3(0.0022, 0.017, 0.040), vec3(0.0035, 0.034, 0.056), cloud);
  float inshore = mix(400.0, min(shore.x, shore.y + 7.0), shore.w);
  float shallow = 1.0 - smoothstep(2.0, 62.0, inshore + (clump - 0.5) * 38.0);
  body = mix(body, vec3(0.005, 0.105, 0.098), shallow);
  float bottom = 1.0 - smoothstep(0.0, 17.0, inshore + (clump - 0.5) * 14.0);
  if (bottom > 0.0) {
    // The seabed shows through: dark reef, or pale sand in the coves.
    vec2 bend = p + normal.xz * 3.5;
    float reef = texture(uFoamMap, bend / 24.0).b * 0.6 + texture(uFoamMap, bend.yx / 8.0).g * 0.4;
    vec3 floorColour = mix(vec3(0.006, 0.019, 0.015), vec3(0.024, 0.068, 0.048), smoothstep(0.35, 0.75, reef));
    floorColour = mix(floorColour, vec3(0.13, 0.19, 0.12) * (0.75 + reef * 0.5), shore.z);
    body = mix(body, floorColour, bottom * 0.8);
  }
  body = mix(body, vec3(0.012, 0.028, 0.012), kelp * 0.55);
  body *= 0.8 + 0.45 * max(dot(normal, uLight), 0.0);

  // Light through the backs of the waves, strongest looking into the sun.
  vec2 viewFlat = normalize(-toEye.xz);
  float intoSun = max(dot(viewFlat, normalize(uLight.xz)), 0.0);
  float crest = clamp(height * 0.85 + 0.42, 0.0, 1.0);
  float leaning = clamp(dot(normal.xz, -viewFlat) * 4.0 + 0.15, 0.0, 1.0);
  vec3 glow = vec3(0.002, 0.07, 0.078) * uSunColour * crest * crest * leaning
    * (0.22 + 1.5 * intoSun * intoSun) * (1.0 - smoothstep(150.0, 900.0, range));

  vec3 colour = mix(body + glow, skyColour, clamp(fresnel, 0.0, 1.0));

  // Sun glitter: the chance that a facet faces halfway between eye and sun.
  vec3 halfway = normalize(view + uLight);
  float nh = max(dot(normal, halfway), 0.2);
  float spread = mix(0.011, 0.04, smoothstep(40.0, 2600.0, range)) * mix(1.0, 0.55, slick);
  float chance = exp(-(1.0 - nh * nh) / (nh * nh * spread)) / (3.14159 * spread * nh * nh * nh * nh);
  float schlick = 0.02 + 0.98 * pow(1.0 - max(dot(view, halfway), 0.0), 5.0);
  float glitter = min(chance * schlick / (4.0 * max(facing, 0.14)) * 3.4, 6.0);
  // Moving crests and troughs break the sun path into separate glints, with
  // long dark bars that survive where the small waves blur together at range.
  float twinkle = texture(uChop, p / 12.0 + t * vec2(0.09, -0.05)).z
    + texture(uChop, p.yx / 40.0 - t * vec2(0.031, 0.043)).z - 1.0;
  float bars = texture(uFoamMap, vec2(p.x / 96.0 + t * 0.006, p.y / 320.0)).b - 0.62;
  glitter *= (0.07 + 1.5 * smoothstep(-0.08, 0.34, twinkle)) * clamp(0.85 + bars * 1.5, 0.3, 1.25);
  if (closeUp > 0.0) {
    vec3 sparkNormal = normalize(normal + vec3(-fine.x, 0.0, -fine.y) * 0.2);
    glitter += pow(max(dot(reflect(-view, sparkNormal), uLight), 0.0), 650.0) * 18.0 * closeUp;
  }
  float sheen = pow(max(dot(reflected, uLight), 0.0), 16.0) * 0.07;
  // The low sun's path on the water is warmer than its light on land.
  vec3 pathColour = uSunColour * vec3(1.0, 0.82, 0.58);
  colour += pathColour * (glitter + sheen) * (1.0 - canopy * 0.92) * (0.7 + 0.5 * cloud);

  vec3 frond = mix(vec3(0.028, 0.032, 0.006), vec3(0.14, 0.085, 0.012), clump)
    * (0.65 + 0.9 * max(dot(normal, uLight), 0.0));
  colour = mix(colour, frond + skyColour * fresnel * 0.3 + uSunColour * glitter * 0.04, canopy * 0.84);

  // Whitecaps tear off the higher crests where the wind gusts.
  // Short streaks lying along the crests, only where a broad gust allows.
  float capGust = texture(uFoamMap, p / 128.0 + t * vec2(0.016, 0.003)).b;
  float capShape = texture(uFoamMap, vec2(p.x / 12.0 + t * 0.24, p.y / 48.0)).b;
  float capNoise = capGust * 0.36 + capShape * 0.52 + clamp(height, -0.8, 1.0) * 0.2 + (gust - 0.5) * 0.18;
  float cap = smoothstep(0.74, 0.87, capNoise) * mix(1.0, smoothstep(24.0, 70.0, shore.x), shore.w) * (1.0 - slick);
  float wake = wakeFoam(p);
  float foam = 0.0;
  float bubbles = 0.5;
  // Open water, which is most of the picture, skips the lace altogether.
  if (cap > 0.0 || wake > 0.0 || (shore.w > 0.0 && min(shore.x, shore.y) < 60.0)) {
    // Sharper gradients keep the lace from greying into flat patches at range.
    vec2 dx = dFdx(p) * 0.62;
    vec2 dy = dFdy(p) * 0.62;
    float lace = textureGrad(uFoamMap, p / 16.0 + t * vec2(0.012, 0.007) + normal.xz * 0.03, dx / 16.0, dy / 16.0).r;
    bubbles = textureGrad(uFoamMap, p.yx / 5.0 - t * vec2(0.021, 0.015), dx.yx / 5.0, dy.yx / 5.0).r;
    float pattern = lace * 0.64 + bubbles * 0.36;
    float torn = textureGrad(uFoamMap, p.yx / 20.0 + t * vec2(0.018, -0.011), dx.yx / 20.0, dy.yx / 20.0).b;
    // Long thin threads lying parallel to the shore, which runs along Z.
    vec2 pull = vec2(p.x / 8.0 + torn * 0.35, p.y / 40.0);
    float threads = textureGrad(uFoamMap, pull + t * vec2(0.011, 0.003), dx / vec2(8.0, 40.0), dy / vec2(8.0, 40.0)).r;
    vec2 surf = surfFoam(shore, s, t, pattern, threads * 0.75 + bubbles * 0.25, clump, torn);
    colour = mix(colour, vec3(0.012, 0.15, 0.14) * (0.5 + uSunColour), clamp(surf.y, 0.0, 1.0) * 0.28);
    foam = max(surf.x, cap * smoothstep(0.28, 0.78, pattern + cap * 0.22));
    foam = max(foam, lacing(wake, pattern * 0.8 + 0.1));
  }

  vec3 foamColour = (vec3(0.3, 0.37, 0.46) + uSunColour * (0.34 + 0.62 * max(dot(normal, uLight), 0.0)))
    * (0.7 + 0.45 * bubbles);
  colour = mix(colour, foamColour, foam * 0.95);
  // Less haze than on land: the sea stays darker than the sky right to the
  // horizon, which is what draws that line.
  vec3 hazy = applyHaze(colour, mix(cameraPosition, vWorld, 0.7));
  gl_FragColor = vec4(mix(colour, hazy, 0.55), 1.0);
}`;
