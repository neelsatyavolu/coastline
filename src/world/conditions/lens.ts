/** What the conditions ask of the final grading pass. Neutral values leave golden untouched. */
export const lens = {
  /** Multiplies the exposure. */
  uExposure: { value: 1 },
  /** Scales the sun's glare and shafts. */
  uGlare: { value: 1 },
  /** Night vision: dark tones turn blue and grey. */
  uNight: { value: 0 },
};
