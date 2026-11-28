/** How the surroundings throw the exhaust note back. */
export interface Echo {
  /** Seconds before the reflection arrives. */
  readonly delay: number;
  readonly level: number;
  /** Treble the reflecting surface keeps, as a lowpass corner in hertz. */
  readonly tone: number;
}

/** `walls` is 0 in the open to 1 beside a tall rock cut. */
export function echoFor(walls: number, bridge: boolean): Echo {
  if (bridge) return { delay: 0.13, level: 0.2, tone: 1100 };
  const near = Math.max(0, Math.min(1, walls));
  return { delay: 0.1 - 0.062 * near, level: 0.1 + 0.28 * near, tone: 1300 + 1500 * near };
}
