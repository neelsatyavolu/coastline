import { roomFromQuery } from '../net/room';

const query = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;

/** Where patrol is driven: the suburban town (`?patrol`) or the coast highway (`?patrol&highway`).
 * `?patrol=<car>` already names the cruiser, so the highway has its own parameter. */
export const patrolWorld: 'town' | 'highway' | null = query?.has('patrol') && !query.has('race')
  && roomFromQuery(window.location.search) === null ? (query.has('highway') ? 'highway' : 'town') : null;

// The town is a separate world. Its traffic coordinates are Cartesian (u=x, s=-z).
export const patrolRoad = patrolWorld === 'town';
