/** What a feature may ask of the self-driving car to get it past traffic. */
import type { Line } from '../car/pathFollow';

export interface AutopilotPass {
  /** Offset across the road to hold. */
  readonly u: number;
  /** Speed to keep under, m/s. */
  readonly limit?: number;
  /** A line to follow exactly, with the pedals to go with it. It already allows for everything on the road. */
  readonly drive?: { readonly line: Line; readonly throttle: number; readonly brake: number };
}
