// CPU profile of a drive window; prints the heaviest stacks inside slow frames.
// Usage: node profile.mjs <path> <query> <startSec> <seconds> [view]
import { connect, open, sleep } from './cdp.mjs';

const [path = 'raw-dist', query = '', startSec = '30', seconds = '10', view = 'far'] = process.argv.slice(2);
const c = await connect();
await open(c, path, `mute&stats${query ? '&' + query : ''}`);
await c.evaluate(`window.coastline.rig.view = '${view}'; true`);
await sleep(Number(startSec) * 1000);
await c.send('Profiler.enable');
await c.send('Profiler.setSamplingInterval', { interval: 100 });
await c.send('Profiler.start');
const slow = await c.evaluate(`new Promise((done) => { const out = []; let prev = 0; const end = performance.now() + ${Number(seconds) * 1000};
  const f = (t) => { if (prev && t - prev > 12) out.push([prev, t]); prev = t; if (t < end) requestAnimationFrame(f); else done(out); }; requestAnimationFrame(f); })`);
const { profile } = await c.send('Profiler.stop');
console.log('slow frames', slow.length);
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const ch of n.children ?? []) parent.set(ch, n.id);
const label = (n) => `${n.callFrame.functionName || '(anon)'}@${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
// Find runs of non-idle samples longer than 15 ms: those are the hitches.
let t = profile.startTime;
const samples = profile.samples.map((id, i) => { t += profile.timeDeltas[i]; return { id, t }; });
const idle = (id) => ['(idle)', '(program)', '(garbage collector)'].includes(byId.get(id).callFrame.functionName) && byId.get(id).callFrame.functionName !== '(garbage collector)';
const runs = [];
let run = null;
for (const s of samples) {
  if (!idle(s.id)) { if (!run) run = { from: s.t, ids: [] }; run.ids.push(s); run.to = s.t; } else if (run) { if (run.to - run.from > 15000) runs.push(run); run = null; }
}
console.log('busy runs > 15 ms', runs.length);
for (const r of runs.slice(0, 4)) {
  const self = new Map(), total = new Map();
  for (const s of r.ids) {
    const n = byId.get(s.id);
    self.set(label(n), (self.get(label(n)) ?? 0) + 1);
    const seen = new Set();
    for (let id = s.id; id; id = parent.get(id)) { const l = label(byId.get(id)); if (!seen.has(l)) { seen.add(l); total.set(l, (total.get(l) ?? 0) + 1); } }
  }
  const ms = (v) => (v / 10).toFixed(1);
  console.log(`\nrun ${((r.to - r.from) / 1000).toFixed(1)} ms`);
  console.log(' self:', [...self].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${ms(v)}`).join(' | '));
  console.log(' total:', [...total].sort((a, b) => b[1] - a[1]).slice(0, 22).map(([k, v]) => `${k} ${ms(v)}`).join(' | '));
}
c.close();
