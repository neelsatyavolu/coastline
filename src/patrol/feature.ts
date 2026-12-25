import * as THREE from 'three';
import type { PoliceAudioState, SirenMode } from '../audio/types';
import { createCarModel, type CarModel } from '../car/carModel';
import type { CarEntry } from '../car/catalog/types';
import { createWear, type Wear } from '../car/damage/visuals';
import { createEffects } from '../car/effects';
import { speedOf, type CarState } from '../car/physics';
import { createTargetMarker } from '../challenges/rivalModel';
import { CRASH_SPEED } from '../game/events';
import type { FeatureFactory } from '../game/feature';
import { interpolate, STEP } from '../game/simulation';
import { asTraffic as policeTraffic } from '../police/asTraffic';
import { createUnit } from '../police/driver';
import { createPoliceRender } from '../police/render';
import { lapTime } from '../race/level';
import { headroom } from '../traffic/sim/headroom';
import { worldX, type Vehicle } from '../traffic/sim/state';
import { specOf } from '../traffic/specs';
import { element, speedIn } from '../ui/hud';
import { roadHeading, roadY, toRoadCoords } from '../world/road';
import { createPursuit, HOLD, LOSE, OPENING, rolling, suspectFor } from './pursuit';
import { clickedCar } from './pick';
import { asTraffic, createRadar, fleeingVehicle, lightUp, vehicleName } from './roadside';
import { createSiren } from './siren';

const BACKUP_ID = -2;

function sirenAt(id: number, car: CarState, siren: SirenMode): PoliceAudioState['units'][number] {
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  return {
    id, siren, pos: [car.x, roadY(-car.z) + 1.5, car.z],
    vel: [sin * car.vf + cos * car.vr, 0, -cos * car.vf + sin * car.vr],
  };
}

