import { describe, expect, it } from 'vitest';
import { createGradePass } from '../src/render/grade';
import { SHAFT_SOURCE_GATE } from '../src/render/shafts';

describe('grading pass', () => {
  it('never lets stacked glows turn the sun shafts negative', () => {
    // Additive materials push the scene alpha past 1 where they overlap the sky.
    const shader = createGradePass().fragmentShader;
    expect(shader).toContain('clamp(seen.a, 0.0, 1.0)');
    expect(shader).not.toMatch(/\* seen\.a\b/);
  });

  it('keeps the shaft source from going negative for the same reason', () => {
    expect(SHAFT_SOURCE_GATE).toBe('clamp(1.0 - c.a, 0.0, 1.0)');
  });
});
