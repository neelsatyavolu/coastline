/** Approved audio sample manifest schema, URL/licence verification, and budget checks. */

import type { CarId, SampleLicence, SampleManifest, SampleManifestEntry } from '../types';

export const AUDIO_DISK_BUDGET_BYTES = 30_000_000;
export const AUDIO_SINGLE_FILE_MAX_BYTES = 26_214_400; // 25 MiB (Cloudflare single-file limit)
export const SHARED_DECODED_BUDGET_BYTES = 32_000_000;
export const CAR_DECODED_BUDGET_BYTES = 16_000_000;
export const ACTIVE_DECODED_BUDGET_BYTES = 48_000_000;
export const LOOP_SEAM_MAX_DBFS = -50;

export const APPROVED_LICENCES: ReadonlySet<SampleLicence> = new Set<SampleLicence>([
  'CC0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'PD',
  'Sonniss-GDC',
]);

const APPROVED_DOMAINS: readonly string[] = [
  'commons.wikimedia.org',
  'upload.wikimedia.org',
  'opengameart.org',
  'sonniss.com',
  'freesound.org',
  'polyhaven.com',
  'ambientcg.com',
];

const VALID_CARS: ReadonlySet<CarId> = new Set<CarId>([
  'gt3',
  'vanquish',
  'emira',
  'taycan',
  'p1',
  '765lt',
  'w1',
  'nevera',
  'one1',
  'jesko',
  'gt3rs',
  'f296',
  'supra',
  'czinger',
  'valkyrie',
  '918',
  'laferrari',
  'huayra',
  'rb19',
  'm4gt3',
  '720s',
  'revuelto',
  'patrol',
]);

/** The car whose recorded pack a car plays. The Hellcat cruiser shares the patrol car's sirens and Hemi. */
export const sampleCarOf = (id: CarId): CarId => (id === 'hellcat' ? 'patrol' : id);

const SHA256_RE = /^[a-f0-9]{64}$/;

export interface ManifestBudgetStats {
  readonly totalCompressedBytes: number;
  readonly maxSingleFileBytes: number;
  readonly sharedDecodedBytes: number;
  readonly carDecodedBytes: Readonly<Partial<Record<CarId, number>>>;
  readonly maxCarDecodedBytes: number;
  readonly maxActiveDecodedBytes: number;
}

export interface ManifestValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly stats: ManifestBudgetStats;
}

export function isApprovedLicence(value: unknown): value is SampleLicence {
  return typeof value === 'string' && APPROVED_LICENCES.has(value as SampleLicence);
}

