/** Where the wheel camera sits so that it never passes through a barrier. */
export const WHEEL_CAMERA = {
  /** Usual distance out from the car's centre line. */
  x: 1.62,
  /** Any nearer than this and the lens is inside the bodywork. */
  closest: 1.34,
  /** Room needed before it moves back to the sea side. */
  comfortable: 1.55,
  /** Gap kept between the lens and a barrier. */
  clearance: 0.25,
} as const;

export interface WheelOffset {
  /** 1 on the car's right (the sea side, driving south), -1 on its left. */
  readonly side: 1 | -1;
  /** Metres out from the centre line. */
  readonly x: number;
}

/**
 * `right` and `left` are the signed distances across the car from its centre to
 * the barriers on each side (`right` positive, `left` negative).
 */
export function wheelCameraOffset(side: 1 | -1, right: number, left: number): WheelOffset {
  const room = { right: right - WHEEL_CAMERA.clearance, left: -left - WHEEL_CAMERA.clearance };
  let next = side;
  if (next === 1 && room.right < WHEEL_CAMERA.closest) next = -1;
  else if (next === -1 && (room.right >= WHEEL_CAMERA.comfortable || room.left < WHEEL_CAMERA.closest)) next = 1;
  const available = next === 1 ? room.right : room.left;
  return { side: next, x: Math.max(WHEEL_CAMERA.closest, Math.min(WHEEL_CAMERA.x, available)) };
}
