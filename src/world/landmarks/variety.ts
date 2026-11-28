/** What makes one house, chapel or ranch differ from the next. Pure functions. */
import { hash } from '../../core/noise';
import type { Site } from '../sites';
import type { Tint } from './material';
import type { ModelName } from './placement';

/** Walls, roof and accent. */
const PALETTES: Record<ModelName, readonly Tint[]> = {
  houseCedar: [
    [0x8a5a38, 0x55565c, 0x3f7576], [0x6f7f86, 0x3b3d44, 0xc4571f], [0x7a3326, 0x6d7072, 0xd9caa6],
    [0x9d8f78, 0x6b3a2c, 0x2f4a39], [0x4f5f4a, 0x57504a, 0xb98a2c],
  ],
  houseCottage: [
    [0xded8cb, 0x5b4638, 0x2d4f66], [0x9fb4b8, 0x4a4d55, 0x9c2f20], [0xe0c27e, 0x7a3b2a, 0x2f4a39],
    [0xc9998a, 0x514a47, 0xe9e4d8], [0xa8b592, 0x8a3a2a, 0xe9e4d8],
  ],
  houseModern: [
    [0xe6dfcf, 0x55565c, 0x7d847f], [0xb9a98f, 0x55565c, 0x8a5a38], [0x8f9698, 0x55565c, 0x36393d],
    [0xd9c3a2, 0x55565c, 0x5e1d15],
  ],
  lighthouse: [[0xe9e4d8, 0x9c2f20, 0x9c2f20], [0xe9e4d8, 0x2f4a39, 0x2f4a39], [0xd9caa6, 0x5e1d15, 0x2b2b2e]],
  ranch: [[0x8e3524, 0x9ba1a3, 0x3f7576], [0x8a8072, 0x93705a, 0x9c2f20], [0x5f6f5a, 0x8a3a2a, 0xb98a2c]],
  chapel: [[0xe6dfcf, 0x5b4638, 0x9c2f20], [0xcbae86, 0xa2492c, 0x2d4f66], [0xb8c4c4, 0x55565c, 0x2f4a39]],
  vista: [[0, 0, 0]],
  camp: [[0, 0, 0]],
};

/** How many sites pass before a kind comes round again, so neighbours never match. */
const ROUND: Record<ModelName, number> = {
  houseCedar: 4, houseCottage: 4, houseModern: 4, lighthouse: 8, ranch: 8, chapel: 8, vista: 8, camp: 8,
};

const turn = (site: Site, name: ModelName): number => Math.floor(site.id / ROUND[name]);
const wrap = (value: number, count: number): number => ((value % count) + count) % count;

export function tintFor(site: Site, name: ModelName): Tint {
  const palettes = PALETTES[name];
  return palettes[wrap(turn(site, name), palettes.length)]!;
}

/** Which of a model's `count` arrangements stands on this site. */
export function arrangementFor(site: Site, name: ModelName, count: number): number {
  // Overlooks come round twice as often as the rest, so they count twice as fast.
  const step = name === 'vista' ? Math.floor(site.id / 4) : turn(site, name);
  return wrap(step + (name.startsWith('house') ? Math.floor(hash(site.id, 977) * count) : 0), count);
}
