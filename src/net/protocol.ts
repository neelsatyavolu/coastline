/**
 * What players and the relay say to each other, shared by both. Everything read
 * from the network is rebuilt field by field, so nothing unknown gets through.
 */
export const SEATS = 4;
/** Longest message a player may send, characters. */
export const MAX_MESSAGE = 900;
/** Close code: all four seats are taken. */
export const ROOM_FULL = 4001;

/** Messages a second one player may keep sending, and the burst allowed. */
const RATE = 60;

/** A car as another player needs it to draw and hit it. */
export interface Pose {
  /** The sender's clock when it left, milliseconds since its page opened. */
  readonly at: number;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly vf: number;
  readonly vr: number;
  readonly yawRate: number;
  /** Front wheel angle, radians. */
  readonly steer: number;
  readonly brake: number;
  readonly spin: number;
  readonly gear: number;
  readonly rpm: number;
  /** False on the title screen, paused or self-driving: others pass through it. */
  readonly solid: boolean;
  /** Has taken to the road: a car still on its title screen is not shown. */
  readonly driven: boolean;
  /** 100 whole, 0 wrecked. */
  readonly health: number;
  /** Cars this player has wrecked. */
  readonly score: number;
  /** How battered each side looks, 0 to 1. */
  readonly dentFront: number;
  readonly dentRear: number;
  readonly dentLeft: number;
  readonly dentRight: number;
}

export interface Hello { readonly t: 'hello'; readonly car: string; readonly paint: number }
export interface PoseMessage { readonly t: 'pose'; readonly pose: Pose; readonly rtt: number }
/** The change in the other car's speed (world axes) from a hit the sender saw. */
export interface Hit {
  readonly t: 'hit'; readonly to: number; readonly dvx: number; readonly dvz: number; readonly dyaw: number;
  /** Closing speed of the hit, which both cars' damage is worked out from. */
  readonly closing: number;
}
/** The sender is wrecked, and `by` did it. */
export interface Wreck { readonly t: 'wreck'; readonly by: number }
export type ClientMessage = Hello | PoseMessage | Hit | Wreck;

export interface Peer { readonly slot: number; readonly hello: Hello | null }
export type ServerMessage =
  | { readonly t: 'welcome'; readonly you: number; readonly peers: readonly Peer[] }
  | { readonly t: 'join'; readonly from: number }
  | { readonly t: 'leave'; readonly from: number }
  | (ClientMessage & { readonly from: number });

type Data = Record<string, unknown>;

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);

const decode = (text: string): Data | null => {
  try {
    const value: unknown = JSON.parse(text);
    return isData(value) ? value : null;
  } catch {
    // Not JSON: dropped like any other bad message.
    return null;
  }
};

const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && value >= min && value <= max;

const slotOf = (value: unknown): number | null =>
  Number.isInteger(value) && within(value, 1, SEATS) ? (value as number) : null;

const LIMITS = {
  at: [0, 1e12], health: [0, 100], score: [0, 9999],
  dentFront: [0, 1], dentRear: [0, 1], dentLeft: [0, 1], dentRight: [0, 1],
  x: [-1e7, 1e7], z: [-1e7, 1e7], heading: [-1e6, 1e6], vf: [-200, 200], vr: [-200, 200], yawRate: [-20, 20],
  steer: [-2, 2], brake: [0, 1], spin: [-500, 500], gear: [-1, 12], rpm: [0, 25000],
} as const;

const poseOf = (value: unknown): Pose | null => {
  if (!isData(value) || typeof value.solid !== 'boolean' || typeof value.driven !== 'boolean') return null;
  const out: Record<string, number> = {};
  for (const [name, [min, max]] of Object.entries(LIMITS)) {
    const field = value[name];
    if (!within(field, min, max)) return null;
    out[name] = field;
  }
  return { ...(out as unknown as Omit<Pose, 'solid' | 'driven'>), solid: value.solid, driven: value.driven };
};

const messageOf = (data: Data): ClientMessage | null => {
  if (data.t === 'hello') {
    const { car, paint } = data;
    if (typeof car !== 'string' || !/^[a-z0-9]{1,12}$/.test(car) || !within(paint, 0, 40)) return null;
    return Number.isInteger(paint) ? { t: 'hello', car, paint } : null;
  }
  if (data.t === 'pose') {
    const pose = poseOf(data.pose);
    return pose && within(data.rtt, 0, 5000) ? { t: 'pose', pose, rtt: data.rtt } : null;
  }
  if (data.t === 'hit') {
    const to = slotOf(data.to);
    const { dvx, dvz, dyaw, closing } = data;
    if (to === null || !within(dvx, -200, 200) || !within(dvz, -200, 200) || !within(dyaw, -20, 20)) return null;
    return within(closing, 0, 300) ? { t: 'hit', to, dvx, dvz, dyaw, closing } : null;
  }
  if (data.t === 'wreck') {
    const by = slotOf(data.by);
    return by === null ? null : { t: 'wreck', by };
  }
  return null;
};

/** A message from a player, or null if it is not one. */
export function parseClient(text: string): ClientMessage | null {
  if (text.length > MAX_MESSAGE) return null;
  const data = decode(text);
  return data && messageOf(data);
}

const peerOf = (value: unknown): Peer | null => {
  if (!isData(value)) return null;
  const slot = slotOf(value.slot);
  if (slot === null) return null;
  const hello = isData(value.hello) ? messageOf(value.hello) : null;
  return { slot, hello: hello?.t === 'hello' ? hello : null };
};

/** A message from the relay, or null if it is not one. */
export function parseServer(text: string): ServerMessage | null {
  const data = decode(text);
  if (!data) return null;
  if (data.t === 'welcome') {
    const you = slotOf(data.you);
    if (you === null || !Array.isArray(data.peers)) return null;
    return { t: 'welcome', you, peers: data.peers.map(peerOf).filter((p): p is Peer => p !== null) };
  }
  const from = slotOf(data.from);
  if (from === null) return null;
  if (data.t === 'join' || data.t === 'leave') return { t: data.t, from };
  const message = messageOf(data);
  return message && { ...message, from };
}

/** The lowest seat nobody holds, or null when the room is full. */
export function freeSlot(taken: readonly number[]): number | null {
  for (let slot = 1; slot <= SEATS; slot++) if (!taken.includes(slot)) return slot;
  return null;
}

export const validRoom = (room: unknown): room is string =>
  typeof room === 'string' && /^[a-z0-9]{6,16}$/.test(room);

export interface Budget { readonly left: number; readonly at: number }

export const newBudget = (now: number): Budget => ({ left: RATE, at: now });

/** Spends one message from the budget at `now` milliseconds, if there is one. */
export function allow({ left, at }: Budget, now: number): { ok: boolean; budget: Budget } {
  const filled = Math.min(RATE, left + (Math.max(0, now - at) * RATE) / 1000);
  const ok = filled >= 1;
  return { ok, budget: { left: ok ? filled - 1 : filled, at: now } };
}
