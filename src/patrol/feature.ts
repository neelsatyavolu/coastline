import * as THREE from 'three';
import type { PoliceAudioState, SirenMode } from '../audio/types';
import { createCarModel, type CarModel } from '../car/carModel';
import type { CarEntry, CarSpec } from '../car/catalog/types';
import { createWear, type Wear } from '../car/damage/visuals';
import { createEffects } from '../car/effects';
import { spawn, speedOf, type CarState } from '../car/physics';
import { createTargetMarker } from '../challenges/rivalModel';
import { CRASH_SPEED, HARD_HIT } from '../game/events';
import type { FeatureFactory, FrameContext } from '../game/feature';
import { interpolate, STEP } from '../game/simulation';
import { asTraffic as policeTraffic } from '../police/asTraffic';
import { createUnit, type Unit } from '../police/driver';
import { createPoliceRender } from '../police/render';
import { createStanding } from '../police/standing';
import { headroom, roomBehind } from '../traffic/sim/headroom';
import { worldX, type Vehicle } from '../traffic/sim/state';
import { relight, warmUp } from '../render/warm';
import { specOf } from '../traffic/specs';
import { speedIn } from '../ui/hud';
import { roadHeading, roadY, toRoadCoords } from '../world/road';
import { patrolRoad } from '../world/roadProfile';
import { SUSPECT_ID, suspectPaint, whereabouts } from './calls';
import { createChaseReadout } from './readout';
import { createNearMisses } from './nearMiss';
import { createPanel } from './panel';
import { clickedCar } from './pick';
import { parkedCars } from './town/parked';
import { BOLT, createPursuit, OPENING, PATROL_START, rolling, suspectFor } from './pursuit';
import { createAirUnit } from './airUnit';
import { hourOf } from './evening';
import { createRepairs } from './repairs';
import { asTraffic, createRadar, fleeingVehicle, lightUp, park, vehicleName } from './roadside';
import { condition, POINTS, strength, WRITE_OFF } from './shift';
import { createShiftRun, type ShiftRun } from './shiftRun';
import { createShiftSheet, rank } from './shiftSheet';
import { createSiren } from './siren';
import { createStripModel } from './stripModel';
import { nearestRoad } from './town/ground';
import { PROFILES, town } from './town/layout';
import { mapGuide } from './town/route';
import { sampleAt } from './town/path';
import { backTo, callSpot, carAt, onRoad, openings, type Spot } from './town/spots';

export type PatrolMode = 'chase' | 'shift' | 'roadside';

/** The cruiser's own smoke against a suspect's: it blows back over the car and the camera. */
const OWN_SMOKE = 0.3;
const BACKUP_ID = -2;
/** The hit that ends a chase plays at this rate for this many seconds of real time. */
const SLOW = { rate: 0.28, seconds: 1.1 } as const;

function sirenAt(id: number, car: CarState, siren: SirenMode): PoliceAudioState['units'][number] {
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  return {
    id, siren, pos: [car.x, roadY(-car.z) + 1.5, car.z],
    vel: [sin * car.vf + cos * car.vr, 0, -cos * car.vf + sin * car.vr],
  };
}

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const seed = () => Math.floor(Math.random() * 0x100000000);

/** The place `lead` metres up the street from a car, in its lane. */
function upTheStreet(car: CarState, lead: number): Omit<Spot, 'site'> {
  const hit = nearestRoad(car.x, car.z, 60)!;
  const road = town().roads[hit.road]!;
  const p = sampleAt(road.path, hit.s);
  const dir = Math.sin(car.heading) * p.tx - Math.cos(car.heading) * p.tz >= 0 ? 1 : -1;
  return onRoad(road, hit.s + dir * lead, dir, PROFILES[road.cls].lanes[0]!);
}

/** Stopped in the outside lane of the nearest street, facing the way to `target`, or the way the car mostly faced. */
function backOnRoad(spec: CarSpec, car: CarState, target?: CarState): CarState {
  if (!patrolRoad) return spawn(-car.z);
  const hit = nearestRoad(car.x, car.z, 400);
  if (!hit) return carAt(spec, { x: 1.9, z: -PATROL_START, heading: 0 });
  const road = town().roads[hit.road]!;
  return carAt(spec, backTo(road, hit.s, car, target));
}

