/**
 * Friends on the road: sends this car to the relay, draws the others, settles
 * contact between them and keeps this car's health.
 */
import * as THREE from 'three';
import { carById } from '../car/catalog';
import type { CarSpec } from '../car/catalog/types';
import { sideOf, type Damage } from '../car/damage/state';
import type { CarState } from '../car/physics';
import { createContactLog, CRASH_SPEED } from '../game/events';
import type { Feature, FeatureFactory, FrameContext } from '../game/feature';
import { loadProgress } from '../game/progress';
import { overlap, playerBox } from '../traffic/sim/collision';
import { element } from '../ui/hud';
import { toRoadCoords } from '../world/road';
import { createFriendCar, type FriendCar } from './carView';
import { createClient } from './client';
import { bump, changeIn, shove, type Push } from './contact';
import { createHealth, hurt } from './health';
import { JOIN_ROOM, joinSpot } from './join';
import { createFriendsPanel } from './panel';
import { SEATS, type Hello, type Hit, type Pose, type ServerMessage } from './protocol';
import { createRemote, type Remote } from './remote';
import { seatColour } from './room';

/** Seconds between poses: often with a friend close by, less so far apart. */
const SEND_NEAR = 1 / 30;
const SEND_FAR = 1 / 10;
const NEAR = 150;
/** A car standing aside (title screen, paused) says so seldom, to spare the relay. */
const IDLE_EVERY = 2;
/** Wait before trying again to load a friend's car, ms. */
const RETRY_AFTER = 5000;
/** Longest wait, after sitting down, to hear where friends are before starting. */
const WAIT_FOR_FRIENDS = 2;
/** Two accounts of a hit this close together are the same hit, s. */
const SAME_HIT = 0.4;
/** Contact gentler than this is not worth telling the other player, m/s. */
const TOLD_ABOVE = 2;
/** Reported hits from further away than this are not believed, m. */
const REACH = 15;
/** How much faster than they were hits count when marking the bodywork. */
const DENT_SCALE = 1.7;
/** What a wreck looks like. */
const WRECKED: Damage = { front: 1, rear: 0.9, left: 0.85, right: 0.85 };

interface Friend {
  readonly remote: Remote;
  hello: Hello | null;
  car: FriendCar | null;
  /** Which car and paint `car` is, or is being loaded as. */
  wanted: string;
  /**
   * The last hit between the two cars: when, and what this browser's own account
   * of it did to this car (null once the other player's account is in use).
   */
  felt: { readonly at: number; readonly mine: Push | null };
}

/** A friend's account of a hit, waiting for the next physics step. */
interface Shove { readonly from: number; readonly push: Push; readonly closing: number }

const clock = (): number => performance.now() / 1000;
const distanceOf = (pose: Pose): number => toRoadCoords(pose.x, pose.z).s;
const round = (value: number): number => Math.round(value * 1000) / 1000;

