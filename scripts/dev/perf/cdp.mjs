// Minimal Chrome DevTools Protocol client over Node's built-in WebSocket.
export const PORT = 9350;
export const ORIGIN = 'http://127.0.0.1:5300';

export async function connect() {
  const list = await (await globalThis.fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let id = 0;
  const waiting = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) {
      const { ok, fail } = waiting.get(msg.id);
      waiting.delete(msg.id);
      msg.error ? fail(new Error(JSON.stringify(msg.error))) : ok(msg.result);
    } else if (msg.method) listeners.forEach((l) => l(msg));
  };
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const n = ++id;
    waiting.set(n, { ok, fail });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evaluate = async (expression, awaitPromise = true) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`eval: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const errors = [];
  listeners.push((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) {
      errors.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push(`log: ${msg.params.entry.text} ${msg.params.entry.url ?? ''}`);
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');
  return { send, evaluate, errors, listeners, close: () => ws.close() };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Loads a page and waits until the game is ready and watching. */
export async function open(c, path, query, prefs = {}, settle = 1500) {
  await c.send('Page.navigate', { url: `${ORIGIN}/${path}/index.html?blank` });
  await sleep(500);
  await c.evaluate(`localStorage.setItem('coastline.preferences', ${JSON.stringify(JSON.stringify(prefs))}); true`);
  await c.send('Page.navigate', { url: `${ORIGIN}/${path}/index.html?${query}` });
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    const ready = await c.evaluate(`(() => { const w = document.getElementById('watch'); const r = document.getElementById('ready'); return !!(window.coastline && window.coastline.bench && w && r && !r.hidden && w.getAttribute('aria-disabled') !== 'true'); })()`).catch(() => false);
    if (ready) break;
    if (i === 239) throw new Error('game never became ready');
  }
  if (settle < 0) return;
  await c.evaluate(`document.getElementById('watch').click(); true`);
  await sleep(settle);
}

/** Records rAF frame intervals for `seconds` while the game runs itself. */
export const live = (c, seconds) => c.evaluate(`new Promise((done) => {
  const out = []; let prev = 0; const end = performance.now() + ${seconds * 1000};
  const f = (t) => { if (prev) out.push(t - prev); prev = t; if (t < end) requestAnimationFrame(f); else done(out); };
  requestAnimationFrame(f);
})`);

export function stats(times) {
  const s = [...times].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return { n: s.length, p50: +q(0.5).toFixed(2), p99: +q(0.99).toFixed(2), p999: +q(0.999).toFixed(2), max: +s[s.length - 1].toFixed(2), over11: s.filter((v) => v > 11).length };
}

export const info = (c) => c.evaluate(`(() => { const k = window.coastline; const i = k.renderer.info; const d = k.renderer.domElement;
  return { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures, size: d.width + 'x' + d.height,
    heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
    stats: document.getElementById('stats')?.textContent ?? '' }; })()`);
