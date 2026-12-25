import * as THREE from 'three';
import { carById } from './car/catalog';
import { loadPreferences } from './core/settings';
import { createGame, type Game } from './game/game';
import { loadProgress, saveProgress } from './game/progress';
import { createStage } from './game/scene';
import { initialChoice, patrolChoice, withChoice, type GarageChoice } from './garage/choice';
import type { CircuitApp } from './circuit/app';
import type { Preferences } from './core/settings';
import { setUpInvites } from './net/panel';
import { roomFromQuery } from './net/room';
import { PROFILES } from './render/quality';
import { element } from './ui/hud';
import { createMenu } from './ui/menu';
import { levelFromQuery } from './race/level';
import { setUpRaceMode } from './race/menu';
import { applyConditions } from './world/conditions/apply';
import { conditionsFromQuery } from './world/conditions/presets';
import { patrolWorld } from './world/roadProfile';
import { suspectFor } from './patrol/pursuit';
import './ui/styles.css';

async function boot(): Promise<void> {
  // `?lab=cars&car=<id>` opens the car lab instead of the game (src/car/lab.ts).
  if (new URLSearchParams(location.search).get('lab') === 'cars') {
    const { runCarLab } = await import('./car/lab');
    await runCarLab(element<HTMLCanvasElement>('view'));
    return;
  }
  const saved = loadPreferences();
  // `?conditions=` and `?car=` set this visit's choice (automated checks use them).
  const preferences = location.search.includes('conditions=')
    ? { ...saved, conditions: conditionsFromQuery(location.search) } : saved;

  // `?mute` starts a session muted without touching the saved volume (used by automated checks).
  // In dev builds, `?mute&samples` still fetches and decodes audio samples silently.
  const params = new URLSearchParams(location.search);
  const startMuted = params.has('mute');
  const allowMutedFetch = import.meta.env.DEV && params.has('samples');
  // `?race=<level>` is race mode; otherwise `?room=` is a drive shared with friends.
  const race = levelFromQuery(location.search);
  const room = race === null ? roomFromQuery(location.search) : null;
  const patrol = race === null && room === null && params.has('patrol');
  const choice: GarageChoice = patrol ? patrolChoice(location.search) : initialChoice(loadProgress(), location.search);
  let conditions = preferences.conditions;
  let game: Game | null = null;
  // Before the menu is made: its summary reads whether this is a shared drive.
  setUpInvites(room, () => conditions);
  setUpRaceMode(race);
  element('patrol').addEventListener('click', () => {
    const url = new URL(location.href);
    url.searchParams.set('patrol', '');
    location.assign(url);
  });
  let lede = (_car: string): void => {};
  if (patrol) {
    document.body.classList.add('in-patrol');
    element('start').querySelector('h1')!.textContent = patrolWorld === 'highway' ? 'Highway patrol' : 'Town patrol';
    const highway = patrolWorld === 'highway';
    document.body.classList.toggle('patrol-highway', highway);
    element('loading-text').textContent = highway ? 'Loading the coast' : 'Loading the city';
    const range = preferences.units === 'mph' ? '23 ft' : '7 m';
    // The suspect depends on the cruiser, so the garage rewrites this when the cruiser changes.
    lede = (car) => {
      const suspect = suspectFor(car).short;
      element('lede').textContent = highway
        ? `Chase a ${suspect} up the coast highway or clock passing cars from the shoulder. It weaves through traffic at speed, so PIT it or let backup ram it. Disable it, then stop within ${range} for four seconds.`
        : `A shift is five calls, each with someone different at the wheel. Box them in or wreck them, then stop within ${range} for four seconds. Start at golden hour and finish after dark.`;
    };
    lede(choice.car);
    element('drive').textContent = highway ? 'Start pursuit' : 'Start shift';
    // The patrol world is fixed when the page loads, so changing it reloads.
    const beats = document.querySelectorAll<HTMLInputElement>('input[name="beat"]');
    for (const beat of beats) {
      beat.checked = beat.value === patrolWorld;
      beat.addEventListener('change', () => {
        const url = new URL(location.href);
        if (beat.value === 'highway') url.searchParams.set('highway', '');
        else url.searchParams.delete('highway');
        location.assign(url);
      });
    }
  }
  if (race !== null) {
    await bootCircuit(preferences, choice, startMuted);
    return;
  }
  const menu = createMenu(preferences, choice, {
    start: (watch, beat) => game?.menu.start(watch, beat),
    resume: () => game?.menu.resume(),
    pause: () => game?.menu.pause(),
    change: (next) => {
      conditions = next.conditions;
      game?.menu.change(next);
    },
    choose: (next) => {
      lede(next.car);
      game?.menu.choose(next);
    },
    ui: (cue) => game?.menu.ui(cue),
  });

  try {
    const canvas = element<HTMLCanvasElement>('view');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!context) {
      menu.fail('This browser can’t run WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration on.');
      return;
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // The frame has several passes; the game resets the counters once per frame.
    renderer.info.autoReset = false;
    // Reading each program's log makes the page wait for the driver to compile.
    renderer.debug.checkShaderErrors = import.meta.env.DEV;
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      menu.fail('The graphics device was reset. Reload the page to carry on.');
      element('start').classList.remove('gone');
    });

    let farAhead = PROFILES[preferences.quality].farAhead;
    const entry = carById(choice.car);
    const stage = await createStage(
      renderer, () => farAhead, (f) => menu.progress(f * 0.6, patrolWorld === 'town' ? 'Loading the city' : 'Loading the coast'),
      entry, entry.look.paints[choice.paint]!.colour, room,
    );
    // The chosen car would not load and the GT3 came instead: show and keep that.
    const onRoad = stage.entry.spec.id === choice.car ? choice : { car: stage.entry.spec.id, paint: 0 };
    if (patrol && onRoad !== choice) throw new Error('The patrol car could not be loaded.');
    if (onRoad !== choice) {
      saveProgress(withChoice(loadProgress(), onRoad));
      menu.showChoice(onRoad);
    }
    applyConditions(stage, preferences.conditions);
    // Handy for inspecting the scene from the console while developing.
    if (import.meta.env.DEV) Object.assign(window, { coastline: { stage, renderer, THREE, applyConditions } });
    game = createGame(
      renderer, stage, menu, preferences, onRoad, (value) => { farAhead = value; },
      startMuted, allowMutedFetch,
    );
    await game.run();
  } catch (error) {
    console.error(error);
    menu.fail(`Coastline couldn’t start. ${error instanceof Error ? error.message : 'Reload the page to try again.'}`);
  }
}

/** Race mode: the circuit instead of the coast, behind the same menus. */
async function bootCircuit(preferences: Preferences, choice: GarageChoice, startMuted: boolean): Promise<void> {
  let app: CircuitApp | null = null;
  const menu = createMenu(preferences, choice, {
    start: () => app?.menu.start(),
    resume: () => app?.menu.resume(),
    pause: () => app?.menu.pause(),
    change: (next) => app?.menu.change(next),
    choose: (next) => app?.menu.choose(next),
    ui: (cue) => app?.menu.ui(cue),
  });
  try {
    const canvas = element<HTMLCanvasElement>('view');
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!context) {
      menu.fail('This browser can’t run WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration on.');
      return;
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      menu.fail('The graphics device was reset. Reload the page to carry on.');
      element('start').classList.remove('gone');
    });
    const { createCircuitApp } = await import('./circuit/app');
    app = createCircuitApp(renderer, menu, preferences, choice, startMuted);
    await app.run();
  } catch (error) {
    console.error(error);
    menu.fail(`The race couldn’t start. ${error instanceof Error ? error.message : 'Reload the page to try again.'}`);
  }
}

void boot();
