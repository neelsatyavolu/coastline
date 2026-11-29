// Checks the relay end to end: `wrangler dev --port 8787`, then `node scripts/dev/room-check.mjs`.
import assert from 'node:assert/strict';

const base = process.argv[2] ?? 'ws://127.0.0.1:8787';
const room = `check${Date.now().toString(36)}`.slice(0, 16);

const join = (origin = 'http://localhost:5273', id = '') => new Promise((resolve, reject) => {
  const socket = new WebSocket(`${base}/room/${room}${id && `?player=${id}`}`, { headers: { Origin: origin } });
  const inbox = [];
  const waiting = [];
  const player = {
    socket,
    next: () => new Promise((got, late) => {
      if (inbox.length) return got(inbox.shift());
      const timer = setTimeout(() => late(new Error('Nothing arrived')), 3000);
      waiting.push((m) => { clearTimeout(timer); got(m); });
    }),
    say: (message) => socket.send(typeof message === 'string' ? message : JSON.stringify(message)),
    closed: new Promise((done) => socket.addEventListener('close', (e) => done(e.code))),
  };
  socket.addEventListener('message', ({ data }) => {
    const message = data === 'pong' ? data : JSON.parse(data);
    if (waiting.length) waiting.shift()(message);
    else inbox.push(message);
  });
  socket.addEventListener('open', () => resolve(player));
  socket.addEventListener('error', () => reject(new Error('Could not connect')));
});

const pose = { at: 5, health: 90, score: 0, dentFront: 0, dentRear: 0.2, dentLeft: 0, dentRight: 0, x: 1, z: 2, heading: 0, vf: 3, vr: 0, yawRate: 0, steer: 0, brake: 0, spin: 0, gear: 1, rpm: 900, solid: true, driven: true };

const a = await join();
assert.deepEqual(await a.next(), { t: 'welcome', you: 1, peers: [] });
a.say({ t: 'hello', car: 'gt3', paint: 0 });
a.say('ping');
assert.equal(await a.next(), 'pong');

const b = await join();
assert.deepEqual(await b.next(), { t: 'welcome', you: 2, peers: [{ slot: 1, hello: { t: 'hello', car: 'gt3', paint: 0 } }] });
assert.deepEqual(await a.next(), { t: 'join', from: 2 });

b.say('junk');
b.say({ t: 'pose', pose: { ...pose, x: 'far' }, rtt: 0 });
b.say({ t: 'pose', pose, rtt: 10, from: 1 });
assert.deepEqual(await a.next(), { t: 'pose', pose, rtt: 10, from: 2 });

const c = await join();
await c.next();
await a.next();
await b.next();
a.say({ t: 'hit', to: 3, dvx: 1, dvz: 0, dyaw: 0, closing: 5 });
a.say({ t: 'pose', pose, rtt: 0 });
assert.equal((await c.next()).t, 'hit');
assert.equal((await b.next()).t, 'pose', 'a hit goes only to the player hit');
await c.next();

const d = await join();
await d.next();
for (const p of [a, b, c]) await p.next();
const e = await join();
assert.equal(await e.closed, 4001, 'a fifth player is refused');

d.socket.close(1000);
assert.deepEqual(await a.next(), { t: 'leave', from: 4 });

await assert.rejects(join('https://elsewhere.example'), 'another site is refused');

// A page that reconnects takes its own seat back, and the others hear one leave.
const first = await join(undefined, 'samepage');
await first.next();
for (const p of [a, b, c]) await p.next();
const again = await join(undefined, 'samepage');
assert.equal((await again.next()).you, 4, 'the old seat is freed for the same page');
assert.deepEqual(await a.next(), { t: 'leave', from: 4 });
assert.deepEqual(await a.next(), { t: 'join', from: 4 });
await first.closed;
again.say({ t: 'pose', pose, rtt: 0 });
assert.equal((await a.next()).t, 'pose', 'the old socket closing says nothing more');
again.socket.close(1000);

for (const p of [a, b, c]) p.socket.close(1000);
console.log('Relay checks passed.');
