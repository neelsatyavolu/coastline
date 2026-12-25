/** What the conditions ask of the final grading pass. Neutral values leave golden untouched. */
export const lens = {
  /** Multiplies the exposure. */
  uExposure: { value: 1 },
  /** Scales the sun's glare and shafts. */
  uGlare: { value: 1 },
  /** Night vision: dark tones turn blue and grey. */
  uNight: { value: 0 },
  /** How far a town's own lights are on: street lamps, windows and signs. */
  uCity: { value: 0 },
  /** What those lamps add to the ground, against how bright it already is: 1 at night. */
  uPools: { value: 0 },
};
