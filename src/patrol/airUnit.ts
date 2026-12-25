/** The helicopter that joins the last call of a shift: it keeps its searchlight on the suspect, which makes them harder to lose. */
import type { PoliceAudioState } from '../audio/types';
import type { CarState } from '../car/physics';
import { heliRange, launchHeli, stepHeli, type Heli, type Target } from '../police/helicopter';
import { createHeliRender } from '../police/heliRender';
import { heliSound } from '../police/sound';

/** Seconds into the chase before it is sent. */
const SENT = 3;
/** Strength of its light among street lamps. */
const NIGHT = 5;
/** Flies this many seconds of the suspect's speed further up the road, up to so many metres, to be in view over it. */
const AHEAD = 1.2;
const FURTHEST = 45;
/** It is already near when it is sent, this far behind them, m. */
const NEAR = 320;
/** Out of sight and earshot, m. */
const GONE = 900;

const targetOf = (car: CarState): Target => {
  const c = Math.cos(car.heading), s = Math.sin(car.heading);
  return { x: car.x, z: car.z, vx: s * car.vf + c * car.vr, vz: s * car.vr - c * car.vf, hidden: false };
};

export type AirNews = 'sent' | 'sees' | null;

export function createAirUnit() {
  const render = createHeliRender(NIGHT);
  let heli: Heli | null = null;
  let spotted = false;

  return {
    group: render.group,
    get sees() { return !!heli?.sees; },
    get sound(): PoliceAudioState['helicopter'] {
      if (!heli) return null;
      const { x, y, z, vx, vz } = heliSound(heli);
      return { active: true, pos: [x, y, z], vel: [vx, 0, vz] };
    },
    /** `wanted` while the chase it belongs to, or the arrest, is on. Tells what is worth a word on the radio. */
    update(wanted: boolean, elapsed: number, suspect: CarState, originS: number, dt: number): AirNews {
      let news: AirNews = null;
      const target = targetOf(suspect);
      if (wanted && !heli && elapsed > SENT) {
        heli = {
          ...launchHeli(target, suspect.heading),
          x: target.x - Math.sin(suspect.heading) * NEAR, z: target.z + Math.cos(suspect.heading) * NEAR,
        };
        news = 'sent';
      }
      if (heli) {
        if (!wanted && !heli.leaving) heli = { ...heli, leaving: true };
        const speed = Math.hypot(target.vx, target.vz);
        const ahead = Math.min(AHEAD, FURTHEST / Math.max(speed, 1));
        heli = stepHeli(heli, { ...target, x: target.x + target.vx * ahead, z: target.z + target.vz * ahead }, dt);
        if (heli.sees && !spotted) {
          spotted = true;
          news = 'sees';
        }
        if (heli.leaving && heliRange(heli, target) > GONE) heli = null;
      }
      render.update(heli, heli?.sees ? target : null, originS);
      return news;
    },
    clear(): void {
      heli = null;
      spotted = false;
      render.group.visible = false;
    },
  };
}
