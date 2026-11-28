// Muted soak: self-drive with forced level 5 chases, condition, car and view changes.
// Usage: node soak.mjs <minutes> <out.json>
import { writeFileSync } from 'node:fs';
import { connect, open, live, stats, info, sleep } from './cdp.mjs';

const minutes = Number(process.argv[2] ?? 30);
const out = process.argv[3] ?? 'soak.json';
const CONDS = ['golden', 'dusk', 'night', 'rain', 'fog'];
const CARS = ['gt3', 'vanquish', 'emira', 'taycan', 'p1', '765lt', 'w1', 'nevera', 'one1', 'jesko'];
const VIEWS = ['chase', 'far', 'cockpit', 'hood', 'bumper', 'wheel', 'cinema'];
const BLOCK = 90;

const c = await connect();
await c.send('HeapProfiler.enable');
await open(c, 'cur-dist', 'mute&stats');
const t0 = Date.now();
const samples = [];
const memory = async (label, block) => {
  await c.send('HeapProfiler.collectGarbage');
  await sleep(300);
  const i = await info(c);
  const extra = await c.evaluate(`({ programs: window.coastline.renderer.info.programs.length, nodes: document.getElementsByTagName('*').length, s: Math.round(window.coastlinePolice.quarry.s),
    car: document.getElementById('car-name')?.textContent, cond: document.querySelector('input[name=conditions]:checked')?.value })`);
  const row = { t: Math.round((Date.now() - t0) / 1000), label, block, heap: i.heap, geos: i.geos, tex: i.tex, ...extra, errors: c.errors.length };
  samples.push(row);
  console.log(JSON.stringify(row));
};
const setCondition = (id) => c.evaluate(`(() => { const r = document.querySelector('#garage input[name=conditions][value=${id}]'); if (!r) return 'missing'; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);

const frames = [];
for (let block = 0; (Date.now() - t0) / 60000 < minutes; block++) {
  const start = Date.now();
  await memory('block start', block);
  const cond = await setCondition(CONDS[block % CONDS.length]);
  await c.evaluate(`window.coastline.garage.request('${CARS[block % CARS.length]}'); window.coastline.rig.view = '${VIEWS[block % VIEWS.length]}'; true`);
  if (cond !== 'ok') console.log('condition change failed', cond);
  await sleep(20000);
  await c.evaluate(`window.coastlinePolice.wanted(5); true`);
  // Live frames while the chase runs, kept at level 5.
  const keep = await c.evaluate(`window.__keep = setInterval(() => { const p = window.coastlinePolice; if (p.pursuit.level < 5) p.wanted(5); }, 500); true`);
  const f = stats(await live(c, 40));
  frames.push({ block, chase: true, ...f });
  await c.evaluate(`clearInterval(window.__keep); window.coastlinePolice.clear(); true`);
  const g = stats(await live(c, 15));
  frames.push({ block, chase: false, ...g });
  console.log(JSON.stringify({ block, chase: f, after: g }));
  const left = BLOCK * 1000 - (Date.now() - start);
  if (left > 0) await sleep(left);
  void keep;
}
await memory('end', -1);
writeFileSync(out, JSON.stringify({ samples, frames, errors: c.errors }, null, 1));
console.log('errors', c.errors.length, JSON.stringify(c.errors.slice(0, 10)));
c.close();
