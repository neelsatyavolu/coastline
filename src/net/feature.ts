/**
 * Friends on the road: sends this car to the relay, draws the others, and
 * settles contact between them.
 */
import * as THREE from 'three';
import { carById } from '../car/catalog';
import type { CarState } from '../car/physics';
import { createContactLog, CRASH_SPEED } from '../game/events';
import type { Feature, FeatureFactory, FrameContext } from '../game/feature';
import { loadProgress } from '../game/progress';
import { overlap, playerBox } from '../traffic/sim/collision';
import { element } from '../ui/hud';
import { toRoadCoords } from '../world/road';
import { createFriendCar, type FriendCar } from './carView';
import { createClient } from './client';
import { bump, shove, type Push } from './contact';
import { joinSpot } from './join';
import { createFriendsLine } from './panel';
import { SEATS, type Hello, type Pose, type ServerMessage } from './protocol';
import { createRemote, type Remote } from './remote';
import { seatColour } from './room';

const SEND_EVERY = 1 / 20;
/** A car standing aside (title screen, paused) says so seldom, to spare the relay. */
const IDLE_EVERY = 2;
/** Wait before trying again to load a friend's car, ms. */
const RETRY_AFTER = 5000;
/** Longest wait, after sitting down, to hear where friends are before starting. */
const WAIT_FOR_FRIENDS = 2;
/** A hit reported by a friend is ignored if this car felt it within this long, s. */
const FELT_FOR = 0.4;
/** Contact gentler than this is not worth telling the other player, m/s. */
const TOLD_ABOVE = 2;
/** Reported hits from further away than this are not believed, m. */
const REACH = 15;

interface Friend {
  readonly remote: Remote;
  hello: Hello | null;
  car: FriendCar | null;
  /** Which car and paint `car` is, or is being loaded as. */
  wanted: string;
  /** When this car last felt a hit from them, seconds. */
  felt: number;
}

const now = (): number => performance.now() / 1000;
const distanceOf = (pose: Pose): number => toRoadCoords(pose.x, pose.z).s;

