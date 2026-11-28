/** The radio: nothing is fetched until it is on and audible, and every track is credited. */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createRadio, type RadioElement } from '../src/radio/radio';
import { STATIONS, creditOf } from '../src/radio/stations';

function fakeElement() {
  const listeners = new Map<string, () => void>();
  const sources: string[] = [];
  let src = '';
  const element = {
    get src() { return src; },
    set src(next: string) { src = next; sources.push(next); },
    preload: '',
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(() => { src = ''; }),
    addEventListener: (type: string, listener: () => void) => { listeners.set(type, listener); },
  } satisfies RadioElement;
  return { element, sources, fire: (type: string) => listeners.get(type)?.() };
}

function fakeNode() {
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const context = { createMediaElementSource: vi.fn(() => source) };
  return { node: { context } as unknown as GainNode, context, source };
}

function setup() {
  const audio = fakeElement();
  const make = vi.fn(() => audio.element);
  const radio = createRadio({ element: make, base: 'radio/' });
  return { ...audio, make, radio, ...fakeNode() };
}

const [first, second] = STATIONS;
const url = (file: string): string => `radio/${file}`;

describe('the radio', () => {
  it('is off to begin with and fetches nothing, even with sound running', () => {
    const { radio, make, node } = setup();
    radio.connect(node);
    radio.setAudible(true);
    expect(radio.state()).toMatchObject({ tuning: 'off', status: 'off', track: null });
    expect(make).not.toHaveBeenCalled();
  });

  it('fetches nothing while muted (as under ?mute) or before sound has started', () => {
    const { radio, make, node } = setup();
    radio.tune(first!.id);
    radio.setAudible(false);
    radio.connect(node);
    expect(make).not.toHaveBeenCalled();
    expect(radio.state().status).toBe('waiting');
    radio.connect(null);
    radio.setAudible(true);
    expect(make).not.toHaveBeenCalled();
  });

  it('streams the station into the node it is given once on and audible', () => {
    const { radio, element, node, context, source } = setup();
    radio.setAudible(true);
    radio.connect(node);
    radio.tune(first!.id);
    expect(element.src).toBe(url(first!.tracks[0]!.file));
    expect(element.play).toHaveBeenCalled();
    expect(context.createMediaElementSource).toHaveBeenCalledWith(element);
    expect(source.connect).toHaveBeenCalledWith(node);
    expect(radio.state()).toMatchObject({ status: 'loading', track: first!.tracks[0] });
  });

  it('says it is playing when the element does', () => {
    const { radio, node, fire } = setup();
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    fire('playing');
    expect(radio.state().status).toBe('playing');
  });

  it('goes round the station’s tracks', () => {
    const { radio, element, node, fire } = setup();
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    for (const track of [...first!.tracks.slice(1), first!.tracks[0]!]) {
      fire('ended');
      expect(element.src).toBe(url(track.file));
    }
  });

  it('changes station, and comes back to the track it left', () => {
    const { radio, element, node, fire, context } = setup();
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    fire('ended');
    radio.tune(second!.id);
    expect(element.src).toBe(url(second!.tracks[0]!.file));
    radio.tune(first!.id);
    expect(element.src).toBe(url(first!.tracks[1]!.file));
    expect(context.createMediaElementSource).toHaveBeenCalledTimes(1);
  });

  it('pauses while muted and carries on without fetching the track again', () => {
    const { radio, element, node, sources } = setup();
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    radio.setAudible(false);
    expect(element.pause).toHaveBeenCalled();
    radio.setAudible(true);
    expect(sources).toHaveLength(1);
    expect(element.play).toHaveBeenCalledTimes(2);
  });

  it('stops the download when switched off', () => {
    const { radio, element, node, fire } = setup();
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    radio.tune('off');
    expect(element.removeAttribute).toHaveBeenCalledWith('src');
    expect(element.load).toHaveBeenCalled();
    // Dropping the source raises an error event, which is not a broken track.
    fire('error');
    expect(element.src).toBe('');
    expect(radio.state()).toMatchObject({ status: 'off', track: null });
  });

  it('moves to the new node at the cutover to another sound system', () => {
    const { radio, node, source } = setup();
    radio.setAudible(true);
    radio.connect(node);
    radio.tune(first!.id);
    const next = { context: node.context } as unknown as GainNode;
    radio.connect(next);
    expect(source.disconnect).toHaveBeenCalled();
    expect(source.connect).toHaveBeenLastCalledWith(next);
  });

  it('skips a broken track and gives up when the whole station fails', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { radio, element, node, fire, sources } = setup();
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    for (let i = 0; i < first!.tracks.length; i++) fire('error');
    expect(radio.state().status).toBe('failed');
    expect(sources).toHaveLength(first!.tracks.length);
    // Choosing it again tries again.
    radio.tune('off');
    radio.tune(first!.id);
    expect(element.src).not.toBe('');
    expect(radio.state().status).toBe('loading');
    warn.mockRestore();
  });

  it('reports a browser that will not start playing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { radio, element, node } = setup();
    element.play.mockImplementationOnce(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    await Promise.resolve();
    await Promise.resolve();
    expect(radio.state().status).toBe('failed');
    warn.mockRestore();
  });

  it('tells whoever is listening when its state changes', () => {
    const { radio, node } = setup();
    const heard = vi.fn();
    radio.onChange(heard);
    radio.connect(node);
    radio.setAudible(true);
    radio.tune(first!.id);
    expect(heard).toHaveBeenLastCalledWith(expect.objectContaining({ tuning: first!.id, status: 'loading' }));
  });
});

describe('the stations', () => {
  const tracks = STATIONS.flatMap((station) => station.tracks);
  const folder = new URL('../public/assets/radio/', import.meta.url);

  it('are three, each with music', () => {
    expect(STATIONS).toHaveLength(3);
    expect(new Set(STATIONS.map((s) => s.id)).size).toBe(3);
    for (const station of STATIONS) expect(station.tracks.length).toBeGreaterThan(0);
  });

  it('use only CC0 or CC BY music from the approved sources', () => {
    for (const track of tracks) {
      expect(track.licence.name).toMatch(/^(CC0 1\.0|CC BY [34]\.0)$/);
      expect(track.licence.url).toMatch(/^https:\/\/creativecommons\.org\//);
      expect(track.source).toMatch(/^https:\/\/(commons\.wikimedia\.org|opengameart\.org|freesound\.org)\//);
      expect(track.download).toMatch(/^https:\/\/(upload\.wikimedia\.org|opengameart\.org|cdn\.freesound\.org)\//);
    }
  });

  it('ship exactly the recorded files, at most 12 MB in all', () => {
    expect(readdirSync(folder).sort()).toEqual(tracks.map((t) => t.file).sort());
    let total = 0;
    for (const track of tracks) {
      const data = readFileSync(new URL(track.file, folder));
      expect(data.length).toBe(track.bytes);
      expect(createHash('sha256').update(data).digest('hex')).toBe(track.sha256);
      total += data.length;
    }
    expect(total).toBeLessThanOrEqual(12_000_000);
  });

  it('credit every track with author, source page and licence, here and in the README', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    for (const track of tracks) {
      expect(creditOf(track)).toBe(`“${track.title}” by ${track.author}, ${track.licence.name}`);
      const row = readme.split('\n').find((line) => line.includes(`(${track.source})`));
      expect(row, track.title).toBeDefined();
      for (const part of [track.title, track.author, track.licence.name, track.licence.url]) expect(row).toContain(part);
    }
  });
});
