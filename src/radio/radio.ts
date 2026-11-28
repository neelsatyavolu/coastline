/**
 * The car radio: one audio element streaming a station's tracks into whatever
 * gain node it is given. That node carries volume and mute; this module only
 * decides when to stream. Nothing is fetched unless a station is on, a node is
 * connected and the sound can be heard.
 */
import { STATIONS, type StationId, type Track } from './stations';

export type Tuning = 'off' | StationId;

/** `waiting`: on, but muted or sound has not started. */
export type RadioStatus = 'off' | 'waiting' | 'loading' | 'playing' | 'failed';

export interface RadioState {
  readonly tuning: Tuning;
  readonly status: RadioStatus;
  /** The track tuned in, or null while the radio is off. */
  readonly track: Track | null;
}

/** The parts of an `HTMLAudioElement` that are used. */
export interface RadioElement {
  src: string;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface Radio {
  tune(tuning: Tuning): void;
  /** Where the music goes; null while there is no sound system. */
  connect(node: GainNode | null): void;
  /** False while muted, at zero volume or out of sight. */
  setAudible(audible: boolean): void;
  state(): RadioState;
  onChange(listener: (state: RadioState) => void): void;
}

export interface RadioOptions {
  readonly element?: () => RadioElement;
  /** Where the music files are served from. */
  readonly base?: string;
}

export function createRadio(options: RadioOptions = {}): Radio {
  const make = options.element ?? ((): RadioElement => new Audio());
  const base = options.base ?? `${import.meta.env.BASE_URL}assets/radio/`;
  const listeners: Array<(state: RadioState) => void> = [];
  /** The track each station is on. */
  const place = new Map<StationId, number>();
  let tuning: Tuning = 'off';
  let status: RadioStatus = 'off';
  let node: GainNode | null = null;
  let audible = false;
  let element: RadioElement | null = null;
  /** The element's way into the sound graph; it can only be made once. */
  let source: MediaElementAudioSourceNode | null = null;
  let wired: GainNode | null = null;
  /** The file the element holds, or null when it holds none. */
  let loaded: string | null = null;
  let broken = 0;

  const station = () => STATIONS.find((s) => s.id === tuning) ?? null;
  const track = (): Track | null => {
    const on = station();
    return on ? on.tracks[place.get(on.id) ?? 0]! : null;
  };
  const state = (): RadioState => ({ tuning, status, track: track() });
  const tell = (next: RadioStatus): void => {
    status = next;
    for (const listener of listeners) listener(state());
  };

  const skip = (): void => {
    const on = station();
    if (on) place.set(on.id, ((place.get(on.id) ?? 0) + 1) % on.tracks.length);
  };

  const unload = (): void => {
    if (!element || loaded === null) return;
    loaded = null;
    element.pause();
    // Dropping the source and loading nothing is what stops a download.
    element.removeAttribute('src');
    element.load();
  };

  const create = (): RadioElement => {
    const made = make();
    made.preload = 'auto';
    // Events from a source that has been dropped are not about any track.
    made.addEventListener('playing', () => {
      if (loaded === null) return;
      broken = 0;
      tell('playing');
    });
    made.addEventListener('ended', () => {
      if (loaded === null) return;
      skip();
      loaded = null;
      sync();
    });
    made.addEventListener('error', () => {
      const on = station();
      if (loaded === null || !on) return;
      console.warn(`The radio could not play ${loaded}.`);
      loaded = null;
      broken++;
      if (broken >= on.tracks.length) {
        element?.pause();
        tell('failed');
        return;
      }
      skip();
      sync();
    });
    return made;
  };

  const wire = (to: GainNode): void => {
    if (wired === to) return;
    source ??= (to.context as AudioContext).createMediaElementSource(element as HTMLMediaElement);
    if (wired) source.disconnect();
    source.connect(to);
    wired = to;
  };

  /** Brings the element into line with what is wanted. */
  function sync(): void {
    const wanted = track();
    if (!wanted) {
      unload();
      tell('off');
      return;
    }
    if (status === 'failed') return tell('failed');
    if (!node || !audible) {
      element?.pause();
      tell('waiting');
      return;
    }
    element ??= create();
    wire(node);
    const fresh = loaded !== wanted.file;
    if (fresh) {
      loaded = wanted.file;
      element.src = base + wanted.file;
    }
    tell('loading');
    const asked = loaded;
    element.play().catch((error: unknown) => {
      // Aborted means something newer was asked for; a broken file raises `error` too.
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'AbortError' || name === 'NotSupportedError' || asked !== loaded || !audible) return;
      console.warn('The radio could not start.', error);
      tell('failed');
    });
  }

  return {
    tune(next) {
      if (next === tuning) return;
      unload();
      tuning = next;
      broken = 0;
      status = 'off';
      sync();
    },
    connect(next) {
      if (next === node) return;
      node = next;
      if (!node && source && wired) {
        source.disconnect();
        wired = null;
      }
      sync();
    },
    setAudible(next) {
      if (next === audible) return;
      audible = next;
      sync();
    },
    state,
    onChange(listener) {
      listeners.push(listener);
    },
  };
}
