// Cards for plants Poly Haven doesn't carry (poppy, lupine, cypress,
// eucalyptus, seed heads, bare twigs), drawn as SVG with seeded variation.

const SIZE = 512;

function stream(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wrap = (body) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${body}</svg>`);

const hsl = (h, s, l) => `hsl(${h.toFixed(0)},${s.toFixed(0)}%,${l.toFixed(0)}%)`;

const path = (d, stroke, width, fill = 'none') =>
  `<path d="${d}" stroke="${stroke}" stroke-width="${width.toFixed(1)}" fill="${fill}" stroke-linecap="round"/>`;

const leaf = (x, y, length, width, angle, fill) => {
  const bend = width * 0.9;
  return `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(0)})" fill="${fill}" `
    + `d="M0 0Q${(length * 0.45).toFixed(1)} ${(-bend).toFixed(1)} ${length.toFixed(1)} ${(width * 0.35).toFixed(1)}`
    + `Q${(length * 0.5).toFixed(1)} ${(width * 0.55).toFixed(1)} 0 0Z"/>`;
};

/** Finely cut leaves heaped along the bottom of a flower clump. */
function foliageMound(r, count, hue, reach, height) {
  let out = '';
  for (let i = 0; i < count; i++) {
    const x = 256 + (r() - 0.5) * reach;
    const y = 508 - r() * height * (1 - Math.abs(x - 256) / reach);
    out += leaf(x, y, 18 + r() * 34, 3 + r() * 4, -170 + r() * 160, hsl(hue + r() * 22, 22 + r() * 18, 22 + r() * 22));
  }
  return out;
}

function poppy() {
  const r = stream(11);
  let out = foliageMound(r, 520, 92, 390, 150);
  const heads = Array.from({ length: 34 }, () => ({ x: 256 + (r() - 0.5) * 420, y: 200 + r() * 230 }))
    .sort((a, b) => a.y - b.y);
  for (const { x, y } of heads) {
    out += path(`M${256 + (x - 256) * 0.45} 505Q${x + (r() - 0.5) * 40} ${(y + 505) / 2} ${x} ${y}`, hsl(88, 28, 34), 2.6);
    const w = 17 + r() * 17;
    const h = w * (0.7 + r() * 0.45);
    for (let p = 0; p < 4; p++) {
      const dx = (p - 1.5) * w * 0.42;
      const lift = h * (0.8 + r() * 0.35) * (p === 1 || p === 2 ? 1 : 0.86);
      out += `<path fill="${hsl(24 + r() * 14, 96, 44 + r() * 14)}" d="M${x} ${y}`
        + `C${x + dx - w * 0.75} ${y - lift * 0.35} ${x + dx - w * 0.6} ${y - lift * 1.05} ${x + dx} ${y - lift}`
        + `C${x + dx + w * 0.6} ${y - lift * 1.05} ${x + dx + w * 0.75} ${y - lift * 0.35} ${x} ${y}Z"/>`;
    }
    out += `<ellipse cx="${x}" cy="${y - h * 0.22}" rx="${w * 0.3}" ry="${h * 0.24}" fill="${hsl(14, 92, 40)}" opacity="0.65"/>`;
  }
  return wrap(out);
}

function lupine() {
  const r = stream(23);
  let out = foliageMound(r, 380, 100, 360, 170);
  const spikes = Array.from({ length: 21 }, () => ({ x: 256 + (r() - 0.5) * 370, top: 40 + r() * 230 }))
    .sort((a, b) => a.top - b.top);
  for (const { x, top } of spikes) {
    const foot = 250 + (x - 256) * 0.6;
    out += path(`M${foot} 505Q${x} 420 ${x} ${top}`, hsl(95, 26, 32), 3.4);
    const length = 120 + r() * 100;
    const base = 232 + r() * 30;
    for (let i = 0; i < 70; i++) {
      const t = i / 70;
      const y = top + t * length;
      const spread = 3 + t * 15;
      const px = x + (r() - 0.5) * spread * 2;
      const light = 33 + (1 - t) * 20 + r() * 20;
      out += `<ellipse cx="${px.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(2.4 + t * 4.2).toFixed(1)}" ry="${(3 + t * 3).toFixed(1)}" `
        + `fill="${r() < 0.12 ? hsl(250, 30, 80) : hsl(base + r() * 24, 52 + r() * 22, light)}"/>`;
    }
  }
  // Hand-shaped leaves in front of the stems.
  for (let n = 0; n < 46; n++) {
    const x = 256 + (r() - 0.5) * 380;
    const y = 495 - r() * 110;
    const fill = hsl(96 + r() * 20, 26 + r() * 14, 28 + r() * 20);
    for (let k = 0; k < 7; k++) out += leaf(x, y, 20 + r() * 14, 5, -180 + k * 30 + r() * 10, fill);
  }
  return wrap(out);
}

function seedHeads() {
  const r = stream(37);
  let out = '';
  for (let i = 0; i < 230; i++) {
    const foot = 256 + (r() - 0.5) * 190;
    const lean = (foot - 256) * (0.7 + r()) + (r() - 0.5) * 90;
    const top = 40 + r() * 300 + Math.abs(lean) * 0.4;
    const x = foot + lean;
    const colour = hsl(36 + r() * 14, 38 + r() * 24, 46 + r() * 28);
    out += path(`M${foot} 510Q${foot + lean * 0.2} ${(top + 510) / 2} ${x} ${top}`, colour, 1.3 + r() * 1.6);
    if (r() < 0.55) {
      for (let k = 0; k < 11; k++) {
        const y = top + k * 6;
        out += leaf(x - lean * 0.012 * k, y, 8 + r() * 7, 3, -90 + (k % 2 ? 38 : -38) + lean * 0.12, colour);
      }
    }
  }
  return wrap(out);
}

