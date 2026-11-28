/** Everything of one town that falls in a chunk, as one kit model in chunk-local space. */
import { randomStream } from '../../core/noise';
import { CHUNK_LENGTH } from '../chunkTypes';
import type { Kit } from '../landmarks/kit';
import { car, person } from '../landmarks/models/life';
import { bench, railing } from '../landmarks/models/parts';
import { Layer, S, type Surface } from '../landmarks/surfaces';
import type { Town } from '../towns';
import { facingRoad, spot, strip } from './frame';
import { forecourt, stationPose } from './forecourt';
import { station } from './station';
import { building, frontages } from './street';

const ASPHALT: Surface = { colour: 0x3a3c40, layer: Layer.gravel, tile: 2.5, roughness: 0.95, metalness: 0, glow: 0 };
const PAVING: Surface = { ...S.concrete, colour: 0xb9b2a4, tile: 1.6 };
const LAMP: Surface = { ...S.lantern, glow: 4 };
const CAR_COLOURS: readonly Surface[] = [S.red, S.white, S.blue, S.charcoal, S.teal, S.cream, S.green, S.mustard];

/** Narrow-road offsets of the street's strips, from the road out. */
const KERB = -7.7;
const PARKING = -10.2;
const PORCH = -15.8;
const FRONTAGE = -17.4;
const PROMENADE: readonly [number, number] = [7.45, 12.6];
const LAMP_STEP = 30;

function streetLamp(kit: Kit, s0: number, s: number, v: number, seaward: boolean): void {
  kit.group({ at: spot(s0, s, v, 0.12), turn: [0, facingRoad(s, seaward), 0] }, () => {
    kit.post(S.charcoal, 0.1, 5.6, [0, -0.3, 0], 8, 0.07);
    kit.bar(S.charcoal, [0, 5.2, 0], [0, 5.45, 1.5], 0.05, 6);
    kit.box(S.charcoal, [0.34, 0.16, 0.6], [0, 5.32, 1.6]);
    kit.block(LAMP, [0.26, 0.04, 0.48], [0, 5.3, 1.6]);
  });
}

/** Everything of `town` whose place along the road is in the chunk at `s0`. */
export function townInChunk(kit: Kit, town: Town, s0: number): void {
  const inside = (s: number): boolean => s >= s0 && s < s0 + CHUNK_LENGTH;
  const stationS = town.start + 35;
  if (inside(stationS)) {
    forecourt(kit, s0, stationS);
    kit.group(stationPose(s0, stationS), () => station(kit, town.id));
  }
  const length = town.end - town.streetStart;
  const a = Math.max(town.streetStart, s0);
  const b = Math.min(town.end, s0 + CHUNK_LENGTH);
  if (a < b) {
    strip(kit, s0, a, b, KERB, PARKING, 0.15, S.concrete);
    strip(kit, s0, a, b, PARKING, PORCH, 0.03, ASPHALT);
    strip(kit, s0, a, b, PORCH, FRONTAGE - 0.3, 0.18, S.deck);
    strip(kit, s0, a, b, PROMENADE[0], PROMENADE[1], 0.12, PAVING);
    for (let s = a; s < b; s += 10) {
      const q = Math.min(b, s + 10);
      railing(kit, spot(s0, s, PROMENADE[1] + 0.2, 0.12), spot(s0, q, PROMENADE[1] + 0.2, 0.12), S.white, 1.05);
    }
  }
  for (const { at, front } of frontages(length, town.id)) {
    const s = town.streetStart + at;
    if (!inside(s)) continue;
    kit.group({ at: spot(s0, s, FRONTAGE, 0.0), turn: [0, facingRoad(s), 0] }, () => building(kit, front));
  }
  const random = randomStream(town.id * 53 + Math.floor(s0 / CHUNK_LENGTH));
  for (let s = Math.ceil(a / 5.5) * 5.5; s < b; s += 5.5) {
    if (random() < 0.45) continue;
    const colour = CAR_COLOURS[Math.floor(random() * CAR_COLOURS.length)]!;
    car(kit, spot(s0, s, -13.2, 0.03), facingRoad(s) + Math.PI + (random() - 0.5) * 0.08, random() < 0.3 ? 'pickup' : 'wagon', colour);
  }
  for (let s = Math.ceil(a / LAMP_STEP) * LAMP_STEP; s < b; s += LAMP_STEP) {
    streetLamp(kit, s0, s, KERB - 0.4, false);
    streetLamp(kit, s0, s + LAMP_STEP / 2, PROMENADE[0] + 0.4, true);
  }
  for (let s = Math.ceil(a / 22) * 22 + 6; s < b; s += 22) {
    kit.group({ at: spot(s0, s, PROMENADE[1] - 1.2, 0.12), turn: [0, facingRoad(s), 0] }, () => {
      bench(kit, [0, 0, 0]);
      if (random() < 0.5) person(kit, [0.35, 0, 0.02], 0, Math.floor(random() * 12), 'sit');
    });
    if (random() < 0.5) person(kit, spot(s0, s + 8, PROMENADE[0] + 2.5, 0.12), facingRoad(s) + Math.PI / 2, Math.floor(random() * 12));
  }
  // Walkers on the pavement, each on its own spot of the curving kerb.
  for (let i = 0; i < Math.floor((b - a) / 24); i++) {
    const s = a + random() * (b - a);
    const heading = facingRoad(s) + (random() < 0.5 ? Math.PI / 2 : -Math.PI / 2) + (random() - 0.5) * 0.5;
    person(kit, spot(s0, s, KERB - 0.7 - random() * 1.6, 0.15), heading, Math.floor(random() * 12));
  }
}