export const createPatrolFeature: FeatureFactory = async ({ loader, renderer, features, entry }) => {
  const fleet = features?.find((f) => f.trafficSim);
  const traffic = fleet?.trafficSim;
  if (!traffic) throw new Error('Highway patrol needs the traffic simulation.');
  // The opening suspect's car, loaded once per kind of cruiser that needs it.
  const bodies = new Map<string, Promise<{ entry: CarEntry; name: string; model: CarModel; wear: Wear }>>();
  const loadBody = (cruiser: string) => {
    const suspect = suspectFor(cruiser);
    let body = bodies.get(suspect.entry.spec.id);
    if (!body) {
      body = createCarModel(loader, suspect.entry).then((model) => ({ ...suspect, model, wear: createWear(model, suspect.entry) }));
      bodies.set(suspect.entry.spec.id, body);
    }
    return body;
  };
  let body = await loadBody(entry?.spec.id ?? 'patrol');
  let ready = body;
  let { model, wear } = body;
  const effects = createEffects();
  const marker = createTargetMarker();
  const group = new THREE.Group();
  const support = createPoliceRender(loader, renderer);
  const supra = new THREE.Group();
  supra.add(model.root, wear.group);
  group.add(supra, effects.group, marker, support.group);
  let cruiser = entry?.spec.id ?? 'patrol';
  group.visible = false;
  const velocity = new THREE.Vector3();
  const title = element('pursuit-title');
  const detail = element('pursuit-detail');
  const status = element('pursuit-status');
  const panel = element('pursuit');
  const backupStatus = element('pursuit-backup');
  let controller = createSiren();
  let pursuit: ReturnType<typeof createPursuit> | undefined;
  let before: CarState;
  let previousBackup: CarState | undefined;
  let shown: Vehicle[] = [];
  let carry = 0;
  let origin = 0;
  let crash = 0;
  let jolt = 0;
  let finished = false;
  let radar = createRadar();
  let source: Vehicle | undefined;
  let wheel = 0;
  const seed = () => Math.floor(Math.random() * 0x100000000);
  const name = () => source ? vehicleName(source) : body.name;

  return {
    group,
    reset(car) {
      previousBackup = source = undefined;
      radar = createRadar();
      carry = crash = jolt = wheel = 0;
      controller = createSiren();
      finished = false;
      traffic.watching = car.vf === 0;
      traffic.pursued = null;
      traffic.fleeing = null;
      // Swapped only between chases, so the car drawn is always the one the chase drives.
      if (ready !== body) {
        supra.remove(model.root, wear.group);
        body = ready;
        ({ model, wear } = body);
        supra.add(model.root, wear.group);
      }
      if (traffic.watching) {
        pursuit = undefined;
        shown = [];
      } else {
        before = rolling(body.entry.spec, -car.z + OPENING.lead, OPENING.suspect);
        pursuit = createPursuit(traffic, before, seed(), body.entry.spec);
        shown = [asTraffic(before)];
      }
      traffic.others = shown;
    },
    carChanged(next) {
      // A car swap leaves the cruiser at rest on patrol, so the next opening chase starts with the new suspect.
      const asked = cruiser = next.spec.id;
      loadBody(asked).then((loaded) => {
        if (cruiser === asked) ready = loaded;
      }).catch((error) => console.error('The pursuit suspect\'s car could not be loaded.', error));
    },
    patrolReport(cruiser) {
      const scanned = radar.selected;
      return traffic.watching ? {
        watching: true, name: scanned && vehicleName(scanned), speed: scanned && Math.hypot(scanned.v, scanned.vu),
      } : pursuit && {
        watching: false, name: name(), cruiser, car: pursuit.suspect, outcome: pursuit.outcome,
        disabled: pursuit.disabled, held: pursuit.held, siren: pursuit.outcome ? 'Off' : controller.label,
      };
    },
    cycleTarget(direction) {
      if (traffic.watching) radar.cycle(direction);
    },
    pickTarget(ray) {
      if (!traffic.watching) return;
      const id = clickedCar(ray, fleet?.vehicles?.() ?? []);
      const current = radar;
      return () => current.pick(id);
    },
    interact() {
      if (!traffic.watching) {
        controller.cycle();
        return;
      }
      const scanned = radar.selected;
      if (!scanned) return;
      source = traffic.take(scanned.id);
      if (!source) return;
      const roll = seed();
      const target = lightUp(source, roll);
      wheel = source.wheel;
      before = target.start;
      pursuit = createPursuit(traffic, before, roll, target.spec, target.cruise);
      traffic.watching = false;
      traffic.pursued = source;
      traffic.others = shown = [source];
      radar = createRadar();
    },
    vehicles: () => shown,
    mapMarkers() {
      const scanned = radar.selected;
      return scanned ? [{ s: scanned.s, u: scanned.u, kind: 'rival' }]
        : shown.map(({ s, u, id }) => ({ s, u, kind: id === BACKUP_ID ? 'police' : 'rival' }));
    },
    headroom: (x, z) => headroom(shown, x, z),
    jolt() {
      const hit = jolt;
      jolt = 0;
      return hit;
    },
    collide(car, dt, spec) {
      if (traffic.watching) radar.scan(traffic.vehicles, car, dt);
      if (!pursuit) return null;
      before = pursuit.suspect;
      carry -= dt;
      previousBackup = pursuit.backup?.car;
      const hit = pursuit.step(car, spec, dt, support.has('cruiser'));
      if (source) {
        wheel += pursuit.suspect.vf * dt;
        traffic.pursued = pursuit.outcome === 'escaped' ? null : fleeingVehicle(source, pursuit.suspect, wheel);
      }
      crash = Math.max(crash, pursuit.impact);
      if (!hit) return null;
      const impact = hit.closing > CRASH_SPEED ? hit.closing : 0;
      jolt = Math.max(jolt, impact);
      return { car: hit.car, impact };
    },
    update(frame) {
      support.prepare(group.parent, ['cruiser']);
      const { dt, car, carS, originS, units, audio, renderHeight } = frame;
      if (!pursuit && !traffic.watching) return;
      document.body.classList.toggle('patrol-cockpit', frame.view === 'cockpit');
      panel.hidden = false;
      if (!pursuit) {
        const scanned = radar.selected;
        group.visible = true;
        supra.visible = effects.group.visible = false;
        support.update([], originS, frame.time, dt);
        audio?.police({ units: frame.horn ? [sirenAt(1, car, 'horn')] : [], helicopter: null, volume: frame.sirenVolume });
        marker.visible = !!scanned && !group.parent?.userData.frozen;
        panel.classList.remove('losing');
        backupStatus.hidden = false;
        backupStatus.textContent = 'Click a car or use Z / X or D-pad ← →';
        title.textContent = radar.manual && scanned ? 'Target locked' : 'Roadside patrol';
        if (scanned) {
          const speed = speedIn(units, Math.hypot(scanned.v, scanned.vu));
          const gap = Math.hypot(worldX(scanned) - car.x, -scanned.s - car.z);
          const distance = units === 'mph' ? Math.round(gap * 3.281) + ' ft' : Math.round(gap) + ' m';
          detail.textContent = vehicleName(scanned) + ' · ' + speed + (units === 'mph' ? ' mph' : ' km/h') + ' · ' + distance;
          status.textContent = 'Enter / B  ·  Light up';
          marker.scale.setScalar(0.5 + gap * 0.022);
          marker.position.set(worldX(scanned), roadY(scanned.s) + specOf(scanned.kind).height + 0.6 + marker.scale.x / 2, originS - scanned.s);
        } else {
          detail.textContent = radar.manual ? 'No car selected' : 'Watching traffic';
          status.textContent = radar.manual ? 'Select another car' : 'Wait for a passing driver';
        }
        return;
      }
      carry = Math.max(0, Math.min(STEP, carry + dt));
      const suspect = interpolate(before, pursuit.suspect, carry / STEP);
      const speed = speedOf(suspect);
      const gap = Math.hypot(suspect.x - car.x, suspect.z - car.z);
      const { outcome, telemetry } = pursuit;
      group.visible = outcome !== 'escaped';
      supra.visible = !source;
      effects.group.visible = true;
      shown = group.visible ? [source ? fleeingVehicle(source, suspect, wheel) : asTraffic(suspect)] : [];
      const backup = pursuit.backup;
      const ally = backup && interpolate(previousBackup ?? backup.car, backup.car, carry / STEP);
      if (ally && group.visible) {
        const { s, u } = toRoadCoords(ally.x, ally.z);
        const unit = {
          ...createUnit(BACKUP_ID, 'cruiser', s, u, ally.heading - roadHeading(s), ally.vf, 0, 1),
          steer: ally.steerAngle,
        };
        shown.push(policeTraffic(unit));
        support.update([{ unit, lights: !outcome, braking: ally.brake > 0.1 }], originS, frame.time, dt, carS);
      } else support.update([], originS, frame.time, dt, carS);
      model.update(suspect, originS, dt, {
        sunVisibility: 1, offroad: telemetry?.offroad ?? 0,
        readout: { speed: speedIn(units, speed), unit: units === 'mph' ? 'mph' : 'km/h',
          gear: String(suspect.drivetrain.gear), revs: suspect.drivetrain.rpm / pursuit.target.redlineRpm },
      });
      if (!source) wear.update({ car: suspect, damage: pursuit.damage, dt, originS, cockpit: false, renderHeight });
      if (origin !== originS) effects.shift(originS - origin);
      origin = originS;
      velocity.set(Math.sin(suspect.heading) * suspect.vf + Math.cos(suspect.heading) * suspect.vr, 0,
        -Math.cos(suspect.heading) * suspect.vf + Math.sin(suspect.heading) * suspect.vr);
      effects.update(dt, {
        contacts: model.rearContacts, speed, velocity, car: suspect, spec: pursuit.target, position: model.root.position,
        slip: telemetry?.slip ?? 0, offroad: telemetry?.offroad ?? 0, scrape: telemetry?.scrape ?? 0, impact: crash, renderHeight,
      });
      marker.visible = !outcome && !group.parent?.userData.frozen;
      marker.scale.setScalar(0.45 + gap * 0.014);
      marker.position.copy(model.root.position);
      marker.position.y += (source ? specOf(source.kind).height + 0.5 : 1.65) + marker.scale.x / 2;

      controller.update(!!frame.horn, car, traffic.vehicles, dt);
      const backupGap = ally ? Math.hypot(ally.x - car.x, ally.z - car.z) : 0;
      const siren = outcome ? 'off' : controller.tone;
      if (audio) {
        const units = [sirenAt(1, car, siren)];
        if (!outcome && controller.layer) units.push(sirenAt(3, car, controller.layer));
        if (ally && siren !== 'off' && (backup?.ramming || backup?.pinning || backupGap > 35)) units.push(sirenAt(2, ally, 'yelp'));
        audio.police({ units, helicopter: null, volume: frame.sirenVolume });
      }
      if (crash > CRASH_SPEED && gap < 100) {
        const speed = crash * Math.min(1, 14 / gap);
        audio?.event({ type: 'vehicleCrash', speed, heavy: speed >= 12, glass: speed >= 14 });
      }
      crash = 0;
      if (outcome && !finished) {
        audio?.event({ type: 'race', cue: outcome === 'caught' ? 'win' : 'lose' });
        finished = true;
      }

      const distance = (m: number) => units === 'mph' ? Math.round(m * 3.281) + ' ft' : Math.round(m) + ' m';
      const bearing = Math.atan2(suspect.x - car.x, car.z - suspect.z) - car.heading;
      const direction = Math.abs(Math.sin(bearing)) > 0.6 ? Math.sin(bearing) > 0 ? 'right' : 'left'
        : Math.cos(bearing) > 0 ? 'ahead' : 'behind';
      backupStatus.hidden = !!outcome;
      backupStatus.textContent = !ally ? 'Backup en route' : backup?.pinning ? 'Backup pinning the suspect' : backup?.ramming ? 'Backup closing in'
        : 'Backup  ·  ' + distance(backupGap) + ' back';
      panel.classList.toggle('losing', pursuit.lost > 0);
      const turn = pursuit.branch === 'right' ? ' · Right →' : pursuit.branch === 'left' ? ' · ← Left' : '';
      title.textContent = outcome === 'caught' ? 'Suspect stopped' : outcome ? 'Suspect escaped' : name() + turn;
      detail.textContent = outcome ? 'Pursuit time  ' + lapTime(pursuit.elapsed)
        : distance(gap) + ' ' + direction + '  ·  ' + speedIn(units, speed) + (units === 'mph' ? ' mph' : ' km/h');
      status.textContent = outcome ? (source ? 'R / X  ·  Return to patrol' : 'R / X  ·  New pursuit')
        : pursuit.lost ? 'Losing sight  ·  ' + Math.ceil(LOSE - pursuit.lost) + ' s'
        : pursuit.held ? 'Hold position  ·  ' + (HOLD - pursuit.held).toFixed(1) + ' s'
        : pursuit.disabled ? 'Disabled  ·  Stop alongside'
        : pursuit.contained ? 'Boxed in  ·  Stop alongside'
        : speed < 2 ? 'Still mobile  ·  Block both ends'
        : 'Siren  ·  ' + controller.label + '  ·  Enter / B';
    },
  };
};
