import { describe, expect, it } from 'vitest';
import { createGameGraph } from '../src/audio/mixer/gameGraph';
import { SoundGraph } from '../src/audio/mixer/graph';
import { defaultAudioFrame, type LoadedSample, type TrafficAudioVoice } from '../src/audio/types';
import { TrafficDsp } from '../src/audio/world/trafficDsp';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { createTrafficSound, doppler, firingRate, type Listener } from '../src/traffic/sound';
import { VEHICLES } from '../src/traffic/specs';

const RATE = 48_000;

const voice = (patch: Partial<TrafficAudioVoice> = {}): TrafficAudioVoice => ({
  id: 1,
  kind: 'four',
  pos: [0, 1.0, -8],
  vel: [0, 0, 0],
  speed: 18,
  accel: 0,
  horn: false,
  airBrake: false,
  ...patch,
});

function renderTraffic(
  voices: readonly TrafficAudioVoice[],
  seconds: number,
  setup?: (graph: SoundGraph) => void,
): [Float32Array, Float32Array] {
  const graph = new SoundGraph(RATE);
  graph.registerModule(new TrafficDsp(RATE, graph.samples));
  setup?.(graph);
  const base = defaultAudioFrame();
  graph.setFrame({
    ...base,
    camera: {
      ...base.camera,
      pos: [0, 1.8, 0],
      fwd: [0, 0, -1],
      right: [1, 0, 0],
      carPos: [0, 0.6, 0],
      carVel: [0, 0, 0],
    },
  });
  graph.setTraffic(voices);
  const total = Math.ceil((seconds * RATE) / 128) * 128;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let at = 0; at < total; at += 128) {
    graph.render(left.subarray(at, at + 128), right.subarray(at, at + 128));
  }
  return [left, right];
}

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length);

function strength(x: Float32Array, hertz: number): number {
  const k = 2 * Math.cos((2 * Math.PI * hertz) / RATE);
  let a = 0;
  let b = 0;
  for (const v of x) [a, b] = [v + k * a - b, a];
  return Math.sqrt(Math.max(0, a * a + b * b - k * a * b)) / x.length;
}

