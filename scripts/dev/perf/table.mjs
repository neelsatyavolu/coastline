import { readFileSync } from 'node:fs';
const r = JSON.parse(readFileSync(process.argv[2], 'utf8'));
console.log('| scenario | view | s | p50 | p99 | p99.9 | max | >11ms | calls | Mtris | scale | serial p50 | serial p99.9 | police | errors |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const x of r) console.log('| ' + [x.scenario, x.view, x.s, x.p50, x.p99, x.p999, x.max, x.over11, x.calls, (x.tris/1e6).toFixed(2), x.scale, x.cost?.p50, x.cost?.p999, x.police ? `L${x.police.min ?? "?"}-${x.police.level} ${x.police.units}u${x.police.heli ? '+heli' : ''}` : '', x.errors.length].join(' | ') + ' |');
