// Drives and reports what happened in each slow frame.
// Usage: node hitch.mjs <path> <query> <seconds> [view] [s] [wanted]
import { connect, open, sleep } from './cdp.mjs';

const [path = 'cur-dist', query = '', seconds = '60', view = 'far', s, wanted] = process.argv.slice(2);
const c = await connect();
await open(c, path, `mute&stats${query ? '&' + query : ''}`, JSON.parse(process.env.PREFS ?? '{}'), process.env.EARLY ? -1 : 1500);
if (process.env.EARLY) setTimeout(() => c.evaluate(`document.getElementById('watch').click(); true`), Number(process.env.EARLY) * 1000);
await c.evaluate(`window.coastline.rig.view = '${view}'; true`);
if (s) await c.evaluate(`window.coastline.simulation.reset(${s}); true`);
if (wanted) await c.evaluate(`window.coastlinePolice.wanted(${wanted}); true`);
if (!process.env.EARLY) await sleep(1500);
const report = await c.evaluate(`new Promise((done) => {
  const k = window.coastline, r = k.renderer;
  const acc = { render: 0, renders: 0, world: 0, feats: {}, chunk: {} };
  const wrap = (obj, name, key, into) => {
    const orig = obj[name].bind(obj);
    obj[name] = (...a) => { const t = performance.now(); const out = orig(...a); into[key] = (into[key] ?? 0) + performance.now() - t; return out; };
  };
  const ro = r.render.bind(r);
  r.render = (...a) => { const t = performance.now(); ro(...a); acc.render += performance.now() - t; acc.renders++; };
  wrap(k.stage.world, 'update', 'world', acc);
  { const ob = k.stage.props.build.bind(k.stage.props); k.stage.props.build = (d) => { const t0 = performance.now(); const o = ob(d); acc.props = (acc.props ?? 0) + performance.now() - t0; acc.added = d.index + '/' + d.lod; return o; }; }
  { const T = k.THREE; const od = T.BufferGeometry.prototype.dispose; T.BufferGeometry.prototype.dispose = function () { const t0 = performance.now(); od.call(this); acc.dispose = (acc.dispose ?? 0) + performance.now() - t0; acc.disposed = (acc.disposed ?? 0) + 1; };
    const oc = T.BufferGeometry.prototype.computeBoundingSphere; T.BufferGeometry.prototype.computeBoundingSphere = function () { const t0 = performance.now(); oc.call(this); acc.bounds = (acc.bounds ?? 0) + performance.now() - t0; }; }
  k.stage.features.forEach((f, i) => {
    const name = (f.group && f.group.name) || ('f' + i);
    if (f.update) wrap(f, 'update', name, acc.feats);
    if (f.buildChunk) wrap(f, 'buildChunk', name, acc.chunk);
  });
  if (${Number(process.env.WANTED ?? 0)}) setTimeout(() => window.coastlinePolice.wanted(${Number(process.env.WANTED ?? 0)}), 2000);
  let when = 0; for (const [v, sec] of ${JSON.stringify((process.env.SWITCH ?? '').split(',').filter(Boolean).map((x) => x.split(':')))}) { setTimeout(() => { k.rig.view = v; }, when * 1000); when += Number(sec); }
  const slow = []; let last = null, prev = 0, progs = r.info.programs.length, tex = r.info.memory.textures, geo = r.info.memory.geometries, n = 0;
  const end = performance.now() + ${Number(seconds) * 1000};
  const f = (t) => {
    const dt = prev ? t - prev : 0; prev = t; n++;
    const p = r.info.programs.length, x = r.info.memory.textures, g = r.info.memory.geometries;
    const cur = { props: acc.props ?? 0, added: acc.added, dispose: acc.dispose ?? 0, disposed: acc.disposed ?? 0, bounds: acc.bounds ?? 0, progs: p - progs, tex: x - tex, render: acc.render, renders: acc.renders, world: acc.world ?? 0, feats: acc.feats, chunk: acc.chunk };
    const use = last ?? cur; last = cur;
    if (dt > 12) {
      const top = (o) => Object.entries(o).filter(([, v]) => v > 0.8).map(([k2, v]) => k2 + ':' + v.toFixed(1)).join(' ');
      slow.push({ view: k.rig.view, at: +(t / 1000).toFixed(2), dt: +dt.toFixed(1), s: Math.round(window.coastlinePolice?.quarry.s ?? 0), newPrograms: use.progs, newTex: use.tex, newProgramsNow: cur.progs,
        render: +use.render.toFixed(1), renders: use.renders, world: +use.world.toFixed(1), props: +use.props.toFixed(1), added: use.added, dispose: +use.dispose.toFixed(1), disposed: use.disposed, bounds: +use.bounds.toFixed(1), feats: top(use.feats), chunk: top(use.chunk),
        now: { render: +cur.render.toFixed(1), world: +cur.world.toFixed(1), feats: top(cur.feats), chunk: top(cur.chunk) } });
    }
    progs = p; tex = x; geo = g;
    acc.render = 0; acc.renders = 0; acc.world = 0; acc.props = 0; acc.added = null; acc.dispose = 0; acc.disposed = 0; acc.bounds = 0; acc.feats = {}; acc.chunk = {};
    if (t < end) requestAnimationFrame(f); else done({ frames: n, programs: p, slow, stats: document.getElementById('stats').textContent });
  };
  requestAnimationFrame(f);
})`);
console.log(JSON.stringify({ stats: report.stats, frames: report.frames, programs: report.programs, slowCount: report.slow.length }));
for (const x of report.slow) console.log(JSON.stringify(x));
console.log('errors', c.errors);
c.close();
