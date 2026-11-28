import * as THREE from 'three';
import { loadPreferences } from './core/settings';
import { createGame, type Game } from './game/game';
import { createStage } from './game/scene';
import { PROFILES } from './render/quality';
import { element } from './ui/hud';
import { createMenu } from './ui/menu';
import { applyConditions } from './world/conditions/apply';
import { conditionsFromQuery } from './world/conditions/presets';
import './ui/styles.css';

async function boot(): Promise<void> {
  // `?lab=cars&car=<id>` opens the car lab instead of the game (src/car/lab.ts).
  if (new URLSearchParams(location.search).get('lab') === 'cars') {
    const { runCarLab } = await import('./car/lab');
    await runCarLab(element<HTMLCanvasElement>('view'));
    return;
  }
  const preferences = loadPreferences();
  // `?mute` starts a session muted without touching the saved volume (used by automated checks).
  const startMuted = new URLSearchParams(location.search).has('mute');
  let game: Game | null = null;
  const menu = createMenu(preferences, {
    start: (watch) => game?.menu.start(watch),
    resume: () => game?.menu.resume(),
    pause: () => game?.menu.pause(),
    change: (next) => game?.menu.change(next),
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
    const stage = await createStage(renderer, () => farAhead, (f) => menu.progress(f * 0.6, 'Loading the coast'));
    // `?conditions=dusk|night|rain|fog` for testing until the menu offers a choice.
    applyConditions(stage, conditionsFromQuery(location.search));
    // Handy for inspecting the scene from the console while developing.
    if (import.meta.env.DEV) Object.assign(window, { coastline: { stage, renderer, THREE, applyConditions } });
    game = createGame(renderer, stage, menu, preferences, (value) => { farAhead = value; }, startMuted);
    await game.run();
  } catch (error) {
    console.error(error);
    menu.fail(`Coastline couldn’t start. ${error instanceof Error ? error.message : 'Reload the page to try again.'}`);
  }
}

void boot();
