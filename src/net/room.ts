/** Which shared drive this page is in, if any, and the links in and out of it. */
import type { ConditionsId } from '../world/conditions/presets';
import { validRoom } from './protocol';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const LENGTH = 10;

/** A colour for each seat, for name tags and the road strip. */
export const SEAT_COLOURS = ['#ffb22e', '#4fc3f7', '#ff7a90', '#9be564'] as const;
export const seatColour = (slot: number): string => SEAT_COLOURS[(slot - 1) % SEAT_COLOURS.length]!;

/** A health bar's colour: yellow, red when nearly wrecked. */
export const healthColour = (health: number): string => (health > 35 ? '#ffb22e' : '#ff4a32');

export function roomFromQuery(search: string): string | null {
  const room = new URLSearchParams(search).get('room');
  return validRoom(room) ? room : null;
}

/** A room name nobody can guess. */
export const newRoom = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(LENGTH)), (n) => LETTERS[n % LETTERS.length]).join('');

/** The link a friend opens: this page, the room and the creator's sky. */
export function inviteLink(page: string, room: string, conditions: ConditionsId): string {
  const url = new URL(page);
  url.search = new URLSearchParams({ room, conditions }).toString();
  url.hash = '';
  return url.href;
}
