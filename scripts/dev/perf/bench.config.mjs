// Production bundle that keeps the DEV-only console hooks (window.coastline, ?wanted)
// but not the synchronous shader error checks. Measurement only.
// FLATOUT=1 also lifts the self-drive 31 m/s cruise cap (bend and traffic limits stay)
// and exposes the lane and tunnel helpers, for the flat-out endurance drive.
const root = process.env.BENCH_ROOT;
const flat = ['1', '2', '3'].includes(process.env.FLATOUT);
// FLATOUT=2 ignores the traffic, police and rival limits too: it drives into whatever is ahead.
const blind = process.env.FLATOUT === '2' || process.env.FLATOUT === '3';
export default {
  root, base: './', logLevel: 'warn',
  worker: { format: 'es' },
  build: { minify: process.env.MINIFY !== '0', target: 'es2022', outDir: process.env.BENCH_OUT, emptyOutDir: true, chunkSizeWarningLimit: 5000 },
  plugins: [{
    name: 'bench-hooks', enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/src/main.ts')) {
        let out = code.replace('renderer.debug.checkShaderErrors = import.meta.env.DEV', 'renderer.debug.checkShaderErrors = false');
        if (flat) out = `import * as __lanes from './world/lanes';\nimport * as __tunnels from './world/tunnels';\nObject.assign(window, { __lanes, __tunnels });\n${out}`;
        return out;
      }
      if (process.env.FLATOUT === '3' && id.endsWith('/src/car/autopilot.ts')) {
        // Drives at the tyres' limit, not at a comfortable pace: for the flat-out endurance check only.
        const out = code.replace('const ROAD_LATERAL = 6.5;', 'const ROAD_LATERAL = 15;').replace('const BEND_LATERAL = 4.2;', 'const BEND_LATERAL = 11;').replace('const BRAKING = 3;', 'const BRAKING = 9;');
        if (out === code) throw new Error('autopilot patch target missing');
        return out;
      }
      if (flat && id.endsWith('/src/game/simulation.ts')) {
        const before = 'Math.min(31, ...features.map((f) => f.autopilotLimit?.(probe) ?? 31))';
        if (!code.includes(before)) throw new Error('flat-out patch target missing');
        return code.replace(before, blind ? '200' : 'Math.min(200, ...features.map((f) => f.autopilotLimit?.(probe) ?? 200))');
      }
    },
  }],
};
