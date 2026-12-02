// Cutest Kitten Picture Showdown — original rasterizer entry.
// A dependency-free TypeScript program that paints one original kitten
// portrait (a ginger tabby kitten on a sunny windowsill cushion, batting
// at a butterfly) and writes it as a PNG to /output/entry.png.
// Stdlib only (node:fs, node:path, node:zlib). Fixed-seed random only:
// no network, no clock, no unseeded randomness, no timestamps or
// absolute paths in the output. Two runs produce byte-identical bytes.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const SS = 2; // supersampling factor
const SW = W * SS;
const SH = H * SS;

// Fixed-seed PRNG (mulberry32). Same seed -> same picture, every run.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261202);

type RGB = [number, number, number];

const buf = new Float32Array(SW * SH * 3);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function setPx(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= SW || y >= SH) return;
  const i = (y * SW + x) * 3;
  const inv = 1 - a;
  buf[i] = buf[i] * inv + c[0] * a;
  buf[i + 1] = buf[i + 1] * inv + c[1] * a;
  buf[i + 2] = buf[i + 2] * inv + c[2] * a;
}

// Fill an axis-aligned ellipse (coords in final 1024 space).
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1): void {
  const x0 = Math.max(0, Math.floor((cx - rx) * SS));
  const x1 = Math.min(SW - 1, Math.ceil((cx + rx) * SS));
  const y0 = Math.max(0, Math.floor((cy - ry) * SS));
  const y1 = Math.min(SH - 1, Math.ceil((cy + ry) * SS));
  for (let y = y0; y <= y1; y++) {
    const ny = (y / SS - cy) / ry;
    const dx = rx * Math.sqrt(Math.max(0, 1 - ny * ny));
    const xa = Math.max(x0, Math.floor((cx - dx) * SS));
    const xb = Math.min(x1, Math.ceil((cx + dx) * SS));
    for (let x = xa; x <= xb; x++) setPx(x, y, c, a);
  }
}

function circle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  ellipse(cx, cy, r, r, c, a);
}

// Soft radial glow: colour fades to transparent at radius r.
function glow(cx: number, cy: number, r: number, c: RGB, strength: number): void {
  const x0 = Math.max(0, Math.floor((cx - r) * SS));
  const x1 = Math.min(SW - 1, Math.ceil((cx + r) * SS));
  const y0 = Math.max(0, Math.floor((cy - r) * SS));
  const y1 = Math.min(SH - 1, Math.ceil((cy + r) * SS));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x / SS - cx;
      const dy = y / SS - cy;
      const d = Math.sqrt(dx * dx + dy * dy) / r;
      if (d >= 1) continue;
      const f = (1 - d) * (1 - d) * strength;
      setPx(x, y, c, f);
    }
  }
}

// Filled polygon (scanline, coords in final space).
function poly(pts: Array<[number, number]>, c: RGB, a = 1): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const y0 = Math.max(0, Math.floor(minY * SS));
  const y1 = Math.min(SH - 1, Math.ceil(maxY * SS));
  for (let y = y0; y <= y1; y++) {
    const yy = y / SS;
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1p] = pts[i];
      const [x2, y2p] = pts[(i + 1) % pts.length];
      if ((y1p <= yy && y2p > yy) || (y2p <= yy && y1p > yy)) {
        xs.push(x1 + ((yy - y1p) / (y2p - y1p)) * (x2 - x1));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.floor(xs[k] * SS));
      const xb = Math.min(SW - 1, Math.ceil(xs[k + 1] * SS));
      for (let x = xa; x <= xb; x++) setPx(x, y, c, a);
    }
  }
}

// Thick line segment (round caps), width in final-space px.
function thickLine(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, a = 1): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const steps = Math.ceil(len * SS * 2);
  const r = w / 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circle(x1 + dx * t, y1 + dy * t, r, c, a);
  }
}

// Short curved fur stroke: a thin arc of tiny circles.
function furStroke(x: number, y: number, ang: number, len: number, c: RGB, a: number): void {
  const steps = Math.max(2, Math.ceil(len * SS));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const bend = Math.sin(t * Math.PI) * len * 0.12;
    const px = x + Math.cos(ang) * len * t - Math.sin(ang) * bend;
    const py = y + Math.sin(ang) * len * t + Math.cos(ang) * bend;
    circle(px, py, 1.1, c, a);
  }
}