/** Monterey cypress: dense, upswept fans of tiny scale leaves. */
function cypressClump() {
  const r = stream(41);
  let out = '';
  for (let b = 0; b < 230; b++) {
    const angle = r() * Math.PI * 2;
    const radius = Math.pow(r(), 0.75) * 200;
    const x = 256 + Math.cos(angle) * radius;
    const y = 256 + Math.sin(angle) * radius * 0.86;
    const heading = angle + (r() - 0.5) * (radius < 90 ? 6 : 1.1);
    const length = 32 + r() * 42;
    const tone = 11 + r() * 19;
    const colour = hsl(80 + r() * 34, 18 + r() * 16, tone);
    const ex = x + Math.cos(heading) * length;
    const ey = y + Math.sin(heading) * length;
    out += path(`M${x} ${y}L${ex} ${ey}`, colour, 3.4);
    for (let k = 1; k < 9; k++) {
      const t = k / 9;
      const side = k % 2 ? 0.75 : -0.75;
      const l = length * 0.42 * (1 - t * 0.55);
      const px = x + (ex - x) * t;
      const py = y + (ey - y) * t;
      out += path(`M${px} ${py}l${Math.cos(heading + side) * l} ${Math.sin(heading + side) * l}`,
        hsl(78 + r() * 36, 19 + r() * 16, tone + 3 + r() * 10), 4.2 - t * 1.6);
    }
  }
  return wrap(out);
}

/** Blue gum: long sickle leaves hanging from thin red-brown twigs. */
function eucaClump() {
  const r = stream(53);
  let out = '';
  for (let b = 0; b < 40; b++) {
    const x = 256 + (r() - 0.5) * 330;
    const y = 40 + r() * 250;
    const ex = x + (r() - 0.5) * 120;
    const ey = y + 50 + r() * 100;
    out += path(`M256 ${40 + r() * 90}Q${x} ${y - 40} ${ex} ${ey}`, hsl(18, 28, 26), 1.8);
    for (let k = 0; k < 13; k++) {
      const t = 0.25 + r() * 0.75;
      const px = x + (ex - x) * t + (r() - 0.5) * 22;
      const py = y + (ey - y) * t + (r() - 0.5) * 22;
      out += leaf(px, py, 40 + r() * 46, 6 + r() * 6, 62 + r() * 56,
        hsl(92 + r() * 56, 14 + r() * 20, 24 + r() * 24));
    }
  }
  return wrap(out);
}

function deadTwig() {
  const r = stream(67);
  let out = '';
  const grow = (x, y, angle, length, width, depth) => {
    const ex = x + Math.cos(angle) * length;
    const ey = y + Math.sin(angle) * length;
    out += path(`M${x} ${y}Q${(x + ex) / 2 + (r() - 0.5) * 20} ${(y + ey) / 2 + (r() - 0.5) * 20} ${ex} ${ey}`,
      hsl(28, 10 + r() * 8, 34 + r() * 24), width);
    if (depth === 0) return;
    for (let i = 0; i < 3; i++) {
      grow(ex, ey, angle + (r() - 0.5) * 1.9, length * (0.55 + r() * 0.3), width * 0.58, depth - 1);
    }
  };
  for (let i = 0; i < 5; i++) grow(256, 500, -Math.PI / 2 + (i - 2) * 0.42 + (r() - 0.5) * 0.2, 130, 11, 4);
  return wrap(out);
}

/** Sea fig seen from above: a ragged mat packed with fat finger leaves. */
function iceplant() {
  const r = stream(79);
  let out = '';
  for (let i = 0; i < 1500; i++) {
    const angle = r() * Math.PI * 2;
    const edge = 205 + 28 * Math.sin(angle * 5) + 18 * Math.sin(angle * 11 + 1);
    const radius = Math.pow(r(), 0.62) * edge;
    const x = 256 + Math.cos(angle) * radius;
    const y = 256 + Math.sin(angle) * radius;
    // Later leaves sit on top and catch more light; stressed tips turn red.
    const height = i / 1500;
    const red = r() < 0.025 + Math.pow(radius / edge, 3) * 0.12;
    const colour = red
      ? hsl(14 + r() * 24, 24 + r() * 16, 23 + height * 18 + r() * 8)
      : hsl(72 + r() * 26, 16 + r() * 16, 18 + height * 22 + r() * 10);
    const heading = angle + (r() - 0.5) * 3.4;
    const length = 14 + r() * 20;
    const ex = x + Math.cos(heading) * length;
    const ey = y + Math.sin(heading) * length;
    out += path(`M${x} ${y}Q${(x + ex) / 2 + (r() - 0.5) * 9} ${(y + ey) / 2 + (r() - 0.5) * 9} ${ex} ${ey}`,
      colour, 5 + r() * 3.5);
  }
  return wrap(out);
}

export const DRAWN = { poppy, lupine, seedHeads, cypressClump, eucaClump, deadTwig, iceplant };
