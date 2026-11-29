import { describe, expect, it } from 'vitest';
import { createHealth, hurt, SAFE_FOR, WRECK_FOR } from '../src/net/health';

describe('health in a shared drive', () => {
  it('ignores a touch and takes more from a harder hit', () => {
    expect(hurt(2, 'rear')).toBe(0);
    expect(hurt(20, 'rear')).toBeGreaterThan(hurt(10, 'rear'));
  });

  it('takes least on the nose and most on the flank', () => {
    expect(hurt(15, 'front')).toBeLessThan(hurt(15, 'rear'));
    expect(hurt(15, 'rear')).toBeLessThan(hurt(15, 'left'));
  });

  it('counts one contact once', () => {
    const health = createHealth();
    health.hit(hurt(15, 'rear'), 'rear', 2, 1);
    const after = health.health;
    health.hit(hurt(12, 'rear'), 'rear', 2, 1.2);
    expect(health.health).toBe(after);
    health.hit(hurt(15, 'rear'), 'rear', 2, 3);
    expect(health.health).toBeLessThan(after);
  });

  it('wrecks, names who did it once, and comes back whole and untouchable', () => {
    const health = createHealth();
    health.hit(200, 'left', 3, 10);
    expect(health.health).toBe(0);
    expect(health.step(10)).toEqual({ type: 'wrecked', by: 3 });
    expect(health.step(10.1)).toBeNull();
    expect(health.wrecked).toBe(true);
    expect(health.step(10 + WRECK_FOR)).toEqual({ type: 'back' });
    expect(health.health).toBe(100);
    expect(health.safe(10 + WRECK_FOR + 1)).toBe(true);
    health.hit(50, 'left', 3, 10 + WRECK_FOR + 1);
    expect(health.health).toBe(100);
    expect(health.safe(10 + WRECK_FOR + SAFE_FOR + 0.1)).toBe(false);
  });

  it('credits a barrier finish to whoever hit just before, else to nobody', () => {
    const pushed = createHealth();
    pushed.hit(60, 'rear', 2, 1);
    pushed.hit(60, 'left', 0, 2);
    expect(pushed.step(2)).toEqual({ type: 'wrecked', by: 2 });
    const alone = createHealth();
    alone.hit(60, 'rear', 2, 1);
    alone.hit(60, 'left', 0, 20);
    expect(alone.step(20)).toEqual({ type: 'wrecked', by: 0 });
  });
});