// Scatter short fur strokes inside an ellipse mask.
function furPatch(
  cx: number, cy: number, rx: number, ry: number,
  count: number, light: RGB, dark: RGB, alpha: number,
): void {
  for (let i = 0; i < count; i++) {
    const ang = rand() * Math.PI * 2;
    const rr = Math.sqrt(rand());
    const x = cx + Math.cos(ang) * rx * rr;
    const y = cy + Math.sin(ang) * ry * rr;
    // Strokes flow outward from the patch centre, like real fur.
    const dir = Math.atan2(y - cy, x - cx) + (rand() - 0.5) * 0.7;
    const len = 7 + rand() * 9;
    furStroke(x, y, dir, len, rand() < 0.55 ? light : dark, alpha);
  }
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// ---------------------------------------------------------------- palette
const CREAM: RGB = [255, 243, 224];
const PEACH: RGB = [247, 214, 170];
const GOLD: RGB = [250, 226, 178];
const GINGER: RGB = [233, 168, 94];
const GINGER_DARK: RGB = [198, 122, 52];
const GINGER_LIGHT: RGB = [248, 203, 138];
const CREAM_FUR: RGB = [255, 241, 214];
const BROWN: RGB = [110, 68, 35];
const BROWN_SOFT: RGB = [140, 96, 58];
const PINK: RGB = [242, 150, 162];
const PINK_DEEP: RGB = [232, 122, 138];
const AMBER: RGB = [185, 106, 18];
const PUPIL: RGB = [42, 26, 14];
const WOOD: RGB = [198, 152, 102];
const WOOD_DARK: RGB = [172, 124, 78];
const CUSHION: RGB = [232, 168, 124];
const CUSHION_RIM: RGB = [209, 143, 95];
const LEAF: RGB = [122, 168, 110];

// ---------------------------------------------------------------- scene
function paint(): void {
  // Background: warm vertical gradient + glow behind the kitten.
  for (let y = 0; y < SH; y++) {
    const t = y / SH;
    const c = mix(GOLD, PEACH, t);
    for (let x = 0; x < SW; x++) setPx(x, y, c, 1);
  }
  glow(512, 470, 430, [255, 250, 232], 0.55);
  glow(830, 180, 210, [255, 244, 205], 0.35);

  // Sunbeam diagonal from the top-left.
  poly([[0, 0], [430, 0], [180, 1024], [0, 1024]], [255, 248, 222], 0.10);

  // Windowsill band + soft shadow under the cushion.
  for (let y = Math.floor(820 * SS); y < SH; y++) {
    for (let x = 0; x < SW; x++) setPx(x, y, WOOD, 1);
  }
  for (let y = Math.floor(820 * SS); y < Math.floor(836 * SS); y++) {
    for (let x = 0; x < SW; x++) setPx(x, y, WOOD_DARK, 1);
  }
  ellipse(512, 858, 330, 42, [120, 78, 44], 0.28);

  // Round cushion the kitten sits on.
  ellipse(512, 852, 315, 62, CUSHION_RIM, 1);
  ellipse(512, 846, 300, 54, CUSHION, 1);
  // Cushion stitching arcs.
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const x = 512 + Math.cos(a) * 268;
    const y = 846 + Math.sin(a) * 46;
    circle(x, y, 3.2, CUSHION_RIM, 0.85);
  }

  // Ball of yarn, bottom-left, with a loose thread curling to the kitten.
  circle(178, 900, 62, [214, 122, 140], 1);
  // Wraps of yarn: curved bands across the ball, not spokes.
  for (let i = 0; i < 6; i++) {
    const y = 856 + i * 15;
    const half = Math.sqrt(Math.max(0, 62 * 62 - (y - 900) * (y - 900)));
    const sag = 6 + (i % 2) * 5;
    thickLine(178 - half + 6, y, 178, y + sag, 3.5, [186, 96, 116], 0.75);
    thickLine(178, y + sag, 178 + half - 6, y, 3.5, [186, 96, 116], 0.75);
  }
  thickLine(232, 872, 330, 892, 4, [214, 122, 140], 0.9);
  thickLine(330, 892, 392, 872, 4, [214, 122, 140], 0.9);

  // Tail: curled along the ground to the kitten's right, tip flicking up.
  const tailPts: Array<[number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const a = Math.PI * 0.05 + t * Math.PI * 0.62;
    tailPts.push([640 + Math.cos(a) * 0 + t * 150, 856 - Math.sin(a) * 34 - t * t * 46]);
  }
  for (let i = 0; i < tailPts.length; i++) {
    const [x, y] = tailPts[i];
    circle(x, y, 34 - i * 0.5, GINGER, 1);
  }
  // Tail rings.
  for (let i = 4; i < tailPts.length; i += 6) {
    const [x, y] = tailPts[i];
    circle(x, y, 33 - i * 0.5, GINGER_DARK, 0.55);
    circle(x, y, 24 - i * 0.4, GINGER, 1);
  }
  furPatch(700, 800, 90, 42, 60, GINGER_LIGHT, GINGER_DARK, 0.5);

  // Body: sitting kitten, big rounded torso.
  ellipse(512, 690, 205, 215, GINGER, 1);
  // Cream chest patch.
  ellipse(512, 720, 118, 150, CREAM_FUR, 1);
  // Belly shading.
  ellipse(512, 800, 150, 90, GINGER_DARK, 0.18);
  furPatch(512, 690, 195, 205, 260, GINGER_LIGHT, GINGER_DARK, 0.5);
  furPatch(512, 720, 112, 144, 90, CREAM_FUR, GINGER_LIGHT, 0.45);

  // Ears (behind the head): tall triangles so they read clearly above it.
  poly([[392, 458], [420, 296], [512, 430]], GINGER, 1);
  poly([[632, 458], [604, 296], [512, 430]], GINGER, 1);
  poly([[420, 436], [436, 326], [490, 420]], PINK, 1);
  poly([[604, 436], [588, 326], [534, 420]], PINK, 1);
  furPatch(448, 400, 42, 46, 40, GINGER_LIGHT, GINGER_DARK, 0.5);
  furPatch(576, 400, 42, 46, 40, GINGER_LIGHT, GINGER_DARK, 0.5);

  // Head: big round face, slightly tilted by drawing the muzzle low.
  circle(512, 520, 178, GINGER, 1);
  // Forehead tabby stripes.
  for (let i = -2; i <= 2; i++) {
    const x = 512 + i * 34;
    thickLine(x - 12, 372 + Math.abs(i) * 10, x + 12, 392 + Math.abs(i) * 10, 9, GINGER_DARK, 0.5);
  }
  // Cheek fluff.
  ellipse(392, 566, 52, 44, GINGER_LIGHT, 0.9);
  ellipse(632, 566, 52, 44, GINGER_LIGHT, 0.9);
  furPatch(512, 520, 172, 172, 300, GINGER_LIGHT, GINGER_DARK, 0.5);

  // Muzzle: cream patch, pink nose, little omega-shaped mouth.
  ellipse(512, 606, 92, 62, CREAM_FUR, 1);
  poly([[492, 586], [532, 586], [512, 610]], PINK_DEEP, 1);
  thickLine(512, 610, 512, 624, 3.5, BROWN, 0.85);
  thickLine(512, 624, 496, 636, 3.5, BROWN, 0.85);
  thickLine(496, 636, 484, 626, 3.5, BROWN, 0.85);
  thickLine(512, 624, 528, 636, 3.5, BROWN, 0.85);
  thickLine(528, 636, 540, 626, 3.5, BROWN, 0.85);

  // Eyes: huge, amber, looking up at the butterfly — the warmth of the picture.
  const eyeY = 512;
  for (const ex of [438, 586]) {
    // Eye white (barely visible crescent) + amber iris + pupil + highlights.
    ellipse(ex, eyeY, 52, 58, [255, 252, 244], 1);
    ellipse(ex, eyeY + 4, 44, 50, AMBER, 1);
    ellipse(ex, eyeY + 4, 44, 50, [150, 82, 14], 0.25);
    ellipse(ex, eyeY + 6, 20, 30, PUPIL, 1);
    circle(ex - 14, eyeY - 16, 10, [255, 255, 255], 0.95);
    circle(ex + 16, eyeY + 20, 5, [255, 255, 255], 0.8);
  }

  // Blush.
  ellipse(420, 592, 26, 16, [244, 150, 150], 0.5);
  ellipse(604, 592, 26, 16, [244, 150, 150], 0.5);

  // Whiskers: long, fine, both sides.
  for (const side of [-1, 1]) {
    const bx = 512 + side * 78;
    thickLine(bx, 596, bx + side * 118, 566, 2.2, [255, 250, 240], 0.9);
    thickLine(bx, 612, bx + side * 122, 606, 2.2, [255, 250, 240], 0.9);
    thickLine(bx, 626, bx + side * 116, 640, 2.2, [255, 250, 240], 0.9);
  }

  // Front paws together at the base of the chest.
  ellipse(462, 862, 52, 40, GINGER, 1);
  ellipse(562, 862, 52, 40, GINGER, 1);
  ellipse(462, 862, 52, 40, GINGER_LIGHT, 0.25);
  ellipse(562, 862, 52, 40, GINGER_LIGHT, 0.25);
  // Top arc so each paw reads as its own paw, and clearer toe lines.
  thickLine(420, 838, 462, 826, 4, GINGER_DARK, 0.55);
  thickLine(462, 826, 504, 838, 4, GINGER_DARK, 0.55);
  thickLine(520, 838, 562, 826, 4, GINGER_DARK, 0.55);
  thickLine(562, 826, 604, 838, 4, GINGER_DARK, 0.55);
  thickLine(462, 836, 462, 872, 3.5, GINGER_DARK, 0.85);
  thickLine(562, 836, 562, 872, 3.5, GINGER_DARK, 0.85);
  furPatch(462, 862, 48, 36, 30, GINGER_LIGHT, GINGER_DARK, 0.45);
  furPatch(562, 862, 48, 36, 30, GINGER_LIGHT, GINGER_DARK, 0.45);

  // Butterfly the kitten is watching, top-right.
  const bx = 812;
  const by = 218;
  poly([[bx, by], [bx + 52, by - 42], [bx + 58, by + 6]], [127, 179, 213], 1);
  poly([[bx, by], [bx + 46, by + 34], [bx + 8, by + 40]], [242, 166, 90], 1);
  poly([[bx, by], [bx - 52, by - 42], [bx - 58, by + 6]], [127, 179, 213], 1);
  poly([[bx, by], [bx - 46, by + 34], [bx - 8, by + 40]], [242, 166, 90], 1);
  thickLine(bx, by - 8, bx, by + 26, 5, BROWN, 1);
  thickLine(bx - 4, by - 8, bx - 16, by - 30, 2.5, BROWN, 0.9);
  thickLine(bx + 4, by - 8, bx + 16, by - 30, 2.5, BROWN, 0.9);
  circle(bx - 16, by - 32, 3, BROWN, 1);
  circle(bx + 16, by - 32, 3, BROWN, 1);
  // White dots on the blue wings.
  circle(bx + 34, by - 22, 5, [255, 255, 255], 0.85);
  circle(bx - 34, by - 22, 5, [255, 255, 255], 0.85);

  // A few drifting pollen sparkles in the sunbeam.
  for (let i = 0; i < 22; i++) {
    const x = 120 + rand() * 560;
    const y = 120 + rand() * 620;
    circle(x, y, 2.5 + rand() * 2.5, [255, 250, 220], 0.35 + rand() * 0.3);
  }

  // Gentle vignette to finish the picture.
  for (let y = 0; y < SH; y++) {
    for (let x = 0; x < SW; x++) {
      const dx = (x / SS - 512) / 512;
      const dy = (y / SS - 512) / 512;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 0.82) {
        const f = (d - 0.82) * 0.55;
        setPx(x, y, [120, 84, 48], Math.min(0.22, f));
      }
    }
  }
}

// ---------------------------------------------------------------- PNG encode
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc32(crcData));
  return out;
}

function encodePng(): Uint8Array {
  // Downsample the 2x buffer to 1024x1024 RGB.
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * SW + (x * SS + dx)) * 3;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      }
      const o = y * (1 + W * 3) + 1 + x * 3;
      raw[o] = clamp(Math.round(r / (SS * SS)), 0, 255);
      raw[o + 1] = clamp(Math.round(g / (SS * SS)), 0, 255);
      raw[o + 2] = clamp(Math.round(b / (SS * SS)), 0, 255);
    }
  }
  const idat = deflateSync(raw, { level: 9 });
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, W);
  iv.setUint32(4, H);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function main(): void {
  paint();
  const png = encodePng();
  const outPath = process.env.OUTPUT_PATH ?? "/output/entry.png";
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
}

main();
