// Runs benchmark scenarios. Usage: node run.mjs <plan.json> <out.json>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { connect, open, live, stats, info, sleep } from './cdp.mjs';

const [planFile, outFile] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planFile, 'utf8'));
const results = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : [];
const c = await connect();
const LIVE = plan.live ?? 15;
const WARM = plan.warm ?? 3;

for (const sc of plan.scenarios) {
  if (results.some((r) => r.scenario === sc.name)) continue;
  c.errors.length = 0;
  await open(c, sc.path, `mute&stats${sc.query ? '&' + sc.query : ''}`, sc.prefs ?? {});
  const pos = async () => c.evaluate(`window.coastlinePolice ? Math.round(window.coastlinePolice.quarry.s) : ${sc.s ?? 600}`);
  if (sc.s !== undefined) {
    await c.evaluate(`window.coastline.simulation.reset(${sc.s}); true`);
  }
  if (sc.wanted) {
    await c.evaluate(`window.coastlinePolice.wanted(${sc.wanted}); window.__minLevel = 9; window.__keep = setInterval(() => { const p = window.coastlinePolice; window.__minLevel = Math.min(window.__minLevel, p.pursuit.level); if (p.pursuit.level < ${sc.wanted}) p.wanted(${sc.wanted}); }, 250); true`);
    await sleep(10000);
  }
  await sleep((sc.warm ?? 6) * 1000);
  const rows = [];
  for (const view of sc.views) {
    if (sc.wanted) await c.evaluate(`window.coastlinePolice.pursuit.level < ${sc.wanted} && window.coastlinePolice.wanted(${sc.wanted}); true`);
    await c.evaluate(`window.coastline.rig.view = '${view}'; true`);
    await sleep(WARM * 1000);
    const s0 = await pos();
    if (sc.wanted) await c.evaluate(`window.__minLevel = 9; true`);
    const frames = stats(await live(c, LIVE));
    const i = await info(c);
    const police = sc.wanted ? await c.evaluate(`(() => { const p = window.coastlinePolice; return { min: window.__minLevel, level: p.pursuit.level, units: p.squad.units.length, heli: !!p.response.heli }; })()`) : null;
    const cost = null;
    const scale = /scale ([\d.]+)/.exec(i.stats)?.[1];
    const row = { scenario: sc.name, view, s: s0, ...frames, calls: i.calls, tris: i.tris, size: i.size, scale, cost, police, errors: [...c.errors] };
    rows.push(row);
  }
  if (plan.bench !== false) {
    for (const row of rows) {
      const b = await c.evaluate(`window.coastline.bench(${row.s}, '${row.view}', ${plan.benchFrames ?? 600})`);
      row.cost = { p50: b.medianMs, p95: b.p95Ms, p999: b.p999Ms };
      await sleep(500);
    }
  }
  for (const row of rows) { row.errors = [...c.errors]; results.push(row); console.log(JSON.stringify(row)); }
  writeFileSync(outFile, JSON.stringify(results, null, 1));
}
c.close();
