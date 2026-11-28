/** Figures worked out from a car's data. */
import type { CarSpec } from './catalog/types';

/** Torque in Nm at an engine speed, straight lines between the points of the curve. */
export function engineTorque(spec: CarSpec, rpm: number): number {
  const curve = spec.torque;
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i]!;
    if (rpm <= r1) {
      const [r0, t0] = curve[i - 1]!;
      return t0 + (t1 - t0) * Math.max(0, (rpm - r0) / (r1 - r0));
    }
  }
  return curve[curve.length - 1]![1];
}
