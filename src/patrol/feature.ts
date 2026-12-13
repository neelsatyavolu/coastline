import * as THREE from 'three';
import { createCarModel } from '../car/carModel';
import { SUPRA } from '../car/catalog/supra';
import { createWear } from '../car/damage/visuals';
import { createEffects } from '../car/effects';
import { speedOf, type CarState } from '../car/physics';
import { createTargetMarker } from '../challenges/rivalModel';
import { CRASH_SPEED } from '../game/events';
import type { FeatureFactory } from '../game/feature';
import { interpolate, STEP } from '../game/simulation';
import { lapTime } from '../race/level';
import { headroom } from '../traffic/sim/headroom';
import type { Vehicle } from '../traffic/sim/state';
import { element, speedIn } from '../ui/hud';
import { roadY } from '../world/road';
import { asTraffic } from './driver';
import { createPursuit, HOLD, LOSE, rolling } from './pursuit';

export const createPatrolFeature: FeatureFactory = async ({ loader, features }) => {
  const traffic = features?.find((f) => f.trafficSim)?.trafficSim;
  if (!traffic) throw new Error('Highway patrol needs the traffic simulation.');
  const model = await createCarModel(loader, SUPRA);
  const wear = createWear(model, SUPRA);
  const effects = createEffects();
  const marker = createTargetMarker();
  const group = new THREE.Group();
  group.add(model.root, wear.group, effects.group, marker);
  group.visible = false;
  const velocity = new THREE.Vector3();
  const title = element('pursuit-title');
  const detail = element('pursuit-detail');
  const status = element('pursuit-status');
  const panel = element('pursuit');
  const tones = ['wail', 'yelp', 'phaser', 'off'] as const;
  let tone = 0;
  let pursuit: ReturnType<typeof createPursuit> | undefined;
  let before: CarState;
  let shown: Vehicle[] = [];
  let carry = 0;
  let origin = 0;
  let crash = 0;
  let jolt = 0;
  let finished = false;

  return {
    group,
    reset(car) {
      if (!car.vf) return;
      before = rolling(SUPRA.spec, -car.z + 30, 27);
      pursuit = createPursuit(traffic, before);
      shown = [asTraffic(before)];
      traffic.others = shown;
      carry = crash = jolt = tone = 0;
      finished = false;
    },
    interact() { tone = (tone + 1) % tones.length; },
    vehicles: () => shown,
    mapMarkers: () => shown.map(({ s, u }) => ({ s, u, kind: 'rival' })),
    headroom: (x, z) => headroom(shown, x, z),
    jolt() {
      const hit = jolt;
      jolt = 0;
      return hit;
    },
    collide(car, dt, spec) {
      if (!pursuit) return null;
      before = pursuit.suspect;
      carry -= dt;
      const hit = pursuit.step(car, spec, dt);
      crash = Math.max(crash, pursuit.impact);
      if (!hit) return null;
      const impact = hit.closing > CRASH_SPEED ? hit.closing : 0;
      jolt = Math.max(jolt, impact);
      return { car: hit.car, impact };
    },
    update(frame) {
      if (!pursuit) return;
      const { dt, car, carS, originS, units, audio, renderHeight } = frame;
      carry = Math.max(0, Math.min(STEP, carry + dt));
      const suspect = interpolate(before, pursuit.suspect, carry / STEP);
      const speed = speedOf(suspect);
      const gap = Math.hypot(suspect.x - car.x, suspect.z - car.z);
      const { outcome, telemetry } = pursuit;
      group.visible = outcome !== 'escaped';
      shown = group.visible ? [asTraffic(suspect)] : [];
      model.update(suspect, originS, dt, {
        sunVisibility: 1, offroad: telemetry?.offroad ?? 0,
        readout: { speed: speedIn(units, speed), unit: units === 'mph' ? 'mph' : 'km/h',
          gear: String(suspect.drivetrain.gear), revs: suspect.drivetrain.rpm / SUPRA.spec.redlineRpm },
      });
      wear.update({ car: suspect, damage: pursuit.damage, dt, originS, cockpit: false, renderHeight });
      if (origin !== originS) effects.shift(originS - origin);
      origin = originS;
      velocity.set(Math.sin(suspect.heading) * suspect.vf + Math.cos(suspect.heading) * suspect.vr, 0,
        -Math.cos(suspect.heading) * suspect.vf + Math.sin(suspect.heading) * suspect.vr);
      effects.update(dt, {
        contacts: model.rearContacts, speed, velocity, car: suspect, spec: SUPRA.spec, position: model.root.position,
        slip: telemetry?.slip ?? 0, offroad: telemetry?.offroad ?? 0, scrape: telemetry?.scrape ?? 0, impact: crash, renderHeight,
      });
      marker.visible = !outcome && !group.parent?.userData.frozen;
      marker.scale.setScalar(0.45 + gap * 0.014);
      marker.position.copy(model.root.position);
      marker.position.y += 1.65 + marker.scale.x / 2;

      const siren = outcome ? 'off' : tones[tone]!;
      audio?.police({ units: [{
        id: 1, pos: [car.x, roadY(carS) + 1.5, car.z], siren,
        vel: [Math.sin(car.heading) * car.vf + Math.cos(car.heading) * car.vr, 0,
          -Math.cos(car.heading) * car.vf + Math.sin(car.heading) * car.vr],
      }], helicopter: null });
      if (crash > CRASH_SPEED && gap < 100) {
        const speed = crash * Math.min(1, 14 / gap);
        audio?.event({ type: 'vehicleCrash', speed, heavy: speed >= 12, glass: speed >= 14 });
      }
      crash = 0;
      if (outcome && !finished) {
        audio?.event({ type: 'race', cue: outcome === 'caught' ? 'win' : 'lose' });
        finished = true;
      }

      const distance = units === 'mph' ? Math.round(gap * 3.281) + ' ft' : Math.round(gap) + ' m';
      const direction = suspect.z > car.z ? 'behind' : 'ahead';
      panel.hidden = false;
      panel.classList.toggle('losing', pursuit.lost > 0);
      title.textContent = outcome === 'caught' ? 'Suspect stopped' : outcome ? 'Suspect escaped' : 'Toyota Supra';
      detail.textContent = outcome ? 'Pursuit time  ' + lapTime(pursuit.elapsed)
        : distance + ' ' + direction + '  ·  ' + speedIn(units, speed) + (units === 'mph' ? ' mph' : ' km/h');
      status.textContent = outcome ? 'R / X  ·  New pursuit'
        : pursuit.lost ? 'Losing sight  ·  ' + Math.ceil(LOSE - pursuit.lost) + ' s'
        : pursuit.held ? 'Hold position  ·  ' + (HOLD - pursuit.held).toFixed(1) + ' s'
        : speed < 2 ? 'Stop close to the suspect'
        : 'Siren  ·  ' + (siren === 'phaser' ? 'piercer' : siren) + '  ·  Enter / B';
    },
  };
};
