/** Rival races in the running game: the director, its car and gate, contact and the panel. */
import * as THREE from 'three';
import { createContactLog } from '../game/events';
import type { FeatureFactory } from '../game/feature';
import { collide } from '../traffic/sim/collision';
import { headroom } from '../traffic/sim/headroom';
import { nearestLane } from '../traffic/sim/lanes';
import { PATIENCE, type Vehicle } from '../traffic/sim/state';
import { element } from '../ui/hud';
import { roadHeading, toRoadCoords } from '../world/road';
import { createDirector, panelFor } from './director';
import { createGate } from './gate';
import { createRacePanel } from './racePanel';
import { createRivalModel } from './rivalModel';

/**
 * The rival as traffic sees it: in the lane it is in, and pulled over while it
 * waits on the shoulder, so nobody takes it for a car joining their lane.
 */
const asTraffic = (rival: Vehicle): Vehicle => ({
  ...rival, lane: nearestLane(rival.u, 1), held: rival.v === 0 ? PATIENCE : 0,
});

/** How far behind a rival in its lane the self-driving car starts to hold back, m. */
const AUTOPILOT_ROOM = 40;

export const createRaceFeature: FeatureFactory = async ({ loader, sky, events }) => {
  const sun = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z] as const;
  const [model, gate] = await Promise.all([createRivalModel(loader, sun), createGate()]);
  const director = createDirector();
  const panel = createRacePanel(element('hud'));
  const group = new THREE.Group();
  group.add(model.group, gate.group);
  /** The last race's finish, left standing while its result is on screen. */
  let finish: number | null = null;
  let crash = 0;
  let prevPhase: 'countdown' | 'racing' | null = null;
  let prevCount: number | null = null;
  /** Bumps into the rival count as crashes, once per contact, as with traffic. */
  const contacts = createContactLog();
  let time = 0;

  return {
    group,
    interact: () => director.interact(),
    update(frame) {
      const { car, dt } = frame;
      const { s, u } = toRoadCoords(car.x, car.z);
      const reported = director.step({
        dt, s, u, speed: frame.speed, forward: Math.cos(car.heading - roadHeading(s)) > 0,
        selfDriving: frame.selfDriving, busted: frame.happened.some((e) => e.type === 'busted'),
        around: frame.vehicles().filter((v) => v.id !== director.rival?.id),
      });
      for (const event of reported) {
        events.emit(event);
        if (event.type === 'race') {
          if (event.outcome === 'won') frame.audio?.event({ type: 'race', cue: 'win' });
          else if (event.outcome === 'lost') frame.audio?.event({ type: 'race', cue: 'lose' });
        }
      }
      if (crash > 0) {
        frame.audio?.event({ type: 'vehicleCrash', speed: crash, heavy: crash >= 12, glass: crash >= 14 });
        crash = 0;
      }
      const { race, rival, notice } = director;
      if (race?.phase === 'countdown') {
        const count = Math.ceil(race.count - 1e-6);
        if (count >= 1 && count !== prevCount) {
          prevCount = count;
          frame.audio?.event({ type: 'race', cue: 'beep' });
        }
        prevPhase = 'countdown';
      } else if (race?.phase === 'racing') {
        if (prevPhase === 'countdown') frame.audio?.event({ type: 'race', cue: 'go' });
        prevPhase = 'racing';
        prevCount = null;
      } else {
        prevPhase = null;
        prevCount = null;
      }
      finish = race?.finish ?? (notice ? finish : null);
      gate.show(finish, frame.originS);
      model.update(rival, {
        originS: frame.originS, time: frame.time, dt, camera: frame.camera,
        waiting: rival !== null && rival.v === 0,
        // Photo mode freezes the scene; a game marker has no place in a photo.
        marked: group.parent?.userData.frozen !== true,
      });
      panel.show(panelFor(director, frame.units));
    },
    collide(car, dt, spec) {
      time += dt;
      const rival = director.rival;
      const hit = rival && collide(spec, car, rival);
      if (!hit) return null;
      if (contacts.touch('rival', hit.closing, time)) {
        events.emit({ type: 'crash', target: 'traffic', speed: hit.closing, id: rival.id });
      }
      director.bump(hit.vehicle);
      const impact = hit.closing > 1.2 ? hit.closing : 0;
      crash = Math.max(crash, impact);
      return { car: hit.player, impact };
    },
    autopilotLimit(car) {
      const rival = director.rival;
      if (!rival) return null;
      const { s, u } = toRoadCoords(car.x, car.z);
      const gap = rival.s - s;
      return gap > 0 && gap < AUTOPILOT_ROOM && Math.abs(rival.u - u) < 2.4 ? Math.max(0, rival.v - 1) : null;
    },
    vehicles: () => (director.rival ? [asTraffic(director.rival)] : []),
    headroom: (x, z) => (director.rival ? headroom([director.rival], x, z) : 0),
    mapMarkers() {
      const rival = director.rival;
      return rival ? [{ s: rival.s, u: rival.u, dir: 1, kind: 'rival' }] : [];
    },
  };
};