export const createPatrolFeature: FeatureFactory = async ({ loader, renderer, features, entry, events: bus }) => {
  const fleet = features?.find((f) => f.trafficSim);
  const traffic = fleet?.trafficSim;
  if (!traffic) throw new Error('Highway patrol needs the traffic simulation.');
  const group = new THREE.Group();
  type Body = { entry: CarEntry; name: string; model: CarModel; wear: Wear };
  // Suspects' cars, each loaded once when it is first needed.
  const bodies = new Map<string, Promise<Body>>();
  const loaded = new Map<string, Body>();
  /** Cars that could not be loaded: the shift goes on with whichever body is there. */
  const missing = new Set<string>();
  /** Lit as the evening of this shift will be, once that is known. */
  let evening: THREE.Scene | null = null;
  /** Makes a car ready for the graphics card before it is needed, so the game does not hitch when it first appears. */
  const warmBody = async ({ model, wear }: Body): Promise<void> => {
    if (!(group.parent instanceof THREE.Scene)) return;
    await warmUp(renderer, model.root, group.parent);
    await warmUp(renderer, wear.group, group.parent);
    if (evening) await relight(renderer, [model.root, wear.group], evening);
  };
  /** The evening lights things another way, which takes other shaders: made a call ahead, a few at a time, so nothing waits for them. */
  const readyForEvening = async (): Promise<void> => {
    evening = events.rehearse();
    if (!evening || !group.parent) return;
    await relight(renderer, [group.parent, ...[...loaded.values()].flatMap(({ model, wear }) => [model.root, wear.group])], evening);
  };
  const loadBody = (suspect: { entry: CarEntry; name: string }): Promise<Body> => {
    const id = suspect.entry.spec.id;
    let body = bodies.get(id);
    if (!body) {
      body = createCarModel(loader, suspect.entry).then(async (model) => {
        model.prepareFar();
        const made = { ...suspect, model, wear: createWear(model, suspect.entry) };
        await warmBody(made);
        loaded.set(id, made);
        return made;
      });
      bodies.set(id, body);
    }
    return body;
  };
  let cruiser = entry?.spec.id ?? 'patrol';
  let body = await loadBody(suspectFor(cruiser));
  /** Loaded before there was a scene to warm it in; a shift may not show it until a later call. */
  let cold: Body | null = body;
  const effects = createEffects();
  const marker = createTargetMarker();
  const support = createPoliceRender(loader, renderer);
  /** The cruisers parked at the station. */
  const station = createStanding(loader, renderer, patrolRoad
    ? parkedCars().filter((p) => p.police).map(({ x, z, vehicle }) => ({ x, z, heading: vehicle.yaw })) : []);
  const suspectCar = new THREE.Group();
  suspectCar.add(body.model.root, body.wear.group);
  const strip = createStripModel();
  const air = createAirUnit();
  group.add(suspectCar, effects.group, marker, support.group, strip.mesh, air.group);
  group.visible = false;
  const velocity = new THREE.Vector3();
  const place = new THREE.Vector3();
  const travel = new THREE.Vector3();
  const nose = new THREE.Vector3();
  /** Over the engine of a car standing at `at`. */
  const noseOf = (at: THREE.Vector3, { heading }: CarState, halfLength: number): THREE.Vector3 =>
    nose.set(at.x + Math.sin(heading) * halfLength * 0.7, at.y + 0.65, at.z - Math.cos(heading) * halfLength * 0.7);
  const panel = createPanel();
  const readout = createChaseReadout(panel);
  const nearMisses = createNearMisses();
  const repairs = createRepairs();
  const events: { restart: () => void; rehearse: () => THREE.Scene | null } = { restart: () => {}, rehearse: () => null };
  const sheet = createShiftSheet(() => events.restart());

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
  /** The traffic car a suspect is drawn as; none for one with a model of its own. */
  let source: Vehicle | undefined;
  let suspectName = '';
  let wheel = 0;
  let mode: PatrolMode = 'chase';
  let shift: ShiftRun | null = null;
  let where: Spot | null = null;
  let fresh = false;
  let keeping = false;
  let slow = 0;
  let down = false;
  let health = 1;
  let mended = false;
  let tornBefore = false;
  let waitingBefore = false;
  let pitsBefore = 0;

  const drawAs = (next: Body): void => {
    if (next === body) return;
    suspectCar.remove(body.model.root, body.wear.group);
    body = next;
    suspectCar.add(body.model.root, body.wear.group);
  };

  /** Everything about the last chase put away. */
  const clearChase = (): void => {
    previousBackup = source = undefined;
    carry = crash = jolt = wheel = slow = 0;
    finished = down = tornBefore = waitingBefore = false;
    pitsBefore = 0;
    where = null;
    traffic.pursued = null;
    traffic.fleeing = null;
    nearMisses.reset();
    air.clear();
  };

  /** Starts the call the shift is on: already running ahead of `car`, or pulled over across town. */
  const startCall = (run: ShiftRun, car: CarState, running: boolean): void => {
    const { call } = run;
    clearChase();
    where = running ? null : callSpot(call.from, car, Math.random);
    const at = where ?? upTheStreet(car, 55);
    before = carAt(call.spec, at, running ? OPENING.cruiser : 0);
    suspectName = call.name;
    if (call.entry) drawAs(loaded.get(call.entry.spec.id) ?? body);
    else {
      source = { ...asTraffic(before, call.kind), id: SUSPECT_ID + run.number, paint: suspectPaint(call.kind!, seed()) };
      traffic.pursued = source;
    }
    pursuit = createPursuit(traffic, before, seed(), call.spec, call.cruise, { ...call, waiting: !running });
    traffic.others = shown = [source ?? asTraffic(before)];
    if (run.number === 2) readyForEvening().catch((error: unknown) => console.warn('Some shaders compile on first sight instead.', error));
    panel.say(call.report(whereabouts(where ?? { site: null, street: at.street })));
  };

  /** Dispatch on what has just happened: torn tyres, a clean spin, a suspect who has set off early. */
  const callOut = ({ audio }: FrameContext, gap: number): void => {
    if (!pursuit || pursuit.outcome) return;
    const torn = (pursuit.suspect.flat ?? 0) > 0;
    if (torn && !tornBefore) {
      panel.say('Spikes got them. Their tires are gone.');
      if (gap < 200) audio?.event({ type: 'spikeHit' });
    } else if (pursuit.pits > pitsBefore && !pursuit.disabled) {
      panel.say(pursuit.pits === 1 ? 'Good PIT. They’ve spun. Box them in.' : 'Spun them again. Box them in.');
      audio?.event({ type: 'score', cue: 'nearMiss' });
    } else if (waitingBefore && !pursuit.waiting && gap > BOLT) panel.say('They’re on the move. Get after them.');
    waitingBefore = pursuit.waiting;
    tornBefore = torn;
    pitsBefore = pursuit.pits;
  };

  /** How long the last hit is still being shown slowed down. */
  const watchForEnd = (): void => {
    const now = !!pursuit?.disabled;
    if (now && !down && !pursuit!.surrendered) slow = SLOW.seconds;
    if (now && !down && pursuit!.surrendered) panel.say('They’re giving up. Stop alongside and hold.');
    down = now;
  };

  const finish = (frame: FrameContext): void => {
    if (!pursuit?.outcome || finished) return;
    finished = true;
    const caught = pursuit.outcome === 'caught';
    frame.audio?.event({ type: 'race', cue: caught ? 'win' : 'lose' });
    if (!shift) return;
    const { elapsed, pits, surrendered, gear } = pursuit;
    shift.close(pursuit.outcome, { seconds: elapsed, pits, surrendered, gear: gear.helped });
    if (shift.over) sheet.show(shift.results, shift.worth);
    else panel.say(caught ? 'Suspect in custody. Stand by for the next one.' : 'We’ve lost them. Stand by for the next one.');
  };

  /** Points for what happened since the last frame. */
  const keepScore = ({ happened, car }: FrameContext): void => {
    if (!shift || shift.closed) return;
    for (const event of happened) {
      if (event.type === 'property') { shift.add('property'); panel.score('Property', -10); }
      if (event.type === 'crash' && event.target === 'person') { shift.add('scares'); panel.score('Pedestrian scared', POINTS.scare); }
      if (event.type === 'crash' && event.target === 'traffic' && event.speed >= HARD_HIT.traffic) {
        shift.add('crashes');
        panel.score('Driver hit', -75);
      }
      if (event.type === 'nearMiss' && pursuit && !pursuit.waiting && speedOf(car) > 0) { shift.add('nearMisses'); panel.score('Near miss', 15); }
    }
  };

  const roadsideFrame = (frame: FrameContext): void => {
    const { dt, car, originS, units, audio } = frame;
    const scanned = radar.selected;
    group.visible = true;
    suspectCar.visible = effects.group.visible = strip.mesh.visible = false;
    support.update([], originS, frame.time, dt);
    audio?.police({ units: frame.horn ? [sirenAt(1, car, 'horn')] : [], helicopter: null, volume: frame.sirenVolume });
    marker.visible = !!scanned && !group.parent?.userData.frozen;
    panel.point(frame.camera, null);
    readout.roadside(scanned, radar.manual, car, units);
    if (!scanned) return;
    const gap = Math.hypot(worldX(scanned) - car.x, -scanned.s - car.z);
    marker.scale.setScalar(0.5 + gap * 0.022);
    marker.position.set(worldX(scanned), roadY(scanned.s) + specOf(scanned.kind).height + 0.6 + marker.scale.x / 2, originS - scanned.s);
  };

  const unitAt = (id: number, car: CarState): Unit => {
    const { s, u } = toRoadCoords(car.x, car.z);
    return { ...createUnit(id, 'cruiser', s, u, car.heading - roadHeading(s), car.vf, 0, 1), steer: car.steerAngle };
  };

  if (import.meta.env.DEV) {
    // For playing it from a script: what is being chased, and the way there.
    Object.assign(window, { coastlinePatrol: { get pursuit() { return pursuit; }, get shift() { return shift; }, guide: mapGuide } });
  }

  return {
    group,
    patrol: {
      begin(next, spec) {
        mode = next;
        fresh = true;
        if (mode === 'roadside') return park();
        if (!patrolRoad) return rolling(spec, PATROL_START, OPENING.cruiser);
        const { road, s, dir } = pick(openings());
        return carAt(spec, onRoad(road, s, dir, PROFILES[road.cls].lanes[0]!), OPENING.cruiser);
      },
      recover(spec, car) {
        keeping = true;
        return backOnRoad(spec, car, pursuit && !pursuit.outcome ? pursuit.suspect : undefined);
      },
      get hour() { return mode === 'shift' && shift ? hourOf(shift) : null; },
      get onShift() { return mode === 'shift' && !!shift && !shift.over; },
      call(kind) {
        if (!patrolRoad || !pursuit || pursuit.waiting || pursuit.outcome) return;
        // Not before there is a cruiser to draw parked across the road.
        if (kind === 'roadblock' && !support.has('cruiser')) return;
        if (pursuit.call(kind)) panel.say(kind === 'spikes' ? 'Spikes going down ahead of them.' : 'Units setting up a roadblock ahead.');
        else if (pursuit.gear.wait[kind] <= 0) panel.say('Nowhere to set up there. Try again past the next junction.');
      },
      get quarry() {
        if (!pursuit || pursuit.outcome === 'escaped') return null;
        const { suspect: { x, z }, outcome } = pursuit;
        return { x, z, held: outcome === 'caught' };
      },
      get rate() { return slow > 0 ? SLOW.rate : 1; },
      set restart(run: () => void) { events.restart = run; },
      set rehearse(run: () => THREE.Scene | null) { events.rehearse = run; },
    },
    reset(car) {
      if (keeping) {
        keeping = false;
        nearMisses.reset();
        return;
      }
      clearChase();
      radar = createRadar();
      controller = createSiren();
      pursuit = undefined;
      shown = [];
      shift = null;
      evening = null;
      suspectName = '';
      mapGuide.route = [];
      repairs.reset();
      panel.clear();
      sheet.hide();
      traffic.watching = mode === 'roadside' || !fresh;
      if (!fresh) mode = 'roadside';
      fresh = false;
      if (mode === 'shift') {
        shift = createShiftRun(seed(), rank().level);
        for (const { entry: own, name } of shift.calls) if (own) loadBody({ entry: own, name }).catch((error) => {
          missing.add(own.spec.id);
          console.error(`The ${name}'s car could not be loaded.`, error);
        });
        if (cold) warmBody(cold).catch((error) => console.warn('The first suspect\'s car compiles on first sight instead.', error));
        cold = null;
        startCall(shift, car, true);
      } else if (mode === 'chase') {
        const suspect = suspectFor(cruiser);
        // The car for a cruiser only just picked may still be loading; the last one runs instead.
        drawAs(loaded.get(suspect.entry.spec.id) ?? body);
        before = patrolRoad ? carAt(body.entry.spec, upTheStreet(car, OPENING.lead), OPENING.suspect)
          : rolling(body.entry.spec, -car.z + OPENING.lead, OPENING.suspect);
        suspectName = body.name;
        pursuit = createPursuit(traffic, before, seed(), body.entry.spec);
        shown = [asTraffic(before)];
      }
      traffic.others = shown;
    },
    carChanged(next) {
      cruiser = next.spec.id;
      loadBody(suspectFor(cruiser)).catch((error) => console.error('The pursuit suspect\'s car could not be loaded.', error));
    },
    patrolReport(at) {
      const scanned = radar.selected;
      return traffic.watching ? {
        watching: true, name: scanned && vehicleName(scanned), speed: scanned && Math.hypot(scanned.v, scanned.vu),
      } : pursuit && {
        watching: false, name: suspectName, cruiser: at, car: pursuit.suspect, outcome: pursuit.outcome,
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
      const taken = traffic.take(scanned.id);
      if (!taken) return;
      // Numbered as a suspect, so it goes through fences like one.
      source = { ...taken, id: SUSPECT_ID };
      const roll = seed();
      const target = lightUp(source, roll);
      wheel = source.wheel;
      before = target.start;
      suspectName = vehicleName(source);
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
        : shown.map(({ s, u, id }) => ({ s, u, kind: id < -1 ? 'police' : 'rival' }));
    },
    headroom: (x, z) => headroom(shown, x, z),
    openView: (x0, z0, x1, z1) => roomBehind(shown, x0, z0, x1, z1),
    jolt() {
      const hit = jolt;
      jolt = 0;
      return hit;
    },
    steer(_car, controls) {
      const most = strength(health);
      return controls.throttle > most ? { ...controls, throttle: most } : controls;
    },
    mends() {
      const now = mended;
      mended = false;
      return now;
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
      if (shift && nearMisses.step(spec, car, traffic.vehicles) > 0) bus.emit({ type: 'nearMiss', speed: speedOf(car), gap: 0 });
      watchForEnd();
      const parked = pursuit.gear.touch(hit?.car ?? car, spec);
      if (!hit && !parked) return null;
      const closing = Math.max(hit?.closing ?? 0, parked?.closing ?? 0);
      const impact = closing > CRASH_SPEED ? closing : 0;
      jolt = Math.max(jolt, impact);
      return { car: parked?.car ?? hit!.car, impact };
    },
    update(frame) {
      support.prepare(group.parent, ['cruiser']);
      if (group.parent && !station.group.parent) group.parent.add(station.group);
      station.update(frame.car.x, frame.car.z, frame.originS);
      const { dt, car, carS, originS, units, audio, renderHeight } = frame;
      health = condition(frame.damage);
      if (!pursuit && !traffic.watching) return;
      document.body.classList.toggle('patrol-cockpit', frame.view === 'cockpit');
      if (!pursuit) { roadsideFrame(frame); return; }
      slow = Math.max(0, slow - dt / SLOW.rate);
      keepScore(frame);
      const coming = shift?.calls[shift.number]?.entry?.spec.id;
      if (shift?.due(dt, !coming || loaded.has(coming) || missing.has(coming))) {
        startCall(shift, car, false);
        if (health < WRITE_OFF) {
          mended = true;
          shift.add('cruisers');
          panel.score('Fresh cruiser', POINTS.cruiser);
        }
      }
      carry = Math.max(0, Math.min(STEP, carry + dt));
      const suspect = interpolate(before, pursuit.suspect, carry / STEP);
      const speed = speedOf(suspect);
      const gap = Math.hypot(suspect.x - car.x, suspect.z - car.z);
      const { outcome, telemetry, backup, gear } = pursuit;
      const { model, wear } = body;
      group.visible = true;
      const here = outcome !== 'escaped';
      suspectCar.visible = here && !source;
      // The cruiser's own smoke goes on after a suspect gets away.
      effects.group.visible = true;
      shown = here ? [source ? fleeingVehicle(source, suspect, wheel) : asTraffic(suspect)] : [];
      const ally = here && backup ? interpolate(previousBackup ?? backup.car, backup.car, carry / STEP) : null;
      const news = air.update(shift?.call.turn === 'last' && !pursuit.waiting && here, pursuit.elapsed, suspect, originS, dt);
      if (news) panel.say(news === 'sent' ? 'Air One is on the way.' : 'Air One has them in the light. They’ll be harder to lose.');
      pursuit.watched = air.sees;
      const drawn = gear.block.map((unit, i) => ({ unit: unitAt(BACKUP_ID - 1 - i, unit), lights: true, braking: false }));
      if (ally) drawn.push({ unit: unitAt(BACKUP_ID, ally), lights: !outcome, braking: ally.brake > 0.1 });
      shown.push(...drawn.map(({ unit }) => policeTraffic(unit)));
      support.update(drawn, originS, frame.time, dt, carS);
      strip.update(gear.strip);
      model.update(suspect, originS, dt, {
        sunVisibility: 1, offroad: telemetry?.offroad ?? 0,
        readout: { speed: speedIn(units, speed), unit: units === 'mph' ? 'mph' : 'km/h',
          gear: String(suspect.drivetrain.gear), revs: suspect.drivetrain.rpm / pursuit.target.redlineRpm },
      });
      model.seenBy(frame.camera);
      if (!source) wear.update({ car: suspect, damage: pursuit.damage, dt, originS, cockpit: false, renderHeight });
      if (origin !== originS) effects.shift(originS - origin);
      origin = originS;
      velocity.set(Math.sin(suspect.heading) * suspect.vf + Math.cos(suspect.heading) * suspect.vr, 0,
        -Math.cos(suspect.heading) * suspect.vf + Math.sin(suspect.heading) * suspect.vr);
      if (here) effects.engine(dt, noseOf(model.root.position, suspect, pursuit.target.halfLength), velocity, pursuit.wreckage);
      if (frame.view !== 'cockpit' && frame.view !== 'hood') {
        travel.set(Math.sin(car.heading) * car.vf, 0, -Math.cos(car.heading) * car.vf);
        effects.engine(dt, noseOf(place.set(car.x, roadY(carS), car.z + originS), car, 2.5), travel, 1 - health, OWN_SMOKE);
      }
      effects.update(dt, {
        contacts: model.rearContacts, speed, velocity, car: suspect, spec: pursuit.target, position: model.root.position,
        slip: here ? telemetry?.slip ?? 0 : 0, offroad: here ? telemetry?.offroad ?? 0 : 0, scrape: here ? telemetry?.scrape ?? 0 : 0, impact: crash, renderHeight,
      });
      place.copy(model.root.position);
      place.y += source ? specOf(source.kind).height + 0.5 : 1.65;
      const frozen = !!group.parent?.userData.frozen;
      marker.visible = here && !outcome && !frozen;
      marker.scale.setScalar(Math.min(3.2, 0.4 + gap * 0.011));
      marker.position.copy(place).y += marker.scale.x / 2;
      panel.point(frame.camera, marker.visible ? place : null);

      controller.update(!!frame.horn, car, traffic.vehicles, dt);
      const backupGap = ally ? Math.hypot(ally.x - car.x, ally.z - car.z) : 0;
      const siren = outcome && !frame.horn ? 'off' : controller.tone;
      if (audio) {
        const sirens = [sirenAt(1, car, siren)];
        if (!outcome && controller.layer) sirens.push(sirenAt(3, car, controller.layer));
        if (ally && siren !== 'off' && (backup?.ramming || backup?.pinning || backupGap > 35)) sirens.push(sirenAt(2, ally, 'yelp'));
        audio.police({ units: sirens, helicopter: air.sound, volume: frame.sirenVolume });
      }
      if (crash > CRASH_SPEED && gap < 100) {
        const loud = crash * Math.min(1, 14 / gap);
        audio?.event({ type: 'vehicleCrash', speed: loud, heavy: loud >= 12, glass: loud >= 14 });
      }
      crash = 0;
      callOut(frame, gap);
      finish(frame);
      if (patrolRoad && repairs.update(car, health, dt)) {
        mended = true;
        panel.say('All patched up. Good as new.');
      }
      readout.chase({
        pursuit, car, suspect, gap, units, dt, name: suspectName, backup: ally ? { gap: backupGap, pinning: !!backup?.pinning, ramming: !!backup?.ramming } : null,
        shift, where, health, siren: controller.label, roadside: mode === 'roadside', repair: repairs.near,
      });
    },
  };
};