export function isApprovedSourceUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (!parsed.pathname || parsed.pathname === '/') return false;
  for (let i = 0; i < APPROVED_DOMAINS.length; i++) {
    const domain = APPROVED_DOMAINS[i]!;
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

function isCarId(value: unknown): value is CarId {
  return typeof value === 'string' && VALID_CARS.has(value as CarId);
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid audio manifest: ${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function parseEntry(raw: unknown, index: number): SampleManifestEntry {
  const obj = asObject(raw, `entries[${index}]`);
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const path = typeof obj.path === 'string' ? obj.path.trim() : '';
  const sampleRate = Number(obj.sampleRate);
  const channels = obj.channels === 1 || obj.channels === 2 ? obj.channels : 0;
  const bytes = Number(obj.bytes);
  const decodedBytes = Number(obj.decodedBytes);
  const sha256 = typeof obj.sha256 === 'string' ? obj.sha256.trim().toLowerCase() : '';
  const author = typeof obj.author === 'string' ? obj.author.trim() : '';
  const sourceUrl = typeof obj.sourceUrl === 'string' ? obj.sourceUrl.trim() : '';
  const licence = obj.licence;
  const licenceUrl = typeof obj.licenceUrl === 'string' ? obj.licenceUrl.trim() : '';
  const changes = typeof obj.changes === 'string' ? obj.changes.trim() : '';
  const notes = typeof obj.notes === 'string' && obj.notes.trim().length > 0 ? obj.notes.trim() : undefined;
  const loopStart = Number(obj.loopStart ?? 0);
  const loopEnd = Number(obj.loopEnd ?? 0);
  const crossfadeSamples =
    obj.crossfadeSamples !== undefined ? Number(obj.crossfadeSamples) : undefined;
  const car = obj.car !== undefined ? obj.car : undefined;
  const rpm = obj.rpm !== undefined ? Number(obj.rpm) : undefined;
  const load = obj.load !== undefined ? obj.load : undefined;

  if (!id) throw new Error(`Invalid audio manifest: entries[${index}].id is required`);
  if (!path) throw new Error(`Invalid audio manifest: entries[${index}].path is required`);
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error(`Invalid audio manifest: entries[${index}].sampleRate must be positive`);
  }
  if (channels !== 1 && channels !== 2) {
    throw new Error(`Invalid audio manifest: entries[${index}].channels must be 1 or 2`);
  }
  if (!Number.isInteger(bytes) || bytes <= 0) {
    throw new Error(`Invalid audio manifest: entries[${index}].bytes must be a positive integer`);
  }
  if (!Number.isInteger(decodedBytes) || decodedBytes <= 0) {
    throw new Error(
      `Invalid audio manifest: entries[${index}].decodedBytes must be a positive integer`,
    );
  }
  if (!isApprovedLicence(licence)) {
    throw new Error(
      `Invalid audio manifest: entries[${index}].licence "${String(licence)}" is not approved`,
    );
  }
  if (car !== undefined && !isCarId(car)) {
    throw new Error(`Invalid audio manifest: entries[${index}].car "${String(car)}" is unknown`);
  }
  if (load !== undefined && load !== 'on' && load !== 'off') {
    throw new Error(`Invalid audio manifest: entries[${index}].load must be "on" or "off"`);
  }

  return {
    id,
    path,
    sampleRate,
    channels,
    bytes,
    decodedBytes,
    sha256,
    author,
    sourceUrl,
    licence,
    licenceUrl,
    changes,
    ...(notes !== undefined ? { notes } : {}),
    loopStart,
    loopEnd,
    ...(crossfadeSamples !== undefined ? { crossfadeSamples } : {}),
    ...(car !== undefined ? { car } : {}),
    ...(rpm !== undefined ? { rpm } : {}),
    ...(load !== undefined ? { load } : {}),
  };
}

/** Parse and structurally validate a raw JSON object as a SampleManifest. */
export function parseManifest(raw: unknown): SampleManifest {
  const obj = asObject(raw, 'root');
  const version = Number(obj.version);
  const totalBytes = Number(obj.totalBytes);
  if (!Number.isInteger(version) || version < 1) {
    throw new Error('Invalid audio manifest: version must be >= 1');
  }
  if (!Number.isInteger(totalBytes) || totalBytes < 0) {
    throw new Error('Invalid audio manifest: totalBytes must be a non-negative integer');
  }
  if (!Array.isArray(obj.entries)) {
    throw new Error('Invalid audio manifest: entries must be an array');
  }
  const entries = obj.entries.map((item, i) => parseEntry(item, i));
  return { version, totalBytes, entries };
}

/** Validate all licences, URLs, checksum formats, loop bounds, and disk/RAM budgets. */
export function validateManifest(manifest: SampleManifest): ManifestValidationResult {
  const errors: string[] = [];
  const seenIds = new Set<string>();

  let sumCompressed = 0;
  let maxSingle = 0;
  let sharedDecoded = 0;
  const carDecoded: Partial<Record<CarId, number>> = {};

  for (const entry of manifest.entries) {
    if (seenIds.has(entry.id)) {
      errors.push(`Duplicate sample id "${entry.id}"`);
    }
    seenIds.add(entry.id);

    if (!entry.author || entry.author.trim().length === 0) {
      errors.push(`Entry "${entry.id}" is missing author`);
    }
    if (!isApprovedSourceUrl(entry.sourceUrl)) {
      errors.push(`Entry "${entry.id}" has unapproved sourceUrl "${entry.sourceUrl}"`);
    }
    if (!isApprovedLicence(entry.licence)) {
      errors.push(`Entry "${entry.id}" has unapproved licence "${String(entry.licence)}"`);
    }
    if (!entry.licenceUrl || !entry.licenceUrl.startsWith('https://')) {
      errors.push(`Entry "${entry.id}" is missing valid https licenceUrl "${entry.licenceUrl}"`);
    }
    if (!entry.changes || entry.changes.trim().length === 0) {
      errors.push(`Entry "${entry.id}" is missing statement of changes`);
    }
    if (!SHA256_RE.test(entry.sha256)) {
      errors.push(`Entry "${entry.id}" has invalid sha256 "${entry.sha256}"`);
    }
    if (entry.path.includes('..') || entry.path.startsWith('/')) {
      errors.push(`Entry "${entry.id}" has unsafe relative path "${entry.path}"`);
    }
    if (entry.bytes >= AUDIO_SINGLE_FILE_MAX_BYTES) {
      errors.push(
        `Entry "${entry.id}" exceeds single-file 25 MiB cap (${entry.bytes} >= ${AUDIO_SINGLE_FILE_MAX_BYTES})`,
      );
    }
    if (!Number.isInteger(entry.loopStart) || entry.loopStart < 0) {
      errors.push(`Entry "${entry.id}" has invalid loopStart (${entry.loopStart})`);
    }
    if (!Number.isInteger(entry.loopEnd) || entry.loopEnd < 0) {
      errors.push(`Entry "${entry.id}" has invalid loopEnd (${entry.loopEnd})`);
    }
    if (entry.loopEnd > 0 && entry.loopEnd <= entry.loopStart) {
      errors.push(
        `Entry "${entry.id}" has loopEnd (${entry.loopEnd}) <= loopStart (${entry.loopStart})`,
      );
    }

    sumCompressed += entry.bytes;
    if (entry.bytes > maxSingle) maxSingle = entry.bytes;

    if (entry.car) {
      carDecoded[entry.car] = (carDecoded[entry.car] ?? 0) + entry.decodedBytes;
    } else {
      sharedDecoded += entry.decodedBytes;
    }
  }

  if (sumCompressed !== manifest.totalBytes) {
    errors.push(
      `totalBytes mismatch: manifest declares ${manifest.totalBytes}, entries sum to ${sumCompressed}`,
    );
  }
  if (sumCompressed > AUDIO_DISK_BUDGET_BYTES) {
    errors.push(
      `Total compressed audio (${sumCompressed} B) exceeds ${AUDIO_DISK_BUDGET_BYTES} B cap`,
    );
  }
  if (sharedDecoded > SHARED_DECODED_BUDGET_BYTES) {
    errors.push(
      `Shared decoded Int16 PCM (${sharedDecoded} B) exceeds ${SHARED_DECODED_BUDGET_BYTES} B cap`,
    );
  }

  let maxCarDecoded = 0;
  for (const [car, bytes] of Object.entries(carDecoded)) {
    const val = bytes ?? 0;
    if (val > CAR_DECODED_BUDGET_BYTES) {
      errors.push(
        `Car "${car}" decoded Int16 PCM (${val} B) exceeds ${CAR_DECODED_BUDGET_BYTES} B cap`,
      );
    }
    if (val > maxCarDecoded) maxCarDecoded = val;
  }

  const maxActiveDecoded = sharedDecoded + maxCarDecoded;
  if (maxActiveDecoded > ACTIVE_DECODED_BUDGET_BYTES) {
    errors.push(
      `Active decoded Int16 PCM (${maxActiveDecoded} B) exceeds ${ACTIVE_DECODED_BUDGET_BYTES} B cap`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      totalCompressedBytes: sumCompressed,
      maxSingleFileBytes: maxSingle,
      sharedDecodedBytes: sharedDecoded,
      carDecodedBytes: carDecoded,
      maxCarDecodedBytes: maxCarDecoded,
      maxActiveDecodedBytes: maxActiveDecoded,
    },
  };
}

/** Return all shared (non-car-specific) entries from the manifest. */
export function sharedEntries(manifest: SampleManifest): readonly SampleManifestEntry[] {
  return manifest.entries.filter((entry) => entry.car === undefined);
}

/** Return all engine-pack entries belonging strictly to `car`. */
export function carEntries(
  manifest: SampleManifest,
  car: CarId,
): readonly SampleManifestEntry[] {
  return manifest.entries.filter((entry) => entry.car === car);
}

/** Format a Markdown credits table suitable for README.md (including CC BY licence links & changes). */
export function formatCreditsMarkdown(manifest: SampleManifest): string {
  const lines = [
    '| Sound | Author | Licence | Changes | Source | Size |',
    '|---|---|---|---|---|---|',
  ];
  for (const entry of manifest.entries) {
    const kb = `${(entry.bytes / 1024).toFixed(1)} KB`;
    const licCell = `[${entry.licence}](${entry.licenceUrl})`;
    const changeCell = entry.notes ? `${entry.changes} (${entry.notes})` : entry.changes;
    lines.push(
      `| \`${entry.id}\` | ${entry.author} | ${licCell} | ${changeCell} | ${entry.sourceUrl} | ${kb} |`,
    );
  }
  return lines.join('\n');
}