export const createFriendsFeature = (room: string): FeatureFactory => async ({ loader, renderer, sky, events }) => {
  const group = new THREE.Group();
  group.name = 'friends';
  const sun = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z] as const;
  const panel = createFriendsPanel(element('hud'));
  const friends = new Map<number, Friend>();
  const contacts = createContactLog();
  const health = createHealth();
  const shoves: Shove[] = [];
  let you = 0;
  let seatedAt = 0;
  /** This player still has to be put near the others. */
  let toPlace = true;
  let relocateTo: number | null = null;
  /** On the road for real: not on the title screen, paused or self-driving. */
  let solid = false;
  let here: CarState | null = null;
  let helloSent = '';
  let sinceSend = 0;
  let told = '';
  let driven = false;
  let hello: Hello | null = null;
  let lastPose: Pose | null = null;
  /** The time of the last frame, and the physics run since. */
  let frameAt = clock();
  let since = 0;
  let steps = 0;
  let score = 0;
  let mend = false;
  let crash = 0;
  let jolt = 0;
  let warpAsked = false;

  /** Can be hit, and can hit. */
  const touchable = (time: number): boolean => solid && !health.safe(time);

  const drop = (slot: number): void => {
    friends.get(slot)?.car?.dispose();
    friends.delete(slot);
  };
  const friendIn = (slot: number): Friend => {
    let friend = friends.get(slot);
    if (!friend) {
      friend = { remote: createRemote(), hello: null, car: null, wanted: '', felt: { at: -Infinity, mine: null } };
      friends.set(slot, friend);
    }
    return friend;
  };

  const struck = (from: number, message: Hit): void => {
    const time = clock();
    const friend = friends.get(from);
    const there = friend?.remote.at(time);
    if (!friend || !there || !here || !touchable(time)) return;
    if (Math.hypot(there.x - here.x, there.z - here.z) > REACH) return;
    let push: Push = message;
    if (time - friend.felt.at < SAME_HIT) {
      // Both saw it. One account must serve both, or the two cars would not get
      // equal and opposite blows: the lower seat's.
      const { mine } = friend.felt;
      if (!mine || from > you) return;
      push = { dvx: message.dvx - mine.dvx, dvz: message.dvz - mine.dvz, dyaw: message.dyaw - mine.dyaw };
    }
    friend.felt = { at: time, mine: null };
    shoves.push({ from, push, closing: message.closing });
  };

  const receive = (message: ServerMessage): void => {
    if (message.t === 'welcome') {
      // A new seat: whoever was here before a reconnect is told again.
      for (const slot of [...friends.keys()]) drop(slot);
      you = message.you;
      seatedAt = clock();
      helloSent = '';
      for (const peer of message.peers) friendIn(peer.slot).hello = peer.hello;
    } else if (message.t === 'join') {
      drop(message.from);
      friendIn(message.from);
      // Answered here rather than next frame: a hidden tab draws none, and the
      // newcomer still needs to know who and where this player is.
      if (hello) client.send(hello);
      if (lastPose) {
        const still = document.hidden ? { vf: 0, vr: 0, yawRate: 0, spin: 0, solid: false } : {};
        client.send({ t: 'pose', rtt: client.rtt, pose: { ...lastPose, ...still, at: performance.now() } });
      }
      panel.say(`Player ${message.from} joined`);
    } else if (message.t === 'leave') {
      drop(message.from);
      panel.say(`Player ${message.from} left`);
    } else if (message.t === 'hello') {
      friendIn(message.from).hello = message;
    } else if (message.t === 'pose') {
      friendIn(message.from).remote.push(message.pose, clock(), (client.rtt + message.rtt) / 2000);
    } else if (message.t === 'wreck') {
      if (message.by === you) {
        score++;
        panel.say(`You wrecked Player ${message.from}`);
      } else panel.say(`Player ${message.by} wrecked Player ${message.from}`);
    } else struck(message.from, message);
  };

  const client = createClient(room, {
    message: receive,
    status(status) {
      if (status === 'full') panel.say('That drive is full');
      if (status === 'offline') for (const slot of [...friends.keys()]) drop(slot);
    },
  });

  /** Where a friend's car is drawn, if it is. */
  const shown = ({ remote }: Friend, time: number): Pose | null => {
    const pose = remote.visible(time) ? remote.at(time) : null;
    return pose?.driven ? pose : null;
  };

  /** Friends who have taken to the road, in seat order, with where they were last. */
  const onRoad = (): { slot: number; s: number }[] => [...friends]
    .sort(([a], [b]) => a - b)
    .flatMap(([slot, f]) => (f.remote.last?.driven ? [{ slot, s: distanceOf(f.remote.last) }] : []));

  const load = (frame: FrameContext, slot: number, friend: Friend, wants: Hello): void => {
    const wanted = `${wants.car}:${wants.paint}`;
    const scene = group.parent;
    if (friend.wanted === wanted || !(scene instanceof THREE.Scene)) return;
    friend.wanted = wanted;
    // A car this build does not know comes out as the default one.
    const entry = carById(wants.car);
    createFriendCar({
      loader, renderer, camera: frame.camera, scene, sun, entry, paint: wants.paint,
      name: `Player ${slot}`, colour: seatColour(slot),
    }).then((car) => {
      // They may have left, or changed car again, while it loaded.
      if (friends.get(slot) !== friend || friend.wanted !== wanted) {
        car.dispose();
        return;
      }
      friend.car?.dispose();
      friend.car = car;
      group.add(car.group);
    }, (error) => {
      console.error(`Player ${slot}'s car could not be loaded.`, error);
      setTimeout(() => {
        if (friend.wanted === wanted) friend.wanted = '';
      }, RETRY_AFTER);
    });
  };

  const describe = (frame: FrameContext): void => {
    if (client.status === 'full') panel.show('That drive is full. You’re on your own.');
    else if (client.status !== 'online') panel.show(client.status === 'offline' ? 'Reconnecting' : 'Connecting');
    else if (friends.size === 0) panel.show('Waiting for friends. The link is in the menu.');
    else {
      const nearest = onRoad()
        .map(({ s }) => s - frame.carS)
        .sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      const gap = nearest === undefined || Math.abs(nearest) < 60 ? ''
        : `, ${frame.units === 'mph' ? `${(Math.abs(nearest) / 1609.34).toFixed(1)} mi` : `${(Math.abs(nearest) / 1000).toFixed(1)} km`} ${nearest > 0 ? 'ahead' : 'behind'}`;
      panel.show(`${friends.size + 1} of ${SEATS} driving${gap}. T jumps to a friend.`);
    }
    panel.scores(friends.size === 0 ? [] : [
      { name: 'You', colour: seatColour(you || 1), health: health.health, score },
      ...[...friends].sort(([a], [b]) => a - b).flatMap(([slot, f]) => (f.remote.last
        ? [{ name: `Player ${slot}`, colour: seatColour(slot), health: f.remote.last.health, score: f.remote.last.score }]
        : [])),
    ]);
  };

  const send = (frame: FrameContext, elapsed: number): void => {
    const progress = loadProgress();
    const paint = progress.car === frame.carId ? progress.paint : 0;
    const key = `${frame.carId}:${paint}`;
    if (key !== helloSent && client.status === 'online') {
      hello = { t: 'hello', car: frame.carId, paint };
      client.send(hello);
      helloSent = key;
    }
    const { car, damage } = frame;
    // A paused car stands still for the others.
    const moving = frame.dt > 0 ? 1 : 0;
    lastPose = {
      at: performance.now(), x: round(car.x), z: round(car.z), heading: round(car.heading),
      vf: round(car.vf * moving), vr: round(car.vr * moving), yawRate: round(car.yawRate * moving),
      steer: round(car.steerAngle), brake: round(car.brake), spin: round(car.wheelSpin * moving),
      gear: car.drivetrain.gear, rpm: Math.max(0, Math.round(car.drivetrain.rpm)),
      solid: touchable(frameAt), driven, health: Math.ceil(health.health), score,
      dentFront: round(damage.front), dentRear: round(damage.rear), dentLeft: round(damage.left), dentRight: round(damage.right),
    };
    sinceSend += elapsed;
    const near = [...friends.values()].some((f) => f.remote.last
      && Math.hypot(f.remote.last.x - car.x, f.remote.last.z - car.z) < NEAR);
    const every = driven && frame.dt > 0 ? (near ? SEND_NEAR : SEND_FAR) : IDLE_EVERY;
    // A change, like pausing or a lost wheel, is told at once. With nobody here,
    // nothing is sent: whoever joins is answered with the last pose.
    const news = `${lastPose.solid} ${lastPose.health} ${score}`;
    if (friends.size === 0 || (news === told && sinceSend < every)) return;
    sinceSend = 0;
    told = news;
    client.send({ t: 'pose', rtt: client.rtt, pose: lastPose });
  };

  const place = (carS: number): void => {
    if (!toPlace || !solid || you === 0) return;
    const road = onRoad();
    const heard = [...friends.values()].every((f) => f.remote.last !== null);
    if (!heard && clock() - seatedAt < WAIT_FOR_FRIENDS) return;
    toPlace = false;
    // A late connection must not send a player with nobody to join back to the start.
    if (road.length === 0 && carS > 60) return;
    relocateTo = joinSpot(road.map((f) => f.s), you);
  };

  const warp = (carS: number): void => {
    if (health.wrecked) return;
    const road = onRoad();
    const nearest = [...road].sort((a, b) => Math.abs(a.s - carS) - Math.abs(b.s - carS))[0];
    if (!nearest) {
      panel.say('No friend is on the road yet');
      return;
    }
    relocateTo = joinSpot([nearest.s, ...road.filter((f) => f !== nearest).map((f) => f.s)], you);
    panel.say(`Jumped to Player ${nearest.slot}`);
  };

  const wrecks = (time: number, carS: number): void => {
    const change = health.step(time);
    if (change?.type === 'wrecked') {
      if (change.by > 0) client.send({ t: 'wreck', by: change.by });
      panel.say(change.by > 0 ? `Player ${change.by} wrecked you` : 'You’re wrecked');
    } else if (change?.type === 'back') {
      mend = true;
      // Back where it lay, unless someone is parked on the spot.
      const others = onRoad().map((f) => f.s);
      relocateTo = others.every((s) => Math.abs(s - carS) >= JOIN_ROOM) ? Math.max(0, carS) : joinSpot([carS, ...others], you);
      panel.say('Back on the road');
    }
  };

  /** Applies the hits friends reported, to the car and to its health. */
  const takeShoves = (car: CarState, spec: CarSpec, time: number): { car: CarState; impact: number } => {
    let out = car;
    let impact = 0;
    for (const { from, push, closing } of shoves.splice(0)) {
      const friend = friends.get(from);
      const there = friend?.remote.at(time);
      if (!friend?.hello || !there) continue;
      // Their car lost what this one gained. Drawn so at once, or this browser
      // would see them still closing and count the same hit again.
      const share = spec.mass / carById(friend.hello.car).spec.mass;
      const after = shove(there, { dvx: -push.dvx * share, dvz: -push.dvz * share, dyaw: 0 });
      friend.remote.knock({ x: 0, z: 0, vf: after.vf - there.vf, vr: after.vr - there.vr, yawRate: 0 }, time);
      const side = sideOf(out.heading, there.x - out.x, there.z - out.z);
      out = shove(out, push);
      health.hit(hurt(closing, side), side, from, time);
      impact = Math.max(impact, closing);
    }
    return { car: out, impact };
  };

  /** Contact with each friend's car as this browser sees it. */
  const meet = (car: CarState, spec: CarSpec, time: number): { car: CarState; impact: number } => {
    let out = car;
    let impact = 0;
    for (const [slot, friend] of friends) {
      const there = friend.remote.at(time);
      // Never solid while its model is still on the way: nobody should hit what they cannot see.
      if (!touchable(time) || !there || !friend.hello || !friend.car || !friend.remote.solid(time)) continue;
      const theirs = carById(friend.hello.car).spec;
      if (!overlap(playerBox(spec, out), playerBox(theirs, there))) continue;
      const hit = bump(spec, out, theirs, there);
      if (!hit) continue;
      const before = out;
      out = hit.car;
      const first = contacts.touch(slot, hit.closing, steps);
      if (hit.closing <= CRASH_SPEED) continue;
      friend.remote.knock({
        x: hit.other.x - there.x, z: hit.other.z - there.z,
        vf: hit.other.vf - there.vf, vr: hit.other.vr - there.vr, yawRate: hit.other.yawRate - there.yawRate,
      }, time);
      const side = sideOf(before.heading, there.x - before.x, there.z - before.z);
      health.hit(hurt(hit.closing, side), side, slot, time);
      impact = Math.max(impact, hit.closing);
      if (!first) continue;
      events.emit({ type: 'crash', target: 'traffic', speed: hit.closing, id: -1 - slot });
      if (hit.closing > TOLD_ABOVE && time - friend.felt.at >= SAME_HIT) {
        friend.felt = { at: time, mine: changeIn(before, hit.car) };
        client.send({ t: 'hit', to: slot, ...hit.push, closing: Math.min(300, hit.closing) });
      }
    }
    return { car: out, impact };
  };

  const feature: Feature = {
    group,
    sharedDamage: { dentScale: DENT_SCALE },
    shows: (damage) => (health.wrecked ? WRECKED : damage),
    mends() {
      const now = mend;
      mend = false;
      return now;
    },
    update(frame) {
      const time = clock();
      const elapsed = Math.min(0.25, time - frameAt);
      frameAt = time;
      since = 0;
      here = frame.car;
      solid = frame.dt > 0 && !frame.selfDriving;
      driven ||= solid;
      for (const [slot, friend] of friends) {
        if (friend.hello) load(frame, slot, friend, friend.hello);
        friend.car?.update(shown(friend, time), {
          originS: frame.originS, carS: frame.carS, dt: elapsed, camera: frame.camera, units: frame.units,
          photo: group.parent?.userData.frozen === true, renderHeight: frame.renderHeight,
        });
      }
      if (crash > 0) {
        frame.audio?.event({ type: 'vehicleCrash', speed: crash, heavy: crash >= 12, glass: crash >= 14 });
        crash = 0;
      }
      // The barriers hurt too; running into one just after being hit counts for the rammer.
      for (const event of frame.happened) {
        if (event.type === 'crash' && event.target === 'barrier' && touchable(time)) {
          health.hit(hurt(event.speed, 'front'), 'front', 0, time);
        }
      }
      wrecks(time, frame.carS);
      place(frame.carS);
      if (warpAsked) {
        warpAsked = false;
        warp(frame.carS);
      }
      send(frame, elapsed);
      describe(frame);
    },
    collide(car, dt, spec) {
      steps += dt;
      since += dt;
      const time = frameAt + since;
      const reported = takeShoves(car, spec, time);
      const met = meet(reported.car, spec, time);
      let out = met.car;
      if (health.wrecked) {
        // A wreck grinds to a stop where it is.
        const keep = Math.exp(-2.5 * dt);
        out = { ...out, vf: out.vf * keep, vr: out.vr * keep, yawRate: out.yawRate * keep, throttle: 0 };
      }
      const impact = Math.max(reported.impact, met.impact);
      crash = Math.max(crash, impact);
      jolt = Math.max(jolt, impact);
      return out === car ? null : { car: out, impact };
    },
    jolt() {
      const speed = jolt;
      jolt = 0;
      return speed;
    },
    warp() {
      warpAsked = true;
    },
    relocate() {
      const s = relocateTo;
      relocateTo = null;
      return s;
    },
    mapMarkers: () => [...friends].flatMap(([slot, f]) => {
      const pose = shown(f, clock());
      if (!pose) return [];
      const { s, u } = toRoadCoords(pose.x, pose.z);
      return [{ s, u, kind: 'friend' as const, colour: seatColour(slot) }];
    }),
  };
  return feature;
};
