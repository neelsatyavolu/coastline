/**
 * The radio's three stations. This is also the credits manifest: each licence was
 * checked on the track's own Wikimedia Commons page on 2026-11-28, and
 * `scripts/assets/radio.mjs` builds public/assets/radio from `download`.
 * The shipped files are re-encoded to AAC and matched in loudness.
 */

export interface Licence {
  readonly name: 'CC0 1.0' | 'CC BY 3.0' | 'CC BY 4.0';
  readonly url: string;
}

export interface Track {
  /** Name in public/assets/radio. */
  readonly file: string;
  readonly title: string;
  readonly author: string;
  /** The track's own page, where its licence is stated. */
  readonly source: string;
  /** The original that was downloaded. */
  readonly download: string;
  readonly licence: Licence;
  /** Size and SHA-256 of the shipped file. */
  readonly bytes: number;
  readonly sha256: string;
}

export type StationId = 'surf' | 'night' | 'lounge';

export interface Station {
  readonly id: StationId;
  readonly name: string;
  readonly tracks: readonly Track[];
}

const BY3: Licence = { name: 'CC BY 3.0', url: 'https://creativecommons.org/licenses/by/3.0/' };
const BY4: Licence = { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' };
const PAGE = 'https://commons.wikimedia.org/wiki/File:';
const FILES = 'https://upload.wikimedia.org/wikipedia/commons/';

export const STATIONS: readonly Station[] = [
  {
    id: 'surf',
    name: 'Surf',
    tracks: [
      {
        file: 'surf-shimmy.m4a', title: 'Surf Shimmy', author: 'Kevin MacLeod', licence: BY3,
        source: `${PAGE}Surf_Shimmy_%28ISRC_USUAN1700018%29.mp3`,
        download: `${FILES}c/c3/Surf_Shimmy_%28ISRC_USUAN1700018%29.mp3`,
        bytes: 1128412, sha256: '448e6174105aed7c6d30e3efe2cf909f533b854a603bf4a3ed9420633d58222b',
      },
      {
        file: 'sock-hop.m4a', title: 'Sock Hop', author: 'Kevin MacLeod', licence: BY3,
        source: `${PAGE}Sock_Hop_%28ISRC_USUAN1100495%29.mp3`,
        download: `${FILES}d/d5/Sock_Hop_%28ISRC_USUAN1100495%29.mp3`,
        bytes: 1528601, sha256: 'e4faec581be1aaf6daec345fe7e24ebafb62a707678806f7d93663e116cd7db1',
      },
    ],
  },
  {
    id: 'night',
    name: 'Night drive',
    tracks: [
      {
        file: 'driving-to-the-night.m4a', title: 'Driving to the Night', author: 'Frank Schroeter', licence: BY4,
        source: `${PAGE}Driving_to_the_Night_by_Frank_Schroeter.ogg`,
        download: `${FILES}0/0d/Driving_to_the_Night_by_Frank_Schroeter.ogg`,
        bytes: 1815396, sha256: 'e7e2b49e874a19399c9972e0e4baff724398b3f2bed00cd67f5b2994aef8c197',
      },
      {
        file: 'journey-to-the-80s.m4a', title: 'Journey To The 80s', author: 'Frank Schroeter', licence: BY4,
        source: `${PAGE}Journey_To_The_80s_by_Frank_Schroeter.ogg`,
        download: `${FILES}8/82/Journey_To_The_80s_by_Frank_Schroeter.ogg`,
        bytes: 1845388, sha256: 'dea1938b8d38af78a61a86386e4773d5cfe0dcced6a2c73ba314f23cf8720a83',
      },
    ],
  },
  {
    id: 'lounge',
    name: 'Lounge',
    tracks: [
      {
        file: 'kool-kats.m4a', title: 'Kool Kats', author: 'Kevin MacLeod', licence: BY3,
        source: `${PAGE}Kool_Kats_%28ISRC_USUAN1100601%29.mp3`,
        download: `${FILES}0/08/Kool_Kats_%28ISRC_USUAN1100601%29.mp3`,
        bytes: 1842959, sha256: 'd333f1fa1dd2a3a5f277a1aa595f03e46a8efc7c92a06e02f54f58cc562e6abe',
      },
      {
        file: 'i-knew-a-guy.m4a', title: 'I Knew a Guy', author: 'Kevin MacLeod', licence: BY3,
        source: `${PAGE}I_Knew_a_Guy_%28ISRC_USUAN1100199%29.mp3`,
        download: `${FILES}2/27/I_Knew_a_Guy_%28ISRC_USUAN1100199%29.mp3`,
        bytes: 1532664, sha256: '670e73010e074681fc57dcec12619f6211e536dfd93e95a4b41352028c791991',
      },
    ],
  },
];

export const nameOf = (track: Track): string => `“${track.title}” by ${track.author}`;
export const creditOf = (track: Track): string => `${nameOf(track)}, ${track.licence.name}`;
