// Bytes fetched before Drive (page ready), cache disabled. Usage: node firstload.mjs <path> [query]
import { connect, sleep, ORIGIN } from './cdp.mjs';
const [path = 'cur-dist', query = ''] = process.argv.slice(2);
const c = await connect();
await c.send('Network.enable');
await c.send('Network.setCacheDisabled', { cacheDisabled: true });
const urls = new Map(), sizes = new Map();
c.listeners.push((m) => {
  if (m.method === 'Network.responseReceived') urls.set(m.params.requestId, m.params.response.url);
  if (m.method === 'Network.loadingFinished') sizes.set(m.params.requestId, m.params.encodedDataLength);
});
await c.send('Page.navigate', { url: `${ORIGIN}/${path}/index.html?mute${query ? '&' + query : ''}` });
let ready = false;
for (let i = 0; i < 240 && !ready; i++) {
  await sleep(500);
  ready = await c.evaluate(`(() => { const r = document.getElementById('ready'); const w = document.getElementById('watch'); return !!(r && !r.hidden && w.getAttribute('aria-disabled') !== 'true'); })()`).catch(() => false);
}
await sleep(3000);
const before = [...sizes].map(([id, n]) => [urls.get(id) ?? id, n]);
const total = before.reduce((s, [, n]) => s + n, 0);
console.log(JSON.stringify({ path, requests: before.length, totalMB: +(total / 1048576).toFixed(2) }));
for (const [u, n] of before.sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log((n / 1048576).toFixed(2).padStart(6), 'MB', u.replace(ORIGIN + '/' + path + '/', ''));
await c.send('Network.setCacheDisabled', { cacheDisabled: false });
c.close();
