/**
 * Shader pieces for a road of 1 to 3 lanes each way. `vLanes` holds the lane
 * count per direction and the distance to the next lane end for traffic on
 * each side; see `buildRoad`. Repeats along the road divide 512 m, where
 * `along` wraps.
 */

export const LANE_PAINT_PARS = /* glsl */ `
varying vec3 vLanes;
float laneSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
// Signed distance to a triangle, negative inside.
float laneTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
    vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
    vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
// A merge arrow in lane space: c metres towards the centre line, a metres ahead.
float mergeArrow(vec2 p) {
  vec2 bend = vec2(0.0, 0.6);
  vec2 end = vec2(0.95, 2.5);
  vec2 dir = normalize(end - bend);
  vec2 side = vec2(dir.y, -dir.x) * 0.6;
  float shaft = min(laneSegment(p, vec2(0.0, -3.4), bend), laneSegment(p, bend, end)) - 0.11;
  float head = laneTriangle(p, end + dir * 1.15, end + side, end - side);
  return min(shaft, head);
}
`;

/** Defines `lanes` and `edge`, the offset from the real road edge as if the road were narrow. */
export const LANE_PAINT_SETUP = /* glsl */ `
float lanes = vLanes.x;
float edge = abs(across) - (lanes - 1.0) * 3.5;
// The nearest lane centre on this side of the road.
float laneIndex = clamp(floor((abs(across) - 0.15) / 3.5), 0.0, max(floor(lanes + 0.02) - 1.0, 0.0));
`;

/** Adds dashed lane dividers and merge arrows to `white`. */
export const LANE_PAINT_MARKS = /* glsl */ `
// A divider appears once the lane beyond it is full width.
float dash16 = step(fract(along / 16.0), 0.25);
for (int k = 1; k <= 2; k++) {
  float opened = step(float(k) + 0.98, lanes);
  white = max(white, stripe(abs(across), 3.65 + float(k - 1) * 3.5, 0.07) * dash16 * opened);
}
// Arrows 50, 100 and 150 m before the outer lane starts to close.
float toEnd = across > 0.0 ? vLanes.y : vLanes.z;
float full = floor(lanes + 0.02);
// A row that jumps from one lane end to the next changes far faster than the road.
bool steady = fwidth(toEnd) < 2.0 * fwidth(along) + 0.001;
float arrowSoft = length(vec2(fwidth(across), fwidth(toEnd))) * 0.6 + 0.01;
if (full >= 2.0 && toEnd > 40.0 && toEnd < 160.0 && steady) {
  float nearest = clamp(floor(toEnd / 50.0 + 0.5), 1.0, 3.0);
  vec2 local = vec2(1.9 + (full - 1.0) * 3.5 - abs(across), nearest * 50.0 - toEnd);
  white = max(white, 1.0 - smoothstep(-arrowSoft, arrowSoft, mergeArrow(local)));
}
`;
