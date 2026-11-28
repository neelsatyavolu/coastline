/** Foam on the water: surf against the shore and rocks, whitecaps and boat wakes. */
import { WAKES } from './uniforms';

export const FOAM_GLSL = /* glsl */ `
uniform sampler2D uFoamMap;
uniform vec4 uWakes[${WAKES}];

/** Foam coverage from how much there should be and the lace it breaks into. */
float lacing(float amount, float pattern) {
  return smoothstep(1.0 - amount, 1.3 - amount * 0.82, pattern) * smoothstep(0.0, 0.18, amount);
}

/** x: surf coverage, y: milky aerated water around it. */
vec2 surfFoam(vec4 shore, float s, float time, float pattern, float drawn, float clump, float torn) {
  if (shore.w <= 0.0 || min(shore.x, shore.y) > 60.0) return vec2(0.0);
  float cycle0 = surfCycle(0.0, s, time);
  float surge = runUp(cycle0);
  // Torn edges, so the ring around a rock is never a neat disc.
  float near = min(shore.x, shore.y * 1.15) + (torn - 0.5) * 9.0 * smoothstep(0.0, 3.0, shore.y);
  // The churned white band hugging cliffs, stacks and ledges.
  float reach = max(0.8, 1.6 + 6.5 * surge + (clump - 0.5) * 10.0);
  // Rings around lone rocks stay lacier than the churn under the cliffs.
  float open_ = step(shore.y, shore.x - 6.0);
  float wash = (1.0 - smoothstep(reach * 0.2, reach + 0.8, near)) * (0.7 + 0.42 * surge) * (1.0 - open_ * 0.16);
  // Old lace drifting farther out, thinning as the next wave comes.
  float veil = (1.0 - smoothstep(5.0, 17.0 + clump * 22.0, near))
    * 0.5 * smoothstep(0.32, 0.72, clump + 0.22 * (1.0 - cycle0));
  // Breakers: a bright lip with a ragged trail, broken into stretches. Noise on
  // the distance keeps the crests from drawing clean contour lines.
  float ragged = shore.x
    + ((clump - 0.5) * 9.0 + (pattern - 0.5) * 1.8) * smoothstep(2.0, 14.0, shore.x);
  float cycle = surfCycle(ragged, s, time);
  float lip = smoothstep(0.76, 0.99, cycle);
  float trail = exp(-cycle * 4.2) * (1.0 - smoothstep(0.5, 0.75, cycle));
  float stretch = smoothstep(0.36, 0.66, clump + 0.2 * sin(s * 0.0736311 + 2.0));
  float zone = (1.0 - smoothstep(16.0, 54.0, shore.x)) * smoothstep(-2.0, 5.0, shore.x);
  float breaker = max(lip * 1.2, trail * 0.88) * zone * stretch;
  // The swell never leaves a standing rock alone: a churned collar at its foot.
  float collar = 1.0 - smoothstep(0.8, 3.0 + surge * 3.0, shore.y + (torn - 0.5) * 3.5);
  // A ragged lapping edge on sand, so the sea never meets the beach in a ruled line.
  float lap = (1.0 - smoothstep(0.5, 5.0 + surge * 3.0, shore.x + (torn - 0.5) * 7.0)) * shore.z;
  float churned = max(max(wash, breaker), collar * (0.88 + 0.2 * surge));
  churned = clamp(max(churned, lap), 0.0, 1.1);
  // The thickest water saturates to mottled white; what drifts off it is drawn
  // out into streaks along the crests.
  float solid = smoothstep(0.58, 1.05, churned) * (0.5 + 0.6 * pattern);
  float cover = max(max(lacing(churned, pattern), solid), lacing(veil, drawn) * 0.8);
  return vec2(min(cover, 1.0), max(churned, veil)) * shore.w;
}

/** Spreading V and churned trail behind each boat. */
float wakeFoam(vec2 p) {
  float total = 0.0;
  for (int i = 0; i < ${WAKES}; i++) {
    vec4 boat = uWakes[i];
    if (boat.w <= 0.0) continue;
    vec2 rel = p - boat.xy;
    vec2 heading = vec2(cos(boat.z), sin(boat.z));
    float along = -dot(rel, heading);
    // The stem stands this far ahead of where the wake is measured from.
    float stem = boat.w * 0.037;
    if (along < -stem - 1.5 || along > boat.w) continue;
    float across = abs(dot(rel, vec2(-heading.y, heading.x)));
    float scale = 0.6 + boat.w / 190.0;
    float fade = 1.0 - clamp(along / boat.w, 0.0, 1.0);
    float arm = exp(-pow((across - max(along, 0.0) * 0.3 - scale) / (scale + along * 0.024), 2.0));
    float churn = exp(-pow(across / (scale * 2.0 + along * 0.03), 2.0));
    total = max(total, (arm * 0.72 + churn * 1.15) * pow(fade, 1.2) * smoothstep(-4.0, 1.0, along));
    // The bow wave: two curls of white peeling off the stem and along the hull.
    float aft = along + stem;
    float curl = exp(-pow((across - aft * 0.48) / (0.3 + aft * 0.13), 2.0));
    total = max(total, curl * 1.25 * smoothstep(-0.6, 0.5, aft) * (1.0 - smoothstep(stem * 1.5, stem * 4.0, aft)));
  }
  return clamp(total, 0.0, 1.0);
}
`;
