// Flat-out Jesko on self-drive for N minutes (flat-out build): chunks, barriers, traffic.
// Usage: node jesko.mjs <minutes> <out.json>
import { writeFileSync } from 'node:fs';
import { connect, open, live, stats, info, sleep } from './cdp.mjs';

const minutes = Number(process.argv[2] ?? 5);
const out = process.argv[3] ?? 'jesko.json';
const c = await connect();
await open(c, process.env.DIST ?? 'flat-dist', 'mute&stats&car=jesko');
await c.evaluate(`window.coastline.rig.view = 'chase'; true`);
// Watcher runs every frame inside the page.
await c.evaluate(`(() => {
  const k = window.coastline, P = window.coastlinePolice, L = window.__lanes, T = window.__tunnels;
  const w = window.__watch = { frames: 0, maxSpeed: 0, speedSum: 0, missingNear: 0, missingFar: 0, missingNearMax: 0, worstNear: null,
    barrier: 0, worstBarrier: 0, overlaps: 0, passThrough: 0, deepest: 0, startS: P.quarry.s, endS: 0, events: [] };
  const last = new Map();
  const f = () => {
    const q = P.quarry, car = k.simulation.view;
    const speed = Math.hypot(car.vf ?? 0, 0);
    w.frames++; w.speedSum += speed; w.maxSpeed = Math.max(w.maxSpeed, speed); w.endS = q.s;
    // Chunks: which indexes exist around the car.
    const origin = k.stage.world.originS, have = new Set();
    for (const g of k.stage.world.group.children) have.add(Math.round((origin - g.position.z) / 120));
    const c0 = Math.floor(q.s / 120);
    let near = 0, far = 0;
    for (let i = c0 - 1; i <= c0 + 8; i++) if (!have.has(i)) near++;
    for (let i = c0 + 9; i <= c0 + 18; i++) if (!have.has(i)) far++;
    if (near) { w.missingNear++; if (near > w.missingNearMax) { w.missingNearMax = near; w.worstNear = { s: Math.round(q.s), speed: +speed.toFixed(1) }; } }
    if (far) w.missingFar++;
    // Barriers: the car's centre past the barrier line by more than half its width.
    const sea = L.barrierSea(q.s), land = L.barrierLand(q.s);
    if (!T.inTunnel(q.s)) {
      const past = Math.max(q.u - sea, land - q.u);
      if (past > 0) { w.barrier++; w.worstBarrier = Math.max(w.worstBarrier, past); if (w.events.length < 20) w.events.push({ type: 'barrier', s: Math.round(q.s), u: +q.u.toFixed(2), past: +past.toFixed(2) }); }
    }
    // Traffic: deep overlap, or swapping ends while side by side within the bodies.
    for (const v of P.vehicles()) {
      const ds = v.s - q.s, du = v.u - q.u;
      if (Math.abs(ds) < 1.6 && Math.abs(du) < 1.0) { w.overlaps++; w.deepest = Math.max(w.deepest, 1.6 - Math.abs(ds)); }
      const prev = last.get(v.id);
      if (prev !== undefined && Math.sign(prev) !== Math.sign(ds) && Math.abs(prev - ds) < 20 && Math.abs(du) < 1.4) {
        w.passThrough++; if (w.events.length < 20) w.events.push({ type: 'through', id: v.id, s: Math.round(q.s), du: +du.toFixed(2), speed: +speed.toFixed(1) });
      }
      last.set(v.id, ds);
    }
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
  return true;
})()`);
const samples = [];
const t0 = Date.now();
while (Date.now() - t0 < minutes * 60000) {
  const frames = stats(await live(c, 30));
  const w = await c.evaluate(`(() => { const w = window.__watch; return { ...w, events: w.events.length, meanSpeed: +(w.speedSum / w.frames).toFixed(1) }; })()`);
  const i = await info(c);
  samples.push({ t: Math.round((Date.now() - t0) / 1000), frames, w, info: i });
  console.log(JSON.stringify({ t: samples.at(-1).t, frames, s: Math.round(w.endS), maxSpeed: +w.maxSpeed.toFixed(1), meanSpeed: w.meanSpeed, missingNear: w.missingNear, missingFar: w.missingFar, barrier: w.barrier, overlaps: w.overlaps, through: w.passThrough, heap: i.heap, geos: i.geos, tex: i.tex }));
}
const final = await c.evaluate(`window.__watch`);
writeFileSync(out, JSON.stringify({ samples, final, errors: c.errors }, null, 1));
console.log('final', JSON.stringify({ ...final, events: final.events }), 'errors', c.errors.length, c.errors.slice(0, 5));
c.close();
