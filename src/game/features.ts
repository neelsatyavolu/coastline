/** Every optional part of the world, in the order it is loaded and updated. */
import { geologyFeature } from '../world/geology/feature';
import { ridgesFeature } from '../world/geology/ridgesFeature';
import { floraFeature } from '../world/flora/feature';
import { createSeaFeature } from '../world/sea/feature';
import { createRoadside, createSites } from '../world/landmarks';
import { createAir } from '../world/air/air';
import { createTunnels } from '../world/tunnel/feature';
import { createPlaces } from '../world/places/feature';
import { createTrafficFeature } from '../traffic/feature';
import { createScoringFeature } from '../challenges/feature';
import { createSpeedTrapFeature } from '../challenges/trapFeature';
import { createRaceFeature } from '../challenges/raceFeature';
import { createPoliceFeature } from '../police/feature';
import { createPeopleFeature } from '../police/peopleFeature';
import { createTownScene } from '../patrol/town/scene';
import { createPatrolFeature } from '../patrol/feature';
import { patrolRoad } from '../world/roadProfile';
import { createPitFeature } from '../pit/feature';
import { createFriendsFeature } from '../net/feature';
import type { FeatureFactory } from './feature';

const COAST = [
  // Add one factory per line.
  geologyFeature,
  ridgesFeature,
  floraFeature,
  createSeaFeature,
  createSites,
  createRoadside,
  createTunnels,
  createPlaces,
  createAir,
];

export const FEATURES: readonly FeatureFactory[] = [
  ...COAST,
  createTrafficFeature,
  // After traffic: the rival drives round it.
  createSpeedTrapFeature,
  createRaceFeature,
  // After traffic and the rival: it steers round the vehicles they report.
  createPoliceFeature,
  // After traffic and police: it lines up on the vehicles they report.
  createPitFeature,
  // After police: people leap clear of police cars too.
  createPeopleFeature,
  createScoringFeature,
];

/** What each browser would simulate for itself, so friends would see different cars. */
const ALONE_ONLY: readonly FeatureFactory[] = [
  createTrafficFeature, createSpeedTrapFeature, createRaceFeature, createPoliceFeature, createPitFeature,
];

/** The features for this visit: all of them alone, or the scenery and friends in a shared drive. */
export function featuresFor(room: string | null, patrol = false): readonly FeatureFactory[] {
  if (room !== null) return [...FEATURES.filter((f) => !ALONE_ONLY.includes(f)), createFriendsFeature(room)];
  if (patrol) return patrolRoad ? [createTownScene, createTrafficFeature, createPatrolFeature] : [...COAST, createTrafficFeature, createPatrolFeature];
  return FEATURES;
}
