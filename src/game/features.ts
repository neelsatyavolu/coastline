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
import type { FeatureFactory } from './feature';

export const FEATURES: readonly FeatureFactory[] = [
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
  createTrafficFeature,
  // After traffic: the rival drives round it.
  createSpeedTrapFeature,
  createRaceFeature,
  // After traffic and the rival: it steers round the vehicles they report.
  createPoliceFeature,
  // After police: people leap clear of police cars too.
  createPeopleFeature,
  createScoringFeature,
];