export const createFriendsFeature = (room: string): FeatureFactory => async ({ loader, renderer, sky, events }) => {
  const group = new THREE.Group();
  group.name = 'friends';
  const sun = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z] as const;
  const line = createFriendsLine(element('hud'));
  const friends = new Map<number, Friend>();
  const contacts = createContactLog();
  const shoves: { from: number; push: Push }[] = [];
  let you = 0;
  let seatedAt = 0;
  /** This player still has to be put near the others. */
  let toPlace = true;
  let relocateTo: number | null = null;
  let solid = false;
  let here: CarState | null = null;
  let helloSent = '';
  let sinceSend = 0;
  let sentSolid = false;
  let driven = false;
  let hello: Hello | null = null;
  let lastPose: Pose | null = null;
  let last = now();
  let stepped = 0;
  let clock = 0;
  let crash = 0;
  let jolt = 0;
  let warpAsked = false;

  const drop = (slot: number): void => {
    friends.get(slot)?.car?.dispose();
    friends.delete(slot);
  };
  const friendIn = (slot: number): Friend => {
    let friend = friends.get(slot);
    if (!friend) {
      friend = { remote: createRemote(), hello: null, car: null, wanted: '', felt: -Infinity };
      friends.set(slot, friend);
    }
    return friend;
  };

  const receive = (message: ServerMessage): void => {
    if (message.t === 'welcome') {
      // A new seat: whoever was here before a reconnect is told again.
      for (const slot of [...friends.keys()]) drop(slot);
      you = message.you;
      seatedAt = now();
      helloSent = '';
      for (const peer of message.peers) friendIn(peer.slot).hello = peer.hello;
    } else if (message.t === 'join') {
      drop(message.from);
      friendIn(message.from);
      // Answered here rather than next frame: a hidden tab draws none, and the
      // newcomer still needs to know who and where this player is.
      if (hello) client.send(hello);
      if (lastPose) {
        const still = { vf: 0, vr: 0, yawRate: 0, spin: 0, solid: false };
        client.send({ t: 'pose', rtt: client.rtt, pose: document.hidden ? { ...lastPose, ...still } : lastPose });
      }
      line.say(`Player ${message.from} joined`);
    } else if (message.t === 'leave') {
      drop(message.from);
      line.say(`Player ${message.from} left`);
    } else if (message.t === 'hello') {
      friendIn(message.from).hello = message;
    } else if (message.t === 'pose') {
      const friend = friendIn(message.from);
      friend.remote.push(message.pose, (client.rtt + message.rtt) / 2000);
    } else {
      const friend = friends.get(message.from);
      const there = friend?.remote.pose;
      if (!friend || !there || !here || !solid || now() - friend.felt < FELT_FOR) return;
      if (Math.hypot(there.x - here.x, there.z - here.z) > REACH) return;
      friend.felt = now();
      shoves.push({ from: message.from, push: message });
    }
  };

  const client = createClient(room, {
    message: receive,
    status(status) {
      if (status === 'full') line.say('That drive is full');
      if (status === 'offline') for (const slot of [...friends.keys()]) drop(slot);
    },
  });

  /** Where a friend's car is drawn, if it is. */
  const shown = ({ remote }: Friend): Pose | null => (remote.visible && remote.pose?.driven ? remote.pose : null);

  /** Friends who have taken to the road, in seat order, with where they were last. */
  const onRoad = (): { slot: number; s: number }[] => [...friends]
    .sort(([a], [b]) => a - b)
    .flatMap(([slot, f]) => (f.remote.pose?.driven ? [{ slot, s: distanceOf(f.remote.pose) }] : []));

  const load = (frame: FrameContext, slot: number, friend: Friend, hello: Hello): void => {
    const wanted = `${hello.car}:${hello.paint}`;
    const scene = group.parent;
    if (friend.wanted === wanted || !(scene instanceof THREE.Scene)) return;
    friend.wanted = wanted;
    // A car this build does not know comes out as the default one.
    const entry = carById(hello.car);
    createFriendCar({
      loader, renderer, camera: frame.camera, scene, sun, entry, paint: hello.paint,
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
    if (client.status === 'full') line.show('That drive is full. You’re on your own.');
    else if (client.status !== 'online') line.show(client.status === 'offline' ? 'Reconnecting' : 'Connecting');
    else if (friends.size === 0) line.show('Waiting for friends. The link is in the menu.');
    else {
      const nearest = onRoad()
        .map(({ s }) => s - frame.carS)
        .sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      const gap = nearest === undefined || Math.abs(nearest) < 60 ? ''
        : `, ${frame.units === 'mph' ? `${(Math.abs(nearest) / 1609.34).toFixed(1)} mi` : `${(Math.abs(nearest) / 1000).toFixed(1)} km`} ${nearest > 0 ? 'ahead' : 'behind'}`;
      line.show(`${friends.size + 1} of ${SEATS} driving${gap}. T jumps to a friend.`);
    }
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
    const { car } = frame;
    // A paused car stands still for the others.
    const moving = frame.dt > 0 ? 1 : 0;
    lastPose = {
      x: car.x, z: car.z, heading: car.heading, vf: car.vf * moving, vr: car.vr * moving,
      yawRate: car.yawRate * moving, steer: car.steerAngle, brake: car.brake, spin: car.wheelSpin * moving,
      gear: car.drivetrain.gear, rpm: Math.max(0, car.drivetrain.rpm), solid, driven,
    };
    sinceSend += elapsed;
    const active = driven && frame.dt > 0;
    // A change, like pausing, is told at once. With nobody here, nothing is sent:
    // whoever joins is answered with the last pose.
    const changed = solid !== sentSolid;
    if (friends.size === 0 || (!changed && sinceSend < (active ? SEND_EVERY : IDLE_EVERY))) return;
    sinceSend = 0;
    sentSolid = solid;
    client.send({ t: 'pose', rtt: client.rtt, pose: lastPose });
  };

  const place = (carS: number): void => {
    if (!toPlace || !solid || you === 0) return;
    const road = onRoad();
    const heard = [...friends.values()].every((f) => f.remote.pose !== null);
    if (!heard && now() - seatedAt < WAIT_FOR_FRIENDS) return;
    toPlace = false;
    // A late connection must not send a player with nobody to join back to the start.
    if (road.length === 0 && carS > 60) return;
    relocateTo = joinSpot(road.map((f) => f.s), you);
  };

  const feature: Feature = {
    group,
    update(frame) {
      const time = now();
      const elapsed = Math.min(0.25, time - last);
      last = time;
      here = frame.car;
      solid = frame.dt > 0 && !frame.selfDriving;
      driven ||= solid;
      // Friends keep moving while this player is paused; physics steps already counted.
      const rest = Math.max(0, elapsed - stepped);
      stepped = 0;
      for (const [slot, friend] of friends) {
        friend.remote.step(rest);
        if (friend.hello) load(frame, slot, friend, friend.hello);
        friend.car?.update(shown(friend), {
          originS: frame.originS, carS: frame.carS, dt: elapsed, camera: frame.camera, units: frame.units,
          photo: group.parent?.userData.frozen === true,
        });
      }
      if (crash > 0) {
        frame.audio?.event({ type: 'vehicleCrash', speed: crash, heavy: crash >= 12, glass: crash >= 14 });
        crash = 0;
      }
      place(frame.carS);
      if (warpAsked) {
        warpAsked = false;
        const road = onRoad();
        const nearest = [...road].sort((a, b) => Math.abs(a.s - frame.carS) - Math.abs(b.s - frame.carS))[0];
        if (nearest) {
          relocateTo = joinSpot([nearest.s, ...road.filter((f) => f !== nearest).map((f) => f.s)], you);
          line.say(`Jumped to Player ${nearest.slot}`);
        } else line.say('No friend is on the road yet');
      }
      send(frame, elapsed);
      describe(frame);
    },
    collide(car, dt, spec) {
      clock += dt;
      stepped += dt;
      let out = car;
      let impact = 0;
      let touched = false;
      for (const { from, push } of shoves.splice(0)) {
        const friend = friends.get(from);
        const there = friend?.remote.pose;
        if (!friend?.hello || !there) continue;
        // Their car lost what this one gained. Drawn so at once, or this browser
        // would see them still closing and count the same hit again.
        const share = spec.mass / carById(friend.hello.car).spec.mass;
        const after = shove(there, { dvx: -push.dvx * share, dvz: -push.dvz * share, dyaw: 0 });
        friend.remote.knock({ x: 0, z: 0, vf: after.vf - there.vf, vr: after.vr - there.vr, yawRate: 0 });
        out = shove(out, push);
        impact = Math.max(impact, Math.hypot(push.dvx, push.dvz));
        touched = true;
      }
      for (const [slot, friend] of friends) {
        friend.remote.step(dt);
        const there = friend.remote.pose;
        // Never solid while its model is still on the way: nobody should hit what they cannot see.
        if (!solid || !there || !friend.hello || !friend.car || !friend.remote.solid) continue;
        const theirs = carById(friend.hello.car).spec;
        if (!overlap(playerBox(spec, out), playerBox(theirs, there))) continue;
        const hit = bump(spec, out, theirs, there);
        if (!hit) continue;
        out = hit.car;
        touched = true;
        friend.felt = now();
        friend.remote.knock({
          x: hit.other.x - there.x, z: hit.other.z - there.z,
          vf: hit.other.vf - there.vf, vr: hit.other.vr - there.vr, yawRate: hit.other.yawRate - there.yawRate,
        });
        if (hit.closing > CRASH_SPEED) impact = Math.max(impact, hit.closing);
        if (contacts.touch(slot, hit.closing, clock)) {
          events.emit({ type: 'crash', target: 'traffic', speed: hit.closing, id: -1 - slot });
          if (hit.closing > TOLD_ABOVE) client.send({ t: 'hit', to: slot, ...hit.push });
        }
      }
      crash = Math.max(crash, impact);
      jolt = Math.max(jolt, impact);
      return touched ? { car: out, impact } : null;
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
      const pose = shown(f);
      if (!pose) return [];
      const { s, u } = toRoadCoords(pose.x, pose.z);
      return [{ s, u, kind: 'friend' as const, colour: seatColour(slot) }];
    }),
  };
  return feature;
};