describe('traffic synthesiser', () => {
  it('is silent with nothing nearby', () => {
    const [left, right] = renderTraffic([], 0.5);
    expect(rms(left)).toBe(0);
    expect(rms(right)).toBe(0);
  });

  it('sounds an engine whose pitch rises with vehicle speed', () => {
    // Keep both speeds in 1st gear of TrafficDsp's stepped ratio curve so firing rate rises monotonically.
    const [slow] = renderTraffic([voice({ speed: 2 })], 1.2);
    const [fast] = renderTraffic([voice({ speed: 11 })], 1.2);
    const slowTail = slow.slice(RATE / 2);
    const fastTail = fast.slice(RATE / 2);
    const peakHz = (buf: Float32Array): number => {
      let bestF = 35;
      let bestM = 0;
      for (let f = 35; f <= 200; f += 2) {
        const m = strength(buf, f);
        if (m > bestM) {
          bestM = m;
          bestF = f;
        }
      }
      return bestF;
    };
    expect(peakHz(fastTail)).toBeGreaterThan(peakHz(slowTail) * 1.3);
  });

  it('places a vehicle to the side it is on and fades with distance', () => {
    const [left, right] = renderTraffic([voice({ pos: [-10, 1.0, -4] })], 1.2);
    expect(rms(left.slice(RATE / 2))).toBeGreaterThan(rms(right.slice(RATE / 2)) * 2.2);
    const [near] = renderTraffic([voice({ pos: [0, 1.0, -8] })], 1.2);
    const [far] = renderTraffic([voice({ pos: [0, 1.0, -48] })], 1.2);
    expect(rms(far.slice(RATE / 2))).toBeLessThan(rms(near.slice(RATE / 2)) / 3);
  });

  it('adds a two-tone horn and uses horn_car / horn_truck recordings when loaded', () => {
    const [quiet] = renderTraffic([voice({ horn: false })], 1.0);
    const [loud] = renderTraffic([voice({ horn: true })], 1.0);
    const qTail = quiet.slice(RATE / 4);
    const lTail = loud.slice(RATE / 4);
    // 'four' profile horn: 410 Hz + 410 * 1.25 = 512.5 Hz
    expect(strength(lTail, 410)).toBeGreaterThan(strength(qTail, 410) * 4);
    expect(strength(lTail, 410 * 1.25)).toBeGreaterThan(strength(qTail, 410 * 1.25) * 4);

    // Loaded horn_car and horn_truck samples trigger on rising horn edge
    const makeToneSample = (id: string, hz: number): LoadedSample => {
      const left = new Int16Array(Math.floor(RATE * 0.4));
      for (let i = 0; i < left.length; i++) {
        left[i] = Math.round(Math.sin((2 * Math.PI * hz * i) / RATE) * 28000);
      }
      return { id, sampleRate: RATE, channels: 1, left, loopStart: 0, loopEnd: 0 };
    };
    const [carHorn] = renderTraffic([voice({ kind: 'four', horn: true })], 0.5, (g) => {
      g.samples.loadSample(makeToneSample('horn_car', 910));
    });
    const [truckHorn] = renderTraffic([voice({ kind: 'truck', horn: true })], 0.5, (g) => {
      g.samples.loadSample(makeToneSample('horn_truck', 235));
    });
    expect(strength(carHorn, 910)).toBeGreaterThan(strength(quiet.subarray(0, carHorn.length), 910) * 6);
    expect(strength(truckHorn, 235)).toBeGreaterThan(strength(quiet.subarray(0, truckHorn.length), 235) * 6);
  });

  it('lets a pass rush by and die away', () => {
    const graph = new SoundGraph(RATE);
    graph.registerModule(new TrafficDsp(RATE, graph.samples));
    graph.handleEvent({ type: 'whoosh', strength: 1, pan: 0.8 });
    const renderBlock = (sec: number): [Float32Array, Float32Array] => {
      const n = Math.ceil((sec * RATE) / 128) * 128;
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      for (let at = 0; at < n; at += 128) graph.render(l.subarray(at, at + 128), r.subarray(at, at + 128));
      return [l, r];
    };
    const [firstL, firstR] = renderBlock(0.4);
    expect(rms(firstR)).toBeGreaterThan(rms(firstL));
    renderBlock(1.5);
    expect(rms(renderBlock(0.3)[0])).toBeLessThan(1e-4);
  });

  it('crunches on a collision, harder when faster', () => {
    const hit = (speed: number): number => {
      const graph = createGameGraph(RATE);
      graph.setFrame(defaultAudioFrame());
      graph.handleEvent({ type: 'vehicleCrash', speed, heavy: speed > 10, glass: speed > 14 });
      const n = Math.ceil((0.5 * RATE) / 128) * 128;
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      for (let at = 0; at < n; at += 128) graph.render(l.subarray(at, at + 128), r.subarray(at, at + 128));
      return rms(l);
    };
    expect(hit(20)).toBeGreaterThan(hit(3) * 1.5);
  });

  it('stays in range and cheap with every voice busy', () => {
    const graph = createGameGraph(RATE);
    graph.setCar('gt3');
    const base = defaultAudioFrame();
    graph.setFrame({
      ...base,
      engine: { ...base.engine, rpm: 6000, load: 1, speed: 60 },
      chassis: { ...base.chassis, speed: 60, slip: 0.5 },
    });
    graph.setTraffic(
      Array.from({ length: 6 }, (_, i) =>
        voice({
          id: i + 1,
          kind: i === 4 ? 'truck' : i === 5 ? 'bike' : 'four',
          pos: [(i - 2.5) * 4, 1.0, -10 - i * 5],
          speed: 15 + i * 4,
          horn: i === 0,
          airBrake: i === 4,
        }),
      ),
    );
    graph.handleEvent({ type: 'whoosh', strength: 1, pan: 0 });
    graph.handleEvent({ type: 'vehicleCrash', speed: 30, heavy: true, glass: true });
    const left = new Float32Array(128);
    const right = new Float32Array(128);
    const started = performance.now();
    for (let i = 0; i < (RATE * 4) / 128; i++) {
      graph.render(left, right);
      expect(left.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
      expect(right.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    }
    expect(performance.now() - started).toBeLessThan(1600);
  });
});

describe('traffic sound direction', () => {
  const listener: Listener = { x: 0, z: 0, rightX: 1, rightZ: 0, vx: 0, vz: -30, interior: 0 };
  const rng = createRandom(1);

  it('shifts pitch up while closing and down while parting', () => {
    expect(doppler(30, -25)).toBeGreaterThan(1.1);
    expect(doppler(-30, 25)).toBeLessThan(0.9);
    expect(firingRate('four', 20)).toBeGreaterThan(firingRate('four', 0));
    expect(firingRate('diesel', 0)).toBeLessThan(firingRate('bike', 0));
  });

  it('voices only the nearest six and keeps each in its slot', () => {
    const sound = createTrafficSound(() => 0);
    const cars = Array.from({ length: 10 }, (_, i) => createVehicle(i + 1, -1, 10 + i * 12, rng, []));
    const player = { s: 0, u: 1.9, vs: 30, halfLength: 2.32, halfWidth: 1.02 };
    const first = sound.update(cars, listener, player, 0.03).voices;
    expect(first).toHaveLength(6);
    const moved = sound.update(cars.map((c) => ({ ...c, s: c.s - 1 })), listener, player, 0.03).voices;
    expect(moved).toHaveLength(6);
    moved.forEach((v, i) => expect(v.id).toBe(first[i]!.id));
  });

  it('rushes and hoots when a car is passed very closely', () => {
    const sound = createTrafficSound(() => 0);
    const near = { ...createVehicle(1, -1, 2, rng, [], 0), u: -0.4, v: 25 };
    const player = { s: 0, u: 1.9, vs: 30, halfLength: 2.32, halfWidth: 1.02 };
    sound.update([near], listener, player, 0.03);
    const after = sound.update([{ ...near, s: -1 }], listener, player, 0.03);
    expect(after.whoosh?.strength).toBeGreaterThan(0.5);
    expect(after.voices[0]?.horn).toBe(true);
  });

  it('triggers airBrake on a heavy truck/bus decelerating sharply or coming to a stop', () => {
    const sound = createTrafficSound(() => 0);
    const player = { s: 0, u: 1.9, vs: 0, halfLength: 2.32, halfWidth: 1.02 };
    const semiKind = VEHICLES.findIndex((v) => v.id === 'semi');
    const heavy = { ...createVehicle(99, 1, 15, rng, [], semiKind), v: 10 };
    sound.update([heavy], listener, player, 0.1);
    const braking = sound.update([{ ...heavy, v: 6 }], listener, player, 0.1);
    expect(braking.voices[0]?.kind).toBe('truck');
    expect(braking.voices[0]?.airBrake).toBe(true);
  });
});
